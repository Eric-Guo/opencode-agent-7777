import type { SessionDocument } from "@opencode/session-ui/document"
import type { SessionUserActions } from "@opencode/session-ui/actions"
import { useData } from "@opencode/session-ui/context"
import { SessionTimeline, type SessionUserPresentation } from "@opencode/session-ui/timeline"
import { createMemo } from "solid-js"
import { parseCommentNote, readPromptPresentation } from "@opencode/session-ui/presentation"
import { createTimelineMessages } from "./projection"

type CompactMessageTimelineProps = {
  document: SessionDocument
  actions?: SessionUserActions
  showReasoningSummaries: boolean
  shellToolDefaultOpen?: boolean
  editToolDefaultOpen?: boolean
  onPointerGesture?: (target?: EventTarget | null) => void
}

export function CompactMessageTimeline(props: CompactMessageTimelineProps) {
  const data = useData()
  const messages = createTimelineMessages(() => props.document.messages)
  const document = createMemo(() => ({ ...props.document, messages: messages() }))
  const presentation = createMemo(() =>
    Object.fromEntries(
      props.document.messages.flatMap((message): [string, SessionUserPresentation][] => {
        if (message.type !== "user") return []
        const value = readPromptPresentation(message.metadata)
        if (value) return [[message.id, value]]
        const comment = parseCommentNote(message.text)
        return comment ? [[message.id, { comments: [comment] }]] : []
      }),
    ),
  )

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
        presentation={presentation()}
        actions={props.actions}
        reasoningMode={props.showReasoningSummaries ? "full" : "hidden"}
        shellToolDefaultOpen={props.shellToolDefaultOpen}
        editToolDefaultOpen={props.editToolDefaultOpen}
        turnDiffs={!!data.turnDiff}
        class="session-timeline-compact mx-auto w-full max-w-[1000px]"
      />
    </div>
  )
}
