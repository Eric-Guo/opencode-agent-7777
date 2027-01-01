import type { SessionInfo, SessionStatus } from "@opencode/client/promise"
import { useData, type DataProvider, type NavigateToSessionFn, type TurnDiffSource } from "@opencode/session-ui/context"
import { readTimelineUserPresentation } from "@opencode/session-ui/presentation"
import { SessionTimeline, type SessionTimelineProps } from "@opencode/session-ui/timeline"
import type { TimelineDetail } from "@opencode/session-ui/timeline/detail"
import { createDisplayTimelineMessages } from "@opencode/session-ui/timeline/projection"
import { createMemo, Show, splitProps, type Accessor, type ComponentProps } from "solid-js"
import { readProviderCatalog, timelineProviderCatalog } from "@/providers/catalog/providers"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { currentRuntime, state } from "@/runtime/server/session-store-compact"
import type { ComposerCardTarget } from "@/session/composer/region"
import { sessionDirectory } from "@/session/directory"
import { useSettings } from "@/settings/model"
import { SessionUIProvider } from "@/shell/routes/session-ui-provider"
import { TimelineQuote } from "./quote"

type TimelineContentProps = Pick<SessionTimelineProps, "document" | "actions"> & {
  cardTarget?: () => ComposerCardTarget | undefined
  onPointerGesture?: (target?: EventTarget | null) => void
}

type CompactMessageTimelineProps = TimelineContentProps &
  Pick<SessionTimelineProps, "shellToolDefaultOpen" | "editToolDefaultOpen" | "timelineDetail"> & {
    showReasoningSummaries: boolean
  }

export function CompactMessageTimeline(props: CompactMessageTimelineProps) {
  let root!: HTMLDivElement
  const data = useData()
  const messages = createDisplayTimelineMessages(() => props.document.messages)
  const document = createMemo(() => ({ ...props.document, messages: messages() }))
  const handlePointerDown = (event: PointerEvent) => props.onPointerGesture?.(event.target)
  const handlePointerMove = (event: PointerEvent) => {
    if (event.buttons !== 1) return
    props.onPointerGesture?.(event.target)
  }

  const reasoningMode = () => {
    const thinking = props.timelineDetail?.thinking
    if (!thinking) return props.showReasoningSummaries ? "full" : "hidden"
    if (thinking.placement === "hidden") return "hidden"
    return thinking.details === "expanded" ? "full" : "compact"
  }

  // SessionTimeline chooses its projection at mount. Only cross that boundary when entering
  // or leaving detail mode, keeping manual disclosures alive across preset changes.
  const timeline = (detail?: Accessor<TimelineDetail>) => (
    <SessionTimeline
      document={document()}
      presentationFor={readTimelineUserPresentation}
      actions={props.actions}
      timelineDetail={detail?.()}
      reasoningMode={reasoningMode()}
      shellToolDefaultOpen={props.shellToolDefaultOpen}
      editToolDefaultOpen={props.editToolDefaultOpen}
      turnDiffs={!!data.turnDiff}
      class="session-timeline-compact mx-auto w-full max-w-[1000px]"
    />
  )

  return (
    <div
      ref={root}
      data-slot="session-message-timeline"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerDown}
      onKeyUp={(event) => props.onPointerGesture?.(event.target)}
    >
      <Show when={props.timelineDetail} fallback={timeline()}>
        {(detail) => timeline(detail)}
      </Show>
      <Show when={props.cardTarget?.()} keyed>
        {(target) => <TimelineQuote root={root} messages={props.document.messages} target={target} />}
      </Show>
    </div>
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
