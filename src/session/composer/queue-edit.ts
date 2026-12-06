import {
  isInvalidRequestError,
  isMessageNotFoundError,
  isSessionNotFoundError,
  isUnauthorizedError,
  type SessionInboxUser,
  type SessionPromptInput,
} from "@opencode/client/promise"
import { SessionMessage } from "@opencode/schema/session-message"
import { copyQueuedPrompt } from "@/composer/queued-prompt"
import { translateSync } from "@/runtime/i18n/language"
import { bounded } from "@/runtime/server/operation"
import type { captureSessionOwnership } from "@/session/session-ownership"
import type { QueuedPrompt } from "./queue-machine"

type Owner = NonNullable<ReturnType<typeof captureSessionOwnership>>
type Request = Pick<SessionPromptInput, "text" | "files" | "agents" | "skills" | "metadata">
type Replacement = { original: QueuedPrompt; id: string; receipt?: SessionInboxUser; rejected?: boolean }
type InboxEvent = "enqueued" | "delivered" | "cancelled" | "delivery.changed"
type ReorderReason = "changed" | "failed" | "uncertain"

const unavailable = () => new Error(translateSync("session.queue.editUnavailable"))
const changed = () => new Error(translateSync("session.queue.editChanged"))
const reorderMessages = {
  changed: "session.queue.reorderChanged",
  failed: "session.queue.reorderFailed",
  uncertain: "session.queue.reorderUncertain",
} as const

export class QueueReorderError extends Error {
  constructor(
    readonly reason: ReorderReason,
    cause?: unknown,
  ) {
    super(translateSync(reorderMessages[reason]), { cause })
  }
}

function trackRewrite(owner: Owner) {
  const { sessionID, runtime } = owner
  const { inbox, message, prompt } = owner.client.session
  const pending = () => bounded((signal) => inbox.list({ sessionID }, { signal }), { signal: runtime.signal })
  const status = new Map<string, InboxEvent>()
  const removed = new Set<string>()
  const published = new Set<string>()
  const replacements: Replacement[] = []
  const stop = runtime.events.listen(({ details: event }) => {
    if (!("inboxID" in event.data) || event.data.sessionID !== sessionID) return
    const id = event.data.inboxID
    if (event.type === "session.inbox.delivered") status.set(id, "delivered")
    if (status.get(id) === "delivered") return
    if (event.type === "session.inbox.cancelled") status.set(id, "cancelled")
    if (status.get(id) === "cancelled") return
    if (event.type === "session.inbox.delivery.changed") status.set(id, "delivery.changed")
    if (event.type === "session.inbox.enqueued" && !status.has(id)) status.set(id, "enqueued")
  })
  const delivered = (id: string) => status.get(id) === "delivered" || !!runtime.deliveredPrompt(id)
  const stillQueued = (id: string) => !delivered(id) && (!status.has(id) || status.get(id) === "enqueued")
  const confirmWithdrawal = (id: string) => {
    if (status.get(id) !== "cancelled" || delivered(id)) return false
    removed.add(id)
    return true
  }
  const durableMessage = (id: string) =>
    bounded((signal) => message.get({ sessionID, messageID: id }, { signal })).then(
      () => {
        status.set(id, "delivered")
        return true
      },
      (error) => {
        if (isMessageNotFoundError(error)) return false
        if (status.get(id) === "cancelled") return false
        throw error
      },
    )

  // A cancellation event or an acknowledged DELETE with no transcript message
  // distinguishes withdrawal from delivery. A missing inbox row cannot do that.
  const cancel = async (inboxID: string, retry = true) => {
    const remove = () => bounded((signal) => inbox.cancel({ sessionID, inboxID }, { signal }))
    if (delivered(inboxID)) return false
    if (status.get(inboxID) !== "cancelled") {
      try {
        await remove().catch((error) => {
          if (status.get(inboxID) === "cancelled" || delivered(inboxID)) return
          if (retry) return remove()
          throw error
        })
      } catch (error) {
        if (delivered(inboxID)) return false
        if (status.get(inboxID) !== "cancelled") throw error
      }
      if (delivered(inboxID)) return false
      if (status.get(inboxID) !== "cancelled") {
        const exists = await durableMessage(inboxID)
        if (exists || delivered(inboxID)) return false
      }
    }
    removed.add(inboxID)
    return true
  }

  const admit = async (copy: Replacement, request: Request, delivery: "queue" | "steer") => {
    replacements.push(copy)
    try {
      copy.receipt = await bounded((signal) =>
        prompt(
          {
            ...request,
            id: copy.id,
            sessionID,
            delivery,
            ...(delivery === "queue" ? { resume: false } : {}),
          },
          { signal },
        ),
      )
    } catch (error) {
      copy.rejected = isInvalidRequestError(error) || isUnauthorizedError(error) || isSessionNotFoundError(error)
      if (!copy.rejected && owner.current()) {
        copy.receipt = ((await pending().catch(() => undefined)) ?? []).find(
          (item): item is SessionInboxUser => item.id === copy.id && item.type === "user",
        )
      }
      if (delivery === "queue" || (!copy.receipt && !delivered(copy.id) && status.get(copy.id) !== "enqueued"))
        throw error
    }
  }

  const withdraw = async (copy: Replacement) => {
    if (copy.rejected) return true
    const observed = copy.receipt || status.has(copy.id)
    const cancelled = await cancel(copy.id).catch(() => false)
    // A failed POST with no confirmation can still finish after an idempotent DELETE.
    return cancelled && (!!observed || status.get(copy.id) === "cancelled")
  }

  const publish = () => {
    if (!owner.current()) return
    const receipts = replacements.flatMap(({ id, receipt }) =>
      receipt &&
      !published.has(id) &&
      !removed.has(id) &&
      !delivered(id) &&
      status.get(id) !== "cancelled" &&
      status.get(id) !== "delivery.changed"
        ? [receipt]
        : [],
    )
    for (const { id } of receipts) published.add(id)
    for (const id of published) {
      if (delivered(id) || status.get(id) === "cancelled") removed.add(id)
    }
    if (removed.size || receipts.length)
      runtime.updatePending((items) => {
        const existing = new Set(items.map((item) => item.id))
        return [...items.filter((item) => !removed.has(item.id)), ...receipts.filter((item) => !existing.has(item.id))]
      })
  }

  const finish = () => {
    stop()
    publish()
  }

  return {
    pending,
    replacements,
    delivered,
    durableMessage,
    confirmWithdrawal,
    stillQueued,
    cancel,
    admit,
    withdraw,
    publish,
    finish,
  }
}

export async function replaceQueuedPrompt(input: {
  owner: Owner
  original: QueuedPrompt
  request: Request
  delivery: "queue" | "steer"
  check: () => void
  committed: () => void
}) {
  const { owner, original, request, delivery, check, committed } = input
  const { pending, replacements, stillQueued, cancel, admit, withdraw, finish } = trackRewrite(owner)
  try {
    check()
    const queue = (await pending()).filter((item) => item.delivery === "queue")
    check()
    const index = queue.findIndex((item) => item.id === original.id)
    const current = queue[index]
    if (current?.type !== "user" || !stillQueued(original.id)) throw unavailable()
    const suffix = delivery === "queue" ? queue.slice(index) : [current]
    if (!suffix.every((item): item is QueuedPrompt => item.type === "user")) throw changed()
    try {
      for (const item of suffix) {
        check()
        if (!stillQueued(item.id)) throw changed()
        await admit(
          { original: item, id: SessionMessage.ID.create() },
          item.id === original.id ? request : copyQueuedPrompt(item),
          delivery,
        )
      }
      if (delivery === "queue") {
        const latest = (await pending()).filter((item) => item.delivery === "queue")
        check()
        const start = latest.findIndex((item) => item.id === original.id)
        const expected = [...suffix.map((item) => item.id), ...replacements.map((copy) => copy.id)]
        if (start < 0 || expected.some((id, offset) => latest[start + offset]?.id !== id || !stillQueued(id)))
          throw changed()
      }
    } catch (error) {
      const withdrawn = await Promise.all(replacements.map(withdraw))
      if (withdrawn.some((safe) => !safe)) committed()
      throw error
    }
    committed()

    // Cancel from the tail so the surviving originals keep their order during the rewrite.
    // If one original escapes cancellation, withdraw its copy while it can still be withdrawn.
    let failure: { error: unknown } | undefined
    for (const copy of [...replacements].reverse()) {
      if (failure) {
        await withdraw(copy)
        continue
      }
      try {
        if (!stillQueued(copy.original.id) || !(await cancel(copy.original.id))) throw changed()
      } catch (error) {
        await withdraw(copy)
        failure = { error }
      }
    }
    if (failure) throw failure.error
  } finally {
    finish()
  }
}

// Inbox payloads are JSON values. Ignore object key order and optional fields
// omitted by the wire codec while preserving array order and primitive values.
function samePayload(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => samePayload(value, b[i]))
    )
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left).filter((key) => left[key] !== undefined)
  return (
    keys.length === Object.keys(right).filter((key) => right[key] !== undefined).length &&
    keys.every((key) => Object.hasOwn(right, key) && samePayload(left[key], right[key]))
  )
}

export async function reorderQueuedPrompts(input: {
  owner: Owner
  before: readonly string[]
  after: readonly string[]
  check: () => void
  onMapped: (moved: ReadonlyMap<string, string>) => void
}): Promise<void> {
  const { owner, before, after, check, onMapped } = input
  const prefix = before.findIndex((id, index) => after[index] !== id)
  const ids = new Set(before)
  if (
    prefix < 0 ||
    ids.size !== before.length ||
    new Set(after).size !== ids.size ||
    after.length !== ids.size ||
    after.some((id) => !ids.has(id))
  )
    throw new QueueReorderError("changed")

  const {
    pending,
    replacements,
    delivered,
    durableMessage,
    confirmWithdrawal,
    stillQueued,
    cancel,
    admit,
    withdraw,
    publish,
    finish,
  } = trackRewrite(owner)
  const verify = () => {
    try {
      check()
    } catch (error) {
      throw new QueueReorderError("changed", error)
    }
  }
  const assertQueue = async (expected: readonly string[]) => {
    const queued = (await pending()).filter((item) => item.delivery === "queue")
    verify()
    if (
      queued.length !== expected.length ||
      !queued.every(
        (item, i): item is QueuedPrompt => item.type === "user" && item.id === expected[i] && stillQueued(item.id),
      )
    )
      throw new QueueReorderError("changed")
    return queued
  }

  const copies = new Map<string, Replacement>()
  const keep = new Set<string>()
  let uncertain: Replacement | undefined
  try {
    verify()
    const queue = await assertQueue(before)
    const moved = new Map<string, string>()
    const originals = new Map(queue.slice(prefix).map((item) => [item.id, item]))
    for (const originalID of after.slice(prefix)) {
      verify()
      if (before.some((id) => !stillQueued(id)) || replacements.some((copy) => !stillQueued(copy.id)))
        throw new QueueReorderError("changed")
      const original = originals.get(originalID)!
      const copy: Replacement = { original, id: SessionMessage.ID.create() }
      copies.set(originalID, copy)
      moved.set(originalID, copy.id)
      onMapped(new Map(moved))
      verify()
      await admit(copy, copyQueuedPrompt(original), "queue")
      const receipt = copy.receipt
      if (
        receipt?.id !== copy.id ||
        receipt.sessionID !== owner.sessionID ||
        receipt.type !== "user" ||
        receipt.delivery !== "queue" ||
        !samePayload(receipt.payload, original.payload)
      )
        throw new QueueReorderError("changed")
    }
    const expected = [...before, ...replacements.map((copy) => copy.id)]
    await assertQueue(expected)
    if (expected.some((id) => !stillQueued(id))) throw new QueueReorderError("changed")

    // Make validated copies available before a cancellation event can remove an original.
    publish()
    verify()
    if (expected.some((id) => !stillQueued(id))) throw new QueueReorderError("changed")

    for (const original of queue.slice(prefix).reverse()) {
      verify()
      const copy = copies.get(original.id)!
      if (!stillQueued(original.id) || !stillQueued(copy.id)) throw new QueueReorderError("changed")
      uncertain = copy
      const cancelled = await cancel(original.id, false)
      uncertain = undefined
      if (!cancelled) throw new QueueReorderError("changed")
      keep.add(copy.id)
      if (replacements.some(({ id }) => keep.has(id) && !stillQueued(id))) throw new QueueReorderError("uncertain")
    }
    verify()
  } catch (error) {
    let failure = error
    if (uncertain) {
      const id = uncertain.original.id
      if (!delivered(id) && !confirmWithdrawal(id)) await durableMessage(id).catch(() => undefined)
      if (delivered(id)) {
        uncertain = undefined
        failure = new QueueReorderError("changed", error)
      } else if (confirmWithdrawal(id)) {
        keep.add(uncertain.id)
        uncertain = undefined
      }
    }
    const settlement = await Promise.all(
      replacements.filter((copy) => !keep.has(copy.id) && copy !== uncertain).map(withdraw),
    )
    if (uncertain || settlement.some((safe) => !safe)) throw new QueueReorderError("uncertain", error)
    if (failure instanceof QueueReorderError) throw failure
    throw new QueueReorderError("failed", failure)
  } finally {
    finish()
  }
}
