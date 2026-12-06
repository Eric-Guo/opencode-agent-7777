import type { SessionInboxInfo } from "@opencode/client/promise"
import { readPromptPresentation } from "@opencode/session-ui/presentation"
import { readCards } from "@/composer/comment-note"
import type { extractQueuedPromptEdit } from "@/composer/prompt"
import type { PromptDraft } from "@/composer/state"

export type QueuedPrompt = Extract<SessionInboxInfo, { type: "user" }>
export type QueueRow = { id: string; key: string; text: string; attachments: number }

export function queuedPromptRows(items: readonly QueuedPrompt[]): QueueRow[] {
  return items.map((item) => {
    const presentation = readPromptPresentation(item.payload.metadata)
    // Compact review cards carry a diff side and snapshot. Other clients attach the context file.
    const cards = presentation?.comments.filter((card) => card.type === "quote" || card.type === "note")
    const reviews = readCards(item.payload.metadata?.comments).filter((card) => card.type === "file" && card.side)
    return {
      id: item.id,
      key: item.id,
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

export type QueueEdit = {
  readonly item: QueuedPrompt
  readonly original: NonNullable<ReturnType<typeof extractQueuedPromptEdit>>
  readonly stash: { draft: PromptDraft; cursor: number }
}

export type QueueState =
  | { readonly status: "idle"; readonly attempt: number }
  | { readonly status: "editing"; readonly attempt: number; readonly edit: QueueEdit }
  | { readonly status: "running"; readonly attempt: number; readonly operation: QueueOperation }
  | { readonly status: "saving"; readonly attempt: number; readonly edit: QueueEdit; readonly committed: boolean }
  | { readonly status: "reordering"; readonly attempt: number }
  | { readonly status: "disposed" }

export type QueueEvent =
  | { readonly type: "requested"; readonly operation: QueueOperation }
  | { readonly type: "succeeded" | "cancelled" | "delivered"; readonly attempt: number }
  | { readonly type: "delivery.changed"; readonly delivery: "steer" | "queue"; readonly attempt: number }
  | { readonly type: "failed"; readonly attempt: number; readonly error: unknown }
  | { readonly type: "edit.open"; readonly edit: QueueEdit }
  | { readonly type: "edit.cancel" }
  | { readonly type: "edit.confirm"; readonly kind: "blank" | "unchanged" | "changed" }
  | { readonly type: "edit.committed"; readonly attempt: number }
  | { readonly type: "reorder.requested" }
  | { readonly type: "reorder.succeeded"; readonly attempt: number }
  | { readonly type: "reorder.failed"; readonly attempt: number; readonly error: unknown }
  | { readonly type: "reset" }
  | { readonly type: "disposed" }

export type QueueEffect =
  | { readonly type: "apply"; readonly operation: QueueOperation }
  | { readonly type: "draft.load"; readonly draft: PromptDraft }
  | { readonly type: "draft.restore"; readonly stash: QueueEdit["stash"]; readonly focus: boolean }
  | { readonly type: "failed"; readonly error: unknown }
  | { readonly type: "refresh" }

export function createQueueState(): QueueState {
  return { status: "idle", attempt: 0 }
}

export function transitionQueue(state: QueueState, event: QueueEvent): { state: QueueState; effects: QueueEffect[] } {
  const unchanged = { state, effects: [] }
  if (state.status === "disposed") return unchanged
  const idle = { status: "idle", attempt: state.attempt } as const
  const restore = (edit: QueueEdit, focus = true): QueueEffect => ({ type: "draft.restore", stash: edit.stash, focus })
  if (event.type === "disposed")
    return {
      state: { status: "disposed" },
      effects: state.status === "editing" || state.status === "saving" ? [restore(state.edit, false)] : [],
    }
  if (event.type === "reset") return state.status === "idle" ? unchanged : { state: idle, effects: [] }
  if (event.type === "reorder.requested")
    return state.status === "idle"
      ? { state: { status: "reordering", attempt: state.attempt + 1 }, effects: [] }
      : unchanged
  if (event.type === "reorder.succeeded" || event.type === "reorder.failed") {
    if (state.status !== "reordering" || state.attempt !== event.attempt) return unchanged
    return {
      state: idle,
      effects:
        event.type === "reorder.failed"
          ? [{ type: "failed", error: event.error }, { type: "refresh" }]
          : [{ type: "refresh" }],
    }
  }
  if (state.status === "reordering") return unchanged
  if (event.type === "edit.open") {
    if (selectQueueBusy(state) || (state.status === "editing" && state.edit.item.id === event.edit.item.id))
      return unchanged
    return {
      state: {
        status: "editing",
        attempt: state.attempt,
        edit: state.status === "editing" ? { ...event.edit, stash: state.edit.stash } : event.edit,
      },
      effects: [{ type: "draft.load", draft: event.edit.original.draft }],
    }
  }
  if (event.type === "edit.cancel" || event.type === "edit.confirm") {
    if (state.status !== "editing") return unchanged
    if (event.type === "edit.confirm" && event.kind === "changed")
      return {
        state: { status: "saving", attempt: state.attempt + 1, edit: state.edit, committed: false },
        effects: [],
      }
    return { state: idle, effects: [restore(state.edit)] }
  }
  if (state.status === "saving") {
    if (!("attempt" in event) || state.attempt !== event.attempt) return unchanged
    if (event.type === "edit.committed")
      return state.committed ? unchanged : { state: { ...state, committed: true }, effects: [] }
    if (event.type !== "failed" && event.type !== "succeeded") return unchanged
    const retry = event.type === "failed" && !state.committed
    return {
      state: retry ? { status: "editing", attempt: state.attempt, edit: state.edit } : idle,
      effects: [
        ...(retry ? [] : [restore(state.edit)]),
        ...(event.type === "failed" ? [{ type: "failed", error: event.error } as const] : []),
        { type: "refresh" },
      ],
    }
  }
  if (event.type === "requested")
    return state.status === "running"
      ? unchanged
      : {
          state: { status: "running", attempt: state.attempt + 1, operation: event.operation },
          effects: state.status === "editing" ? [restore(state.edit)] : [],
        }
  if (event.type === "edit.committed") return unchanged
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

export const selectQueueBusy = (state: QueueState) =>
  state.status === "running" || state.status === "saving" || state.status === "reordering"
export const selectQueueUndoing = (state: QueueState) => state.status === "running" && state.operation.action === "undo"
export const selectQueueEditing = (state: QueueState) =>
  state.status === "editing" || state.status === "saving" ? state.edit.item.id : undefined

export function sameQueueOrder(before: readonly string[], after: readonly string[]) {
  return before.length === after.length && before.every((id, index) => id === after[index])
}

export function isQueueReorder(before: readonly string[], after: readonly string[]) {
  const ids = new Set(before)
  return (
    ids.size === before.length &&
    after.length === before.length &&
    new Set(after).size === ids.size &&
    after.every((id) => ids.has(id)) &&
    !sameQueueOrder(before, after)
  )
}

export type QueueProjection = {
  readonly after: readonly string[]
  readonly moved: ReadonlyMap<string, string>
  readonly confirmed: boolean
}

export function projectQueueRows(rows: QueueRow[], keys: ReadonlyMap<string, string>, projection?: QueueProjection) {
  const keyed = (row: QueueRow, original = row.id) => ({ ...row, key: keys.get(original) ?? original })
  if (!projection) return rows.map((row) => keyed(row))

  const byID = new Map(rows.map((row) => [row.id, row]))
  const included = new Set<string>()
  const projected = projection.after.flatMap((id) => {
    const copy = projection.moved.get(id) ?? id
    included.add(id)
    included.add(copy)
    const row = projection.confirmed ? byID.get(copy) : (byID.get(id) ?? byID.get(copy))
    return row ? [keyed(row, projection.confirmed ? copy : id)] : []
  })
  return [...projected, ...rows.filter((row) => !included.has(row.id)).map((row) => keyed(row))]
}
