import { DataProvider } from "@opencode/session-ui/context"
import { createMarkdownEcharts } from "@opencode/session-ui/markdown-echarts"
import { MarkdownProvider } from "@opencode/session-ui/context/markdown"
import { showToast } from "@opencode/ui/toast"
import { parsePathLineSuffix } from "@opencode/util/path"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
  type ComponentProps,
  type ParentProps,
} from "solid-js"
import { SESSION_ID } from "@/composer/session-match"
import type { ChatController } from "@/nexus/controller"
import { ChatTranscript } from "@/nexus/transcript"
import { timelineProviderCatalog } from "@/providers/catalog/providers"
import { useLanguage } from "@/runtime/i18n/language"
import { SessionReferenceMenu, type SessionReferenceMenuTarget } from "@/session/session-reference-menu"
import { useSettings } from "@/settings/model"
import { readableError } from "@/shell/errors/readable"
import { resolveFilePath } from "@/workspaces/files/path"
import { createSessionReferenceLookup } from "./session-reference-lookup"
import { useSessionTranscript } from "./session-transcript"

// The active composer and timeline share a lookup. Each nested transcript owns a separate one.
export function SessionReferenceProvider(props: ParentProps<{ chat: ChatController; ancestors?: readonly string[] }>) {
  const open = useSessionTranscript(props.chat, props.ancestors)
  const lookup = createMemo(() => {
    const s = props.chat.s
    const scope = s.connection?.scope
    if (!scope || !s.hydrated || s.accessDenied || (!s.id && s.connecting)) return
    const view = new AbortController()
    onCleanup(() => view.abort())
    const blocked = new Set([s.id, ...(props.ancestors ?? [])])
    const source = createSessionReferenceLookup(scope, view.signal)
    const title = (id: string) => (SESSION_ID.test(id) && !blocked.has(id) ? source.title(id) : undefined)
    return {
      signal: source.signal,
      title,
      open(id: string) {
        if (!view.signal.aborted && title(id)) open(id, false, () => source.unavailable(id))
      },
    }
  })
  const [menu, setMenu] = createSignal<SessionReferenceMenuTarget>()
  return (
    <MarkdownProvider
      sessionTitle={(id) => lookup()?.title(id)}
      openSession={(id) => lookup()?.open(id)}
      sessionMenu={(target) => {
        if (lookup() && SESSION_ID.test(target.sessionID)) setMenu(target)
      }}
    >
      {props.children}
      <Show when={menu()} keyed>
        {(target) => {
          const source = lookup()
          if (!source) return
          const close = () => setMenu(undefined)
          const title = () => source.title(target.sessionID)
          source.signal.addEventListener("abort", close, { once: true })
          onCleanup(() => source.signal.removeEventListener("abort", close))
          createEffect((wasAvailable: boolean) => {
            const available = !!title()
            if (wasAvailable && !available) close()
            return available
          }, false)
          return (
            <SessionReferenceMenu
              target={target}
              canOpen={() => !!title()}
              title={() => (title() === target.sessionID ? undefined : title())}
              onOpenSession={() => source.open(target.sessionID)}
              onClose={close}
            />
          )
        }}
      </Show>
    </MarkdownProvider>
  )
}

export function NexusMessageTimeline(props: ComponentProps<typeof ChatTranscript>) {
  const provider = createMemo(() => timelineProviderCatalog(props.chat.s.snapshot.turns))
  const data = createMemo<ComponentProps<typeof DataProvider>["data"]>(() => ({
    provider: provider(),
    session: [],
    session_status: { [props.chat.s.id]: { type: props.chat.s.snapshot.busy ? "busy" : "idle" } },
    session_diff: {},
  }))
  return (
    <SessionUIProvider directory="" data={data()}>
      <ChatTranscript {...props} />
    </SessionUIProvider>
  )
}

export function SessionUIProvider(props: ComponentProps<typeof DataProvider>) {
  const language = useLanguage()
  const settings = useSettings()
  const codeBlocks = createMarkdownEcharts(language.t)
  const openLocalFile = async (path: string) => {
    try {
      const local = parsePathLineSuffix(path).path.replace(/^sandbox:\/(?=[a-z]:\/)/i, "")
      const target = resolveFilePath(props.directory, local)
      const error = await window.api?.openPath?.(target)
      if (error) throw new Error(error)
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("toast.file.open.failed.title"),
        description: readableError(error),
      })
    }
  }

  return (
    <DataProvider {...props}>
      <MarkdownProvider
        codeBlocks={codeBlocks}
        codeWrap={settings.general.wrapCodeBlocks()}
        openLocalFile={window.api?.openPath ? openLocalFile : undefined}
      >
        {props.children}
      </MarkdownProvider>
    </DataProvider>
  )
}
