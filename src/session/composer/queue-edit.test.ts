import { expect, test } from "bun:test"
import type { OpenCodeEvent, SessionInboxInfo, SessionInboxUser, SessionPromptInput } from "@opencode/client/promise"
import { reorderQueuedPrompts } from "./queue-edit"

type Input = Parameters<typeof reorderQueuedPrompts>[0]
type EventType = "cancelled" | "delivered" | "enqueued" | "delivery.changed"
const before = ["A", "B", "C", "D"]
const after = ["A", "D", "B", "C"]

function item(id: string): SessionInboxUser {
  return { id, sessionID: "session", time: { created: 1 }, type: "user", delivery: "queue", payload: { text: id } }
}

function fixture() {
  const inbox: SessionInboxInfo[] = before.map(item)
  const writes: string[] = []
  const messages = new Set<string>()
  const names = new Map<string, string>()
  const original = (id: string) => inbox.find((row): row is SessionInboxUser => row.id === id && row.type === "user")!
  const label = (id: string) => names.get(id) ?? id
  const order = () => inbox.map(({ id }) => label(id))
  const pull = (id: string) => {
    const index = inbox.findIndex((entry) => entry.id === id)
    if (index >= 0) inbox.splice(index, 1)
  }
  let reads = 0
  let current = true
  let listener: ((entry: { details: OpenCodeEvent }) => void) | undefined
  let pending = [...inbox]
  const fixture = {
    inbox,
    writes,
    messages,
    original,
    order,
    pull,
    pending: () => pending.map(({ id }) => label(id)),
    watching: () => !!listener,
    retire: () => {
      current = false
    },
    event: (type: EventType, inboxID: string, sessionID = "session") =>
      listener?.({ details: { type: `session.inbox.${type}`, data: { sessionID, inboxID } } as OpenCodeEvent }),
    read: (_count: number) => {},
    updated: () => {},
    post: (request: SessionPromptInput, copy: SessionInboxUser) => {
      inbox.push(copy)
      return copy
    },
    cancel: (id: string, _name: string) => pull(id),
    input: {
      before,
      after,
      check: () => {
        if (!current) throw new Error("retired")
      },
      onMapped: (moved: ReadonlyMap<string, string>) => {
        for (const [id, copy] of moved) names.set(copy, `${id}′`)
      },
      owner: {
        sessionID: "session",
        current: () => current,
        client: {
          session: {
            inbox: {
              list: ({ sessionID }: { sessionID: string }) => {
                expect(sessionID).toBe("session")
                expect(listener).toBeDefined()
                fixture.read(++reads)
                return [...inbox]
              },
              cancel: ({ sessionID, inboxID }: { sessionID: string; inboxID: string }) => {
                expect(sessionID).toBe("session")
                const name = label(inboxID)
                writes.push(`DELETE ${name}`)
                return fixture.cancel(inboxID, name)
              },
            },
            prompt: (request: SessionPromptInput) => {
              const { id, sessionID, text, delivery, resume } = request
              expect(sessionID).toBe("session")
              expect(delivery).toBe("queue")
              expect(resume).toBe(false)
              expect(label(id!)).toBe(`${text}′`)
              writes.push(`POST ${label(id!)}`)
              return fixture.post(request, { ...original(text), id: id! })
            },
            message: {
              get: ({ messageID }: { messageID: string }) => {
                if (!messages.has(messageID)) throw { _tag: "MessageNotFoundError", messageID }
                return { id: messageID }
              },
            },
          },
        },
        runtime: {
          signal: new AbortController().signal,
          events: {
            listen: (callback: typeof listener) => {
              listener = callback
              return () => {
                listener = undefined
              }
            },
          },
          deliveredPrompt: () => undefined,
          updatePending: (update: (items: SessionInboxInfo[]) => SessionInboxInfo[]) => {
            pending = update(pending)
            fixture.updated()
          },
        },
      } as unknown as Input["owner"],
    },
  }
  return fixture
}

const posts = ["POST D′", "POST B′", "POST C′"]

test("copies stored files and mentions in target order and cancels the original suffix tail first", async () => {
  const f = fixture()
  const d = f.original("D")
  const mention = { start: 0, end: 1, text: "D" }
  const source = { type: "uri" as const, uri: "file:///folder/file.txt" }
  d.payload = {
    text: "D",
    files: [{ data: "YQ==", mime: "text/plain", source, name: "file.txt", description: "note", mention }],
    agents: [{ name: "build", mention }],
    skills: [{ id: "skill_test", name: "test", text: "resolved skill content", mention }],
    metadata: { opaque: { x: [2, { a: "b" }], y: null } },
  }
  f.inbox.splice(2, 0, { ...item("steered"), delivery: "steer" })
  const post = f.post
  f.post = (request, copy) => {
    if (request.text === "D") {
      expect(request.files).toEqual([
        { uri: "data:text/plain;base64,YQ==", source, name: "file.txt", description: "note", mention },
      ])
      expect(request.agents).toEqual([{ name: "build", mention }])
      expect(request.skills).toEqual([{ id: "skill_test", mention }])
      expect(request.metadata).toEqual({ opaque: { x: [2, { a: "b" }], y: null } })
      copy.payload = { ...copy.payload, metadata: { opaque: { y: null, x: [2, { a: "b" }] } } }
    }
    f.event("enqueued", copy.id)
    return post(request, copy)
  }
  const cancel = f.cancel
  f.cancel = (id, name) => {
    if (name === "D") expect(f.pending()).toEqual(["A", "B", "C", "D", "D′", "B′", "C′"])
    cancel(id, name)
  }
  await reorderQueuedPrompts(f.input)
  expect(f.writes).toEqual([...posts, "DELETE D", "DELETE C", "DELETE B"])
  expect(f.order()).toEqual(["A", "steered", "D′", "B′", "C′"])
  expect(f.pending()).toEqual(["A", "D′", "B′", "C′"])
  expect(f.watching()).toBe(false)
})

test.each([
  { before: ["A", "B", "C", "D"], after: ["A", "B", "C", "D"] },
  { before: ["A", "B", "C", "D"], after: ["A", "B", "C", "C"] },
  { before: ["A", "B", "C", "D"], after: ["A", "B", "C", "E"] },
  { before: ["A", "B", "C", "D"], after: ["A", "B", "C"] },
])("rejects an invalid or unchanged permutation before reading the inbox ($after)", async (orders) => {
  const f = fixture()
  f.read = () => {
    throw new Error("unexpected read")
  }
  await expect(reorderQueuedPrompts({ ...f.input, ...orders })).rejects.toMatchObject({ reason: "changed" })
  expect(f.writes).toEqual([])
})

test.each(["changed order", "queued control item"])(
  "rejects a fresh baseline with %s and makes no writes",
  async (change) => {
    const f = fixture()
    if (change === "changed order") f.inbox.reverse()
    else f.inbox.push({ ...item("control"), type: "compaction", payload: {} })
    const survivors = f.order()
    await expect(reorderQueuedPrompts(f.input)).rejects.toMatchObject({ reason: "changed" })
    expect(f.writes).toEqual([])
    expect(f.order()).toEqual(survivors)
  },
)

test("withdraws a receipt whose resolved skill content changed", async () => {
  const f = fixture()
  f.original("D").payload.skills = [{ id: "skill", name: "test", text: "before" }]
  const post = f.post
  f.post = (request, copy) =>
    post(request, { ...copy, payload: { ...copy.payload, skills: [{ id: "skill", name: "test", text: "after" }] } })
  await expect(reorderQueuedPrompts(f.input)).rejects.toMatchObject({ reason: "changed" })
  expect(f.writes).toEqual(["POST D′", "DELETE D′"])
  expect(f.order()).toEqual(["A", "B", "C", "D"])
})

test("withdraws copies when the final inbox read contains an append after the copies", async () => {
  const f = fixture()
  f.read = (count) => {
    if (count === 2) f.inbox.push(item("E"))
  }
  await expect(reorderQueuedPrompts(f.input)).rejects.toMatchObject({ reason: "changed" })
  expect(f.writes).toEqual([...posts, "DELETE D′", "DELETE B′", "DELETE C′"])
  expect(f.order()).toEqual(["A", "B", "C", "D", "E"])
})

test.each(["rejected", "lost after acceptance", "lost without evidence"] as const)(
  "settles a later POST that was %s",
  async (outcome) => {
    const f = fixture()
    const post = f.post
    f.post = (request, copy) => {
      if (request.text !== "B") return post(request, copy)
      if (outcome === "rejected") throw { _tag: "InvalidRequestError" }
      if (outcome === "lost after acceptance") post(request, copy)
      throw new Error("connection lost")
    }
    await expect(reorderQueuedPrompts(f.input)).rejects.toMatchObject({
      reason: outcome === "lost without evidence" ? "uncertain" : "failed",
    })
    expect(f.writes).toEqual(["POST D′", "POST B′", "DELETE D′", ...(outcome === "rejected" ? [] : ["DELETE B′"])])
    expect(f.order()).toEqual(["A", "B", "C", "D"])
  },
)

test.each(["delivered", "cancelled", "delivery.changed"] as const)(
  "respects an original %s after commit",
  async (event) => {
    const f = fixture()
    const cancel = f.cancel
    f.cancel = (id, name) => {
      cancel(id, name)
      if (name !== "D") return
      if (event === "delivery.changed") f.original("C").delivery = "steer"
      else f.pull("C")
      f.event(event, "C")
    }
    await expect(reorderQueuedPrompts(f.input)).rejects.toMatchObject({ reason: "changed" })
    expect(f.writes).toEqual([...posts, "DELETE D", "DELETE B′", "DELETE C′"])
    expect(f.order()).toEqual(event === "delivery.changed" ? ["A", "B", "C", "D′"] : ["A", "B", "D′"])
  },
)

test.each(["delivered", "cancelled"] as const)(
  "keeps the original when a replacement is %s after commit",
  async (event) => {
    const f = fixture()
    const cancel = f.cancel
    f.cancel = (id, name) => {
      cancel(id, name)
      if (name !== "D") return
      const copy = f.inbox.at(-1)!
      f.pull(copy.id)
      f.event(event, copy.id)
    }
    await expect(reorderQueuedPrompts(f.input)).rejects.toMatchObject({
      reason: event === "delivered" ? "uncertain" : "changed",
    })
    expect(f.writes).toEqual([...posts, "DELETE D", "DELETE B′"])
    expect(f.order()).toEqual(["A", "B", "C", "D′"])
  },
)

test("uses a durable message to distinguish an acknowledged DELETE from withdrawal", async () => {
  const f = fixture()
  const cancel = f.cancel
  f.cancel = (id, name) => {
    cancel(id, name)
    if (name === "C") f.messages.add(id)
  }
  await expect(reorderQueuedPrompts(f.input)).rejects.toMatchObject({ reason: "changed" })
  expect(f.writes).toEqual([...posts, "DELETE D", "DELETE C", "DELETE B′", "DELETE C′"])
  expect(f.order()).toEqual(["A", "B", "D′"])
})

test.each(["durable message", "cancellation event", "no proof"] as const)(
  "settles a lost DELETE response with %s",
  async (evidence) => {
    const f = fixture()
    const cancel = f.cancel
    f.cancel = (id, name) => {
      cancel(id, name)
      if (name !== "C") return
      if (evidence === "cancellation event") f.event("cancelled", id)
      if (evidence === "durable message") f.messages.add(id)
      throw new Error("connection lost")
    }
    if (evidence === "cancellation event") await reorderQueuedPrompts(f.input)
    else
      await expect(reorderQueuedPrompts(f.input)).rejects.toMatchObject({
        reason: evidence === "no proof" ? "uncertain" : "changed",
      })
    expect(f.writes).toEqual([
      ...posts,
      "DELETE D",
      "DELETE C",
      ...(evidence === "cancellation event" ? ["DELETE B"] : ["DELETE B′"]),
      ...(evidence === "durable message" ? ["DELETE C′"] : []),
    ])
    expect(f.order()).toEqual([
      "A",
      ...(evidence === "cancellation event" ? [] : ["B"]),
      "D′",
      ...(evidence === "cancellation event" ? ["B′"] : []),
      ...(evidence === "durable message" ? [] : ["C′"]),
    ])
    expect(f.pending()).toContain("A")
    expect(f.watching()).toBe(false)
  },
)

test.each(["before commit", "after commit"] as const)(
  "cleans up using the captured client when the owner retires %s",
  async (phase) => {
    const f = fixture()
    if (phase === "before commit") {
      const post = f.post
      f.post = (request, copy) => {
        f.retire()
        return post(request, copy)
      }
    } else {
      const cancel = f.cancel
      f.cancel = (id, name) => {
        if (name === "D") f.retire()
        return cancel(id, name)
      }
    }
    await expect(reorderQueuedPrompts(f.input)).rejects.toMatchObject({ reason: "changed" })
    expect(f.writes).toEqual(
      phase === "before commit" ? ["POST D′", "DELETE D′"] : [...posts, "DELETE D", "DELETE B′", "DELETE C′"],
    )
    expect(f.order()).toEqual(phase === "before commit" ? ["A", "B", "C", "D"] : ["A", "B", "C", "D′"])
    expect(f.pending()).toEqual(
      phase === "before commit" ? ["A", "B", "C", "D"] : ["A", "B", "C", "D", "D′", "B′", "C′"],
    )
    expect(f.watching()).toBe(false)
  },
)

test("withdraws copies when publishing receipts retires the owner before the first original DELETE", async () => {
  const f = fixture()
  f.updated = f.retire
  await expect(reorderQueuedPrompts(f.input)).rejects.toMatchObject({ reason: "changed" })
  expect(f.writes).toEqual([...posts, "DELETE D′", "DELETE B′", "DELETE C′"])
  expect(f.order()).toEqual(["A", "B", "C", "D"])
  expect(f.pending()).toEqual(["A", "B", "C", "D", "D′", "B′", "C′"])
})
