import type { SessionDocument } from "@opencode/session-ui/document"
import type { SessionUserActions } from "@opencode/session-ui/actions"
import { useData } from "@opencode/session-ui/context"
import { SessionTimeline } from "@opencode/session-ui/timeline"
import { createDisplayTimelineMessages } from "@opencode/session-ui/timeline/projection"
import { createMemo } from "solid-js"
import { readTimelineUserPresentation } from "@opencode/session-ui/presentation"

type CompactMessageTimelineProps = {
  document: SessionDocument
  actions?: SessionUserActions
  showReasoningSummaries: boolean
  onPointerGesture?: (target?: EventTarget | null) => void
}

export function CompactMessageTimeline(props: CompactMessageTimelineProps) {
  const data = useData()
  const messages = createDisplayTimelineMessages(() => props.document.messages)
  const document = createMemo(() => ({ ...props.document, messages: messages() }))
  const handlePointerDown = (event: PointerEvent) => props.onPointerGesture?.(event.target)
  const handlePointerMove = (event: PointerEvent) => {
    if (event.buttons !== 1) return
    props.onPointerGesture?.(event.target)
  }

  return (
    <div
      data-slot="session-message-timeline"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerDown}
      onKeyUp={(event) => props.onPointerGesture?.(event.target)}
    >
      <SessionTimeline
        document={document()}
        presentationFor={readTimelineUserPresentation}
        actions={props.actions}
        reasoningMode={props.showReasoningSummaries ? "full" : "hidden"}
        turnDiffs={!!data.turnDiff}
        class="session-timeline-compact mx-auto w-full max-w-[1000px]"
      />
    </div>
  )
}
