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
  isQueueReorder,
  projectQueueRows,
  queuedPromptRows,
  sameQueueOrder,
  selectQueueBusy,
  selectQueueEditing,
  selectQueueUndoing,
  transitionQueue,
  type QueuedPrompt,
  type QueueEvent,
  type QueueOperation,
  type QueueProjection,
  type QueueRow,
} from "./queue-machine"
import { QueueReorderError, reorderQueuedPrompts, replaceQueuedPrompt } from "./queue-edit"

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
  const [projection, setProjection] = createSignal<QueueProjection>()
  const [keys, setKeys] = createSignal<ReadonlyMap<string, string>>(new Map())
  let activation = 0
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
        if (effect.type === "failed")
          setState(
            "error",
            effect.error instanceof QueueReorderError ? effect.error.message : readableError(effect.error),
          )
        if (effect.type === "refresh" && previous.status !== "reordering") active.runtime.schedule(0)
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
  const retireProjection = () => {
    activation++
    setProjection(undefined)
    setKeys(new Map())
  }
  createComputed(
    on(
      [currentRuntime, () => state.session?.id],
      () => {
        retireProjection()
        dispatch({ type: "reset" })
      },
      { defer: true },
    ),
  )
  onCleanup(() => {
    retireProjection()
    // Cleanup can outlive the client. Only a live edit needs ownership to restore its draft.
    const restore = selectQueueEditing(untrack(mutation)) && currentRuntime()?.alive() && state.session
    dispatch({ type: "disposed" }, restore ? captureSessionOwnership() : undefined)
  })
  const [rows, setRows] = createStore<QueueRow[]>([])
  const pendingQueue = createMemo(() =>
    state.sessionPending.filter((item) => item.sessionID === state.session?.id && item.delivery === "queue"),
  )
  const queued = createMemo(() => pendingQueue().filter((item): item is QueuedPrompt => item.type === "user"))
  createComputed(() => {
    const optimistic = projection()
    const mapping = keys()
    const projected = projectQueueRows(queuedPromptRows(queued()), mapping, optimistic)
    // Keep each surviving row's proxy so Solid's For retains its focused controls across inbox reads.
    setRows(reconcile(projected, { key: "key" }))
    if (!optimistic && mapping.size) {
      const live = new Set(projected.map((row) => row.id))
      const retained = new Map([...mapping].filter(([id]) => live.has(id)))
      if (retained.size !== mapping.size) setKeys(retained)
    }
  })
  const busy = () => input.disabled() || selectQueueBusy(mutation())
  const reorderEnabled = () => !input.disabled() && !state.session?.revert
  const canReorder = () => {
    const items = pendingQueue()
    return (
      reorderEnabled() &&
      mutation().status === "idle" &&
      rows.length >= 2 &&
      items.every((item) => item.type === "user")
    )
  }
  const beginReorder = () => {
    if (!canReorder()) return
    const owner = captureSessionOwnership()
    if (!owner) return
    const origin = activation
    const gestureState = untrack(mutation)
    const before = Object.freeze(rows.map((row) => row.id))
    const ownsView = () => origin === activation && owner.current()
    let dropped = false
    return {
      before,
      async reorder(after: readonly string[]) {
        if (dropped) return
        dropped = true
        if (!isQueueReorder(before, after) || !ownsView() || gestureState !== untrack(mutation) || !canReorder()) return
        if (
          !sameQueueOrder(
            before,
            rows.map((row) => row.id),
          )
        ) {
          setState("error", translateSync("session.queue.reorderChanged"))
          owner.runtime.schedule(0)
          return
        }
        const next = { after: [...after], moved: new Map<string, string>(), confirmed: false }
        if (!dispatch({ type: "reorder.requested" }, owner)) return
        const current = untrack(mutation)
        if (current.status !== "reordering") return
        const { attempt } = current
        const ownsAttempt = () => ownsView() && current === untrack(mutation)
        const check = () => {
          if (!ownsAttempt() || !reorderEnabled()) throw new QueueReorderError("changed")
        }
        let projected: QueueProjection = next
        batch(() => {
          setProjection(projected)
          setState("error", "")
        })
        try {
          await reorderQueuedPrompts({
            owner: { ...owner, current: ownsAttempt },
            before,
            after: next.after,
            check,
            onMapped(moved) {
              if (!ownsAttempt()) return
              projected = { ...projected, moved }
              setProjection(projected)
            },
          })
          if (!ownsAttempt()) return
          batch(() => {
            const mapping = new Map(untrack(keys))
            for (const [original, copy] of projected.moved) {
              mapping.set(copy, mapping.get(original) ?? original)
              mapping.delete(original)
            }
            setKeys(mapping)
            projected = { ...projected, confirmed: true }
            setProjection(projected)
            dispatch({ type: "reorder.succeeded", attempt }, owner)
          })
        } catch (error) {
          if (!ownsAttempt()) return
          batch(() => {
            setProjection(undefined)
            dispatch(
              {
                type: "reorder.failed",
                attempt,
                error: error instanceof QueueReorderError ? error : new QueueReorderError("failed", error),
              },
              owner,
            )
          })
        } finally {
          if (!ownsView()) {
            // A new activation may have read temporary copies while the retired rewrite was cleaning up.
            const runtime = currentRuntime()
            if (
              runtime?.alive() &&
              runtime.api === owner.client &&
              runtime.id === owner.sessionID &&
              state.session?.id === owner.sessionID
            )
              runtime.schedule(0)
          }
        }
        // Mixed SSE and HTTP receipts can temporarily leave the pending cache in
        // insertion order. Hold our confirmed order until the runtime acknowledges a fresh read.
        if (!ownsView()) return
        void owner.runtime
          .refreshMessages()
          .catch(() => {})
          .finally(() => {
            if (ownsView() && untrack(projection) === projected) setProjection(undefined)
          })
      },
    }
  }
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
    canReorder,
    beginReorder,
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
  "rows" | "working" | "busy" | "editing" | "edit" | "steer" | "remove" | "undo" | "canReorder" | "beginReorder"
>
