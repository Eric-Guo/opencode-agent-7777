import { DataProvider } from "@opencode/session-ui/context"
import { createMarkdownEcharts } from "@opencode/session-ui/markdown-echarts"
import { MarkdownProvider, type ReadMarkdownImage } from "@opencode/session-ui/context/markdown"
import { showToast } from "@opencode/ui/toast"
import { parsePathLineSuffix } from "@opencode/util/path"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
  type Accessor,
  type ComponentProps,
  type ParentProps,
} from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { readLocalImage } from "@/runtime/server/image"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { SessionReferenceMenu, type SessionReferenceMenuTarget } from "@/session/session-reference-menu"
import { useSettings } from "@/settings/model"
import { readableError } from "@/shell/errors/readable"
import { resolveFilePath } from "@/workspaces/files/path"
import type { createSessionReferenceLookup } from "./session-reference-lookup"

type ReferenceLookup = ReturnType<typeof createSessionReferenceLookup>
type SessionReferenceLinks = {
  title: (id: string) => string | undefined
  reference: (id: string) => void
  lookup: Accessor<ReferenceLookup | undefined>
}

type ReferenceMenu = SessionReferenceMenuTarget & { lookup: ReferenceLookup }

// One lookup and context menu for the composer and timeline, and a separate scope for each nested viewer.
export function SessionReferenceProvider(props: ParentProps<{ references: SessionReferenceLinks }>) {
  const [referenceMenu, setReferenceMenu] = createSignal<ReferenceMenu>()
  const openReferenceMenu = (target: SessionReferenceMenuTarget) => {
    const lookup = props.references.lookup()
    if (lookup && !lookup.signal.aborted) setReferenceMenu({ ...target, lookup })
  }

  return (
    <MarkdownProvider
      sessionTitle={props.references.title}
      openSession={props.references.reference}
      sessionMenu={openReferenceMenu}
    >
      {props.children}
      <Show when={referenceMenu()} keyed>
        {(target) => {
          const { lookup, sessionID } = target
          const close = () => setReferenceMenu((current) => (current === target ? undefined : current))
          const session = () => lookup.session(sessionID)
          lookup.signal.addEventListener("abort", close, { once: true })
          onCleanup(() => lookup.signal.removeEventListener("abort", close))
          // A raw reference offers its ID, but a session removed while the menu is open retires it.
          createEffect((wasAvailable: boolean) => {
            const available = !!session()
            if (lookup.signal.aborted || (wasAvailable && !available)) close()
            return available
          }, false)

          return (
            <SessionReferenceMenu
              target={target}
              canOpen={() => !!props.references.title(sessionID)}
              title={() => session()?.title}
              onOpenSession={() => props.references.reference(sessionID)}
              onClose={close}
            />
          )
        }}
      </Show>
    </MarkdownProvider>
  )
}

export function SessionUIProvider(
  props: ComponentProps<typeof DataProvider> & {
    runtime?: SessionRuntime
  },
) {
  const language = useLanguage()
  const settings = useSettings()
  const codeBlocks = createMarkdownEcharts(language.t)
  const directory = createMemo(() => props.directory)
  const readImage = createMemo<ReadMarkdownImage | undefined>(() => {
    const runtime = props.runtime
    const root = directory()
    if (!runtime || !root) return
    return (path, signal) => readLocalImage(runtime.api, root, path, AbortSignal.any([signal, runtime.signal]))
  })
  const openLocalFile = async (path: string) => {
    try {
      const local = parsePathLineSuffix(path).path.replace(/^sandbox:\/(?=[a-z]:\/)/i, "")
      const target = resolveFilePath(directory(), local)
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
        readImage={readImage()}
        openLocalFile={window.api?.openPath ? openLocalFile : undefined}
      >
        {props.children}
      </MarkdownProvider>
    </DataProvider>
  )
}
