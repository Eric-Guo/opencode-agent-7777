import { useData } from "@opencode/session-ui/context"
import { readTimelineUserPresentation } from "@opencode/session-ui/presentation"
import { SessionTimeline, type SessionTimelineProps } from "@opencode/session-ui/timeline"
import type { TimelineDetail } from "@opencode/session-ui/timeline/detail"
import { createDisplayTimelineMessages } from "@opencode/session-ui/timeline/projection"
import { type Accessor, createMemo, Show } from "solid-js"
import type { ComposerCardTarget } from "@/session/composer/region"
import { TimelineQuote } from "./quote"

export type TimelineContentProps = Pick<SessionTimelineProps, "document" | "actions"> & {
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
