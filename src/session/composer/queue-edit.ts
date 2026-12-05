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
type Replacement = { original: QueuedPrompt; id: string; receipt?: SessionInboxUser; rejected?: boolean }
type InboxEvent = "enqueued" | "delivered" | "cancelled" | "delivery.changed"

const unavailable = () => new Error(translateSync("session.queue.editUnavailable"))
const changed = () => new Error(translateSync("session.queue.editChanged"))

export async function replaceQueuedPrompt(input: {
  owner: Owner
  original: QueuedPrompt
  request: Pick<SessionPromptInput, "text" | "files" | "agents" | "skills" | "metadata">
  delivery: "queue" | "steer"
  check: () => void
  committed: () => void
}) {
  const { owner, original, request, delivery, check, committed } = input
  const { sessionID, runtime } = owner
  const { inbox, message, prompt } = owner.client.session
  const pending = () => bounded((signal) => inbox.list({ sessionID }, { signal }), { signal: runtime.signal })
  const status = new Map<string, InboxEvent>()
  const removed = new Set<string>()
  const replacements: Replacement[] = []
  const stop = runtime.events.listen(({ details: event }) => {
    if (!("inboxID" in event.data) || event.data.sessionID !== sessionID) return
    const id = event.data.inboxID
    if (event.type === "session.inbox.delivered") status.set(id, "delivered")
    if (event.type === "session.inbox.cancelled") status.set(id, "cancelled")
    if (status.get(id) === "delivered" || status.get(id) === "cancelled") return
    if (event.type === "session.inbox.delivery.changed") status.set(id, "delivery.changed")
    if (event.type === "session.inbox.enqueued" && !status.has(id)) status.set(id, "enqueued")
  })
  const delivered = (id: string) => status.get(id) === "delivered" || !!runtime.deliveredPrompt(id)
  const stillQueued = (id: string) => !delivered(id) && (!status.has(id) || status.get(id) === "enqueued")

  // DELETE also succeeds for a delivered prompt. A cancellation event or the absence
  // of a transcript message after DELETE distinguishes withdrawal from delivery.
  const cancel = async (inboxID: string) => {
    const remove = () => bounded((signal) => inbox.cancel({ sessionID, inboxID }, { signal }))
    if (delivered(inboxID)) return false
    if (status.get(inboxID) !== "cancelled") {
      await remove().catch(() => (status.get(inboxID) === "cancelled" ? undefined : remove()))
      if (delivered(inboxID)) return false
      if (status.get(inboxID) !== "cancelled") {
        const exists = await bounded((signal) => message.get({ sessionID, messageID: inboxID }, { signal })).then(
          () => true,
          (error) => {
            if (isMessageNotFoundError(error)) return false
            throw error
          },
        )
        if (exists || delivered(inboxID)) return false
      }
    }
    removed.add(inboxID)
    return true
  }

  const admit = async (item: QueuedPrompt) => {
    const copy: Replacement = { original: item, id: SessionMessage.ID.create() }
    replacements.push(copy)
    try {
      copy.receipt = await bounded((signal) =>
        prompt(
          {
            ...(item.id === original.id ? request : copyQueuedPrompt(item)),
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
        await admit(item)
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
    stop()
    if (owner.current()) {
      const receipts = replacements.flatMap(({ id, receipt }) =>
        receipt &&
        !removed.has(id) &&
        !delivered(id) &&
        status.get(id) !== "cancelled" &&
        status.get(id) !== "delivery.changed"
          ? [receipt]
          : [],
      )
      if (removed.size || receipts.length)
        runtime.updatePending((items) => {
          const existing = new Set(items.map((item) => item.id))
          return [
            ...items.filter((item) => !removed.has(item.id)),
            ...receipts.filter((item) => !existing.has(item.id)),
          ]
        })
    }
  }
}
