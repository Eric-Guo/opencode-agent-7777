import { batch, createComputed, createMemo, createSignal, on, onCleanup, untrack, type Accessor } from "solid-js"
import { createStore, reconcile, unwrap } from "solid-js/store"
import type { SessionUserActions } from "@opencode/session-ui/actions"
import type { ComposerDelivery, ComposerQueue } from "@/composer/adapter"
import { hasComment } from "@/composer/comment-note"
import { extractPromptFromQueued as queuedPromptUndoDraft, extractQueuedPromptEdit } from "@/composer/prompt"
import { buildQueuedPromptEdit } from "@/composer/queued-prompt"
import type { PromptState } from "@/composer/state"
import { translateSync } from "@/runtime/i18n/language"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { currentRuntime, setState, state } from "@/runtime/server/session-store-compact"
import { captureSessionOwnership } from "@/session/session-ownership"
import { readableError } from "@/shell/errors/readable"
import {
  createQueueState,
  queuedPromptRows,
  selectQueueBusy,
  selectQueueEditing,
  selectQueueUndoing,
  transitionQueue,
  type QueuedPrompt,
  type QueueEvent,
  type QueueOperation,
  type QueueRow,
} from "./queue-machine"
import { replaceQueuedPrompt } from "./queue-edit"

export { queuedPromptRows, queuedPromptText, type QueuedPrompt } from "./queue-machine"
export { queuedPromptUndoDraft }

export function createSessionQueue(input: {
  draft: PromptState
  restoreFocus: (cursor: number) => void
  working: Accessor<boolean>
  disabled: Accessor<boolean>
  behavior?: Accessor<ComposerDelivery>
}) {
  const [mutation, setMutation] = createSignal(createQueueState())
  let finish: VoidFunction | undefined
  const dispatch = (event: QueueEvent, active?: NonNullable<ReturnType<typeof captureSessionOwnership>>) => {
    if (active && !active.current()) return false
    const previous = untrack(mutation)
    const next = transitionQueue(previous, event)
    if (next.state === previous) return false
    let focus: number | undefined
    batch(() => {
      setMutation(next.state)
      if (previous.status === "running") {
        const complete = finish
        finish = undefined
        complete?.()
      }
      if (!active?.current()) return
      if (untrack(mutation) !== next.state) return
      for (const effect of next.effects) {
        if (effect.type === "failed") setState("error", readableError(effect.error))
        if (effect.type === "refresh") active.runtime.schedule(0)
        if (effect.type === "draft.load") {
          input.draft.restore(effect.draft, { temporary: true })
          focus = effect.draft.prompt.length
        }
        if (effect.type === "draft.restore") {
          const { draft, cursor } = effect.stash
          input.draft.restore(draft, { cursor })
          if (effect.focus) focus = cursor
        }
        if (effect.type !== "apply") continue
        const { id, action, restored } = effect.operation
        if (event.type === "succeeded")
          active.runtime.updatePending((items) =>
            action === "steer" || action === "queue"
              ? items.map((item) => (item.id === id ? { ...item, delivery: action } : item))
              : items.filter((item) => item.id !== id),
          )
        if (!restored) continue
        // Read only after acknowledgement, so other draft writers survive cancellation.
        const draft = input.draft.capture()
        const prefix = draft.prompt ? `${draft.prompt}\n\n` : ""
        const references = [
          ...(draft.references ?? []),
          ...(restored.references ?? []).map((reference) => ({
            ...reference,
            start: reference.start + prefix.length,
            end: reference.end + prefix.length,
          })),
        ]
        const cards = [...(draft.cards ?? []), ...(restored.cards ?? [])]
        input.draft.restore({
          ...(cards.length ? { cards } : {}),
          prompt: prefix + restored.prompt,
          attachments: [...draft.attachments, ...restored.attachments],
          ...(references.length ? { references } : {}),
        })
        focus = input.draft.current().length
      }
    })
    if (focus !== undefined && active?.current() && untrack(mutation) === next.state) input.restoreFocus(focus)
    return true
  }
  createComputed(on([currentRuntime, () => state.session?.id], () => dispatch({ type: "reset" }), { defer: true }))
  onCleanup(() => dispatch({ type: "disposed" }, captureSessionOwnership()))
  const [rows, setRows] = createStore<QueueRow[]>([])
  const queued = createMemo(() =>
    state.sessionPending.filter(
      (item): item is QueuedPrompt =>
        item.sessionID === state.session?.id && item.type === "user" && item.delivery === "queue",
    ),
  )
  createComputed(() => {
    // Keep each surviving row's proxy so Solid's For retains its focused controls across inbox reads.
    setRows(reconcile(queuedPromptRows(queued()), { key: "id" }))
  })
  const busy = () => input.disabled() || selectQueueBusy(mutation())
  const timelineOwner = (runtime: SessionRuntime) =>
    runtime.alive() &&
    currentRuntime() === runtime &&
    state.session?.id === runtime.id &&
    !state.session.parentID &&
    !state.recentSessionSwitchingID
  const change = async (id: string, action: QueueOperation["action"], timeline?: SessionRuntime) => {
    if (busy() || untrack(mutation).status === "disposed") return
    const findItem = () => {
      if (timeline && !timelineOwner(timeline)) return
      return state.sessionPending.find(
        (item): item is QueuedPrompt =>
          item.id === id &&
          item.sessionID === state.session?.id &&
          item.type === "user" &&
          item.delivery === (timeline ? "steer" : "queue"),
      )
    }
    const item = findItem()
    if (!item) return
    const restored = action === "undo" ? queuedPromptUndoDraft(item) : undefined
    if (action === "undo" && !restored) {
      setState("error", translateSync("session.queue.undoUnavailable"))
      return
    }
    const active = captureSessionOwnership()
    if (!active || !dispatch({ type: "requested", operation: { id, action, restored } }, active)) return
    const current = untrack(mutation)
    if (current.status !== "running") return
    const { attempt } = current
    const done = Promise.withResolvers<void>()
    const retire = () => dispatch({ type: "reset" })
    const stop = active.runtime.events.listen(({ details: event }) => {
      if (
        !active.current() ||
        !("inboxID" in event.data) ||
        event.data.sessionID !== active.sessionID ||
        event.data.inboxID !== id
      )
        return
      if (event.type === "session.inbox.delivery.changed")
        dispatch({ type: "delivery.changed", delivery: event.data.delivery, attempt }, active)
      if (event.type === "session.inbox.cancelled" || event.type === "session.inbox.delivered")
        dispatch({ type: event.type === "session.inbox.cancelled" ? "cancelled" : "delivered", attempt }, active)
    })
    active.runtime.signal.addEventListener("abort", retire, { once: true })
    finish = () => {
      stop()
      active.runtime.signal.removeEventListener("abort", retire)
      done.resolve()
    }
    setState("error", "")
    if (untrack(mutation) !== current) return done.promise
    if (!active.current() || input.disabled() || !findItem()) {
      retire()
      return done.promise
    }
    // A sent mutation may still commit after navigation. Retire its UI ownership,
    // but leave the transport's existing deadline in charge of the request.
    void Promise.try(() =>
      action === "steer" || action === "queue"
        ? active.client.session.inbox.update({ sessionID: active.sessionID, inboxID: id, delivery: action })
        : active.client.session.inbox.cancel({ sessionID: active.sessionID, inboxID: id }),
    ).then(
      () => dispatch({ type: "succeeded", attempt }, active),
      (error: unknown) => dispatch({ type: "failed", attempt, error }, active),
    )
    return done.promise
  }
  const pending = createMemo<SessionUserActions["pending"]>(() => {
    const runtime = currentRuntime()
    if (!runtime || !timelineOwner(runtime)) return
    return {
      status: runtime.pendingStatus,
      async queue({ sessionID, messageID }) {
        if (sessionID === runtime.id) await change(messageID, "queue", runtime)
      },
      async remove({ sessionID, messageID }) {
        if (sessionID === runtime.id) await change(messageID, "remove", runtime)
      },
    }
  })
  const editing = () => selectQueueEditing(mutation())
  const edit = (id: string) => {
    const active = captureSessionOwnership()
    if (!active || busy()) return false
    if (selectQueueEditing(untrack(mutation)) === id) {
      input.restoreFocus(input.draft.store[0].cursor ?? input.draft.current().length)
      return true
    }
    if (state.session?.revert) {
      setState("error", translateSync("session.queue.editReverted"))
      return true
    }
    const item = queued().find((item) => item.id === id)
    const source = item && structuredClone(unwrap(item))
    const original = source && extractQueuedPromptEdit(source)
    if (!source || !original) {
      setState("error", translateSync("session.queue.editUnavailable"))
      return true
    }
    const { cursor, retry } = input.draft.store[0]
    const draft = input.draft.capture()
    setState("error", "")
    dispatch(
      {
        type: "edit.open",
        edit: {
          item: source,
          original,
          stash: {
            draft: { ...draft, ...(retry && { retry: structuredClone(unwrap(retry)) }) },
            cursor: cursor ?? draft.prompt.length,
          },
        },
      },
      active,
    )
    return true
  }
  const confirmEdit = async (delivery: ComposerDelivery) => {
    const active = captureSessionOwnership()
    const current = untrack(mutation)
    if (!active || busy() || current.status !== "editing") return
    const { item, original } = current.edit
    const draft = input.draft.capture()
    const blank = !draft.prompt.trim() && !draft.attachments.length && !draft.cards?.some(hasComment)
    if (blank) {
      setState("error", "")
      dispatch({ type: "edit.confirm", kind: "blank" }, active)
      return
    }
    if (state.session?.revert) {
      setState("error", translateSync("session.queue.editReverted"))
      return
    }
    if (!queued().some(({ id }) => id === item.id)) {
      setState("error", translateSync("session.queue.editUnavailable"))
      return
    }
    const request = buildQueuedPromptEdit(item, original, draft)
    const unchanged = JSON.stringify(request) === JSON.stringify(buildQueuedPromptEdit(item, original, original.draft))
    setState("error", "")
    if (unchanged) {
      dispatch({ type: "edit.confirm", kind: "unchanged" }, active)
      if (delivery === "steer") await change(item.id, "steer")
      return
    }
    if (!dispatch({ type: "edit.confirm", kind: "changed" }, active)) return
    const attempt = current.attempt + 1
    const check = () => {
      const status = untrack(mutation)
      if (!active.current() || status.status !== "saving" || status.attempt !== attempt || input.disabled())
        throw new Error(translateSync("session.queue.editUnavailable"))
      if (state.session?.revert) throw new Error(translateSync("session.queue.editReverted"))
    }
    await replaceQueuedPrompt({
      owner: active,
      original: item,
      request,
      delivery,
      check,
      committed: () => dispatch({ type: "edit.committed", attempt }, active),
    }).then(
      () => dispatch({ type: "succeeded", attempt }, active),
      (error: unknown) => dispatch({ type: "failed", attempt, error }, active),
    )
  }
  const delivery = {
    count: () => rows.length,
    delivery: () => (input.working() ? (input.behavior?.() ?? "steer") : "steer"),
    alternate: () => {
      if (!input.working()) return undefined
      return input.behavior?.() === "queue" ? "steer" : "queue"
    },
    confirmEdit,
    cancelEdit: () => {
      if (dispatch({ type: "edit.cancel" }, captureSessionOwnership())) setState("error", "")
    },
    editFirst: () => !!rows[0] && edit(rows[0].id),
  } satisfies ComposerQueue
  return {
    ...delivery,
    pending,
    rows: () => rows,
    editing,
    edit,
    working: input.working,
    busy,
    saving: () => mutation().status === "saving",
    undoing: () => selectQueueUndoing(mutation()),
    steer: (id: string) => change(id, "steer"),
    remove: (id: string) => change(id, "remove"),
    undo: (id: string) => change(id, "undo"),
  }
}

export type SessionQueue = ReturnType<typeof createSessionQueue>
export type SessionQueueView = Pick<
  SessionQueue,
  "rows" | "working" | "busy" | "editing" | "edit" | "steer" | "remove" | "undo"
>
