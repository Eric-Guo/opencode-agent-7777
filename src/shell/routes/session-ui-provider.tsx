import type { SessionInfo, SessionStatus } from "@opencode/client/promise"
import { DataProvider, type NavigateToSessionFn, type TurnDiffSource } from "@opencode/session-ui/context"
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
  splitProps,
  type Accessor,
  type ComponentProps,
  type ParentProps,
} from "solid-js"
import { readProviderCatalog, timelineProviderCatalog } from "@/providers/catalog/providers"
import { useLanguage } from "@/runtime/i18n/language"
import { readLocalImage } from "@/runtime/server/image"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { currentRuntime, state } from "@/runtime/server/session-store-compact"
import { sessionDirectory } from "@/session/directory"
import { SessionReferenceMenu, type SessionReferenceMenuTarget } from "@/session/session-reference-menu"
import { CompactMessageTimeline, type TimelineContentProps } from "@/session/timeline/message-timeline-compact"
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

function createSessionTimelineData(
  readSession: Accessor<SessionInfo | undefined>,
  status: Accessor<SessionStatus>,
): Accessor<ComponentProps<typeof DataProvider>["data"]> {
  const session = createMemo(readSession)
  const catalog = createMemo(() => {
    const selected = session()
    const data = currentRuntime()?.data
    return selected && data && readProviderCatalog(data, sessionDirectory(selected))
  })
  const provider = createMemo(() => {
    const index = catalog()
    return index && timelineProviderCatalog(index)
  })
  const sessions = createMemo(() => {
    const selected = session()
    return selected ? [selected, ...state.recentSessions.filter((child) => child.parentID === selected.id)] : []
  })
  return createMemo(() => {
    const id = session()?.id
    return { provider: provider(), session: sessions(), session_status: id ? { [id]: status() } : {}, session_diff: {} }
  })
}

export function RuntimeMessageTimeline(
  props: TimelineContentProps & {
    runtime?: SessionRuntime
    session?: SessionInfo
    fallbackDirectory?: string
    onNavigateToSession: NavigateToSessionFn
    turnDiff?: TurnDiffSource
  },
) {
  const [local, content] = splitProps(props, [
    "runtime",
    "session",
    "fallbackDirectory",
    "onNavigateToSession",
    "turnDiff",
  ])
  const settings = useSettings()
  // Message deltas replace the document without changing the provider's session ID or status.
  const sessionID = createMemo(() => content.document.sessionID || undefined)
  const status = createMemo(() => content.document.status)
  const data = createSessionTimelineData(() => local.session, status)

  return (
    <Show when={local.runtime?.shells()} keyed>
      {(shells) => (
        <SessionUIProvider
          runtime={local.runtime}
          data={data()}
          sessionID={sessionID()}
          directory={local.session?.location.directory ?? local.fallbackDirectory ?? ""}
          onNavigateToSession={local.onNavigateToSession}
          turnDiff={local.turnDiff}
          shellRunning={shells.running}
          shellOutput={shells.output}
        >
          <CompactMessageTimeline
            {...content}
            timelineDetail={settings.general.timelineDetail()}
            showReasoningSummaries={settings.general.showReasoningSummaries()}
            shellToolDefaultOpen={settings.general.shellToolPartsExpanded()}
            editToolDefaultOpen={settings.general.editToolPartsExpanded()}
          />
        </SessionUIProvider>
      )}
    </Show>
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
