import type { SessionDocument } from "@opencode/session-ui/document"
import type { SessionUserActions } from "@opencode/session-ui/actions"
import { useData } from "@opencode/session-ui/context"
import { SessionTimeline } from "@opencode/session-ui/timeline"
import { createDisplayTimelineMessages } from "@opencode/session-ui/timeline/projection"
import { createMemo, Show } from "solid-js"
import { readTimelineUserPresentation } from "@opencode/session-ui/presentation"
import type { ComposerCardTarget } from "@/session/composer/region"
import { TimelineQuote } from "./quote"

type CompactMessageTimelineProps = {
  document: SessionDocument
  cardTarget?: () => ComposerCardTarget | undefined
  actions?: SessionUserActions
  showReasoningSummaries: boolean
  shellToolDefaultOpen?: boolean
  editToolDefaultOpen?: boolean
  onPointerGesture?: (target?: EventTarget | null) => void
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

  return (
    <div
      ref={root}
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
        shellToolDefaultOpen={props.shellToolDefaultOpen}
        editToolDefaultOpen={props.editToolDefaultOpen}
        turnDiffs={!!data.turnDiff}
        class="session-timeline-compact mx-auto w-full max-w-[1000px]"
      />
      <Show when={props.cardTarget?.()} keyed>
        {(target) => <TimelineQuote root={root} messages={props.document.messages} target={target} />}
      </Show>
    </div>
  )
}
