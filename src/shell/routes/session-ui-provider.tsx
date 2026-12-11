import type { SessionInfo, SessionStatus } from "@opencode/client/promise"
import { DataProvider, type NavigateToSessionFn, type TurnDiffSource } from "@opencode/session-ui/context"
import { createMarkdownEcharts } from "@opencode/session-ui/markdown-echarts"
import { MarkdownProvider, type ReadMarkdownImage } from "@opencode/session-ui/context/markdown"
import { showToast } from "@opencode/ui/toast"
import { parsePathLineSuffix } from "@opencode/util/path"
import { createMemo, Show, splitProps, type Accessor, type ComponentProps } from "solid-js"
import { readProviderCatalog, timelineProviderCatalog } from "@/providers/catalog/providers"
import { useLanguage } from "@/runtime/i18n/language"
import { readLocalImage } from "@/runtime/server/image"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { currentRuntime, state } from "@/runtime/server/session-store-compact"
import { sessionDirectory } from "@/session/directory"
import { CompactMessageTimeline, type TimelineContentProps } from "@/session/timeline/message-timeline-compact"
import { useSettings } from "@/settings/model"
import { readableError } from "@/shell/errors/readable"
import { resolveFilePath } from "@/workspaces/files/path"

type SessionReferenceLinks = {
  title: (id: string) => string | undefined
  reference: (id: string) => void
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
    references: SessionReferenceLinks & { child: NavigateToSessionFn }
    turnDiff?: TurnDiffSource
  },
) {
  const [local, content] = splitProps(props, ["runtime", "session", "fallbackDirectory", "references", "turnDiff"])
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
          references={local.references}
          onNavigateToSession={local.references.child}
          turnDiff={local.turnDiff}
          shellRunning={shells.running}
          shellOutput={shells.output}
        >
          <CompactMessageTimeline
            {...content}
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
    references?: SessionReferenceLinks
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
      const target = resolveFilePath(directory(), parsePathLineSuffix(path).path)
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
        sessionTitle={props.references?.title}
        openSession={props.references?.reference}
        openLocalFile={window.api?.openPath ? openLocalFile : undefined}
      >
        {props.children}
      </MarkdownProvider>
    </DataProvider>
  )
}
