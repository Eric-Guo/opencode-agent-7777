import type { SessionInboxInfo } from "@opencode/client/promise"
import { readPromptPresentation } from "@opencode/session-ui/presentation"
import { readCards } from "@/composer/comment-note"
import type { PromptDraft } from "@/composer/state"

export type QueuedPrompt = Extract<SessionInboxInfo, { type: "user" }>
export type QueueRow = { id: string; text: string; attachments: number }

export function queuedPromptRows(items: readonly QueuedPrompt[]): QueueRow[] {
  return items.map((item) => {
    const presentation = readPromptPresentation(item.payload.metadata)
    // Compact review cards carry a diff side and snapshot. Other clients attach the context file.
    const cards = presentation?.comments.filter((card) => card.type === "quote" || card.type === "note")
    const reviews = readCards(item.payload.metadata?.comments).filter((card) => card.type === "file" && card.side)
    return {
      id: item.id,
      text: queuedPromptText(item),
      attachments:
        (item.payload.files?.length ?? 0) +
        (presentation?.references?.length ?? 0) +
        (cards?.length ?? 0) +
        reviews.length,
    }
  })
}

export function queuedPromptText(item: QueuedPrompt) {
  const display = item.payload.metadata?.displayText
  return typeof display === "string" && display.length > 0 ? display : item.payload.text
}

export type QueueOperation = {
  readonly id: string
  readonly action: "steer" | "queue" | "remove" | "undo"
  readonly restored?: PromptDraft
}

export type QueueState =
  | { readonly status: "idle"; readonly attempt: number }
  | { readonly status: "running"; readonly attempt: number; readonly operation: QueueOperation }
  | { readonly status: "disposed" }

export type QueueEvent =
  | { readonly type: "requested"; readonly operation: QueueOperation }
  | { readonly type: "succeeded" | "cancelled" | "delivered"; readonly attempt: number }
  | { readonly type: "delivery.changed"; readonly delivery: "steer" | "queue"; readonly attempt: number }
  | { readonly type: "failed"; readonly attempt: number; readonly error: unknown }
  | { readonly type: "reset" }
  | { readonly type: "disposed" }

export type QueueEffect =
  | { readonly type: "apply"; readonly operation: QueueOperation }
  | { readonly type: "failed"; readonly error: unknown }
  | { readonly type: "refresh" }

export function createQueueState(): QueueState {
  return { status: "idle", attempt: 0 }
}

export function transitionQueue(state: QueueState, event: QueueEvent): { state: QueueState; effects: QueueEffect[] } {
  const unchanged = { state, effects: [] }
  if (state.status === "disposed") return unchanged
  if (event.type === "disposed") return { state: { status: "disposed" }, effects: [] }
  if (event.type === "reset")
    return state.status === "idle" ? unchanged : { state: { status: "idle", attempt: state.attempt }, effects: [] }
  if (event.type === "requested")
    return state.status === "running"
      ? unchanged
      : { state: { status: "running", attempt: state.attempt + 1, operation: event.operation }, effects: [] }
  if (state.status !== "running" || state.attempt !== event.attempt) return unchanged
  if (event.type === "delivery.changed" && event.delivery !== state.operation.action) return unchanged
  const effects: QueueEffect[] = []
  if (event.type === "failed") effects.push({ type: "failed", error: event.error })
  if (event.type === "succeeded" || (event.type === "cancelled" && state.operation.action === "undo"))
    effects.push({ type: "apply", operation: state.operation })
  effects.push({ type: "refresh" })
  return {
    state: { status: "idle", attempt: state.attempt },
    effects,
  }
}

export const selectQueueBusy = (state: QueueState) => state.status === "running"
export const selectQueueUndoing = (state: QueueState) => state.status === "running" && state.operation.action === "undo"
