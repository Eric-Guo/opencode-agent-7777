import { afterEach, beforeEach, expect, test } from "bun:test"
import { OpenCode, type OpenCodeEvent, type SessionInfo } from "@opencode/client/promise"
import { createComputed, createRoot } from "solid-js"
import { Skill } from "@opencode/schema/skill"
import { Schema } from "effect"
import { currentRuntime, setSessionClient, setState, state } from "@/runtime/server/session-store-compact"
import { createPromptState, type PromptDraft } from "@/composer/state"
import { buildPromptRequest } from "@/composer/request"
import { PromptDraft as PromptDraftSchema } from "@/composer/schema"
import { createSessionQueue, queuedPromptUndoDraft, type QueuedPrompt } from "./queue"
import { browserSuite } from "@/runtime/server/runtime.test-fixture"

browserSuite(import.meta.path, () => {
  const disposers: VoidFunction[] = []

  function connect(client: Parameters<typeof setSessionClient>[0]) {
    setSessionClient(client)
    if (client) currentRuntime()!.updatePending(() => [item()])
  }

  function makeQueue(input: Partial<Parameters<typeof createSessionQueue>[0]> = {}) {
    return createRoot((dispose) => {
      disposers.push(dispose)
      return createSessionQueue({
        draft: createPromptState(),
        restoreFocus: () => {},
        working: () => true,
        disabled: () => false,
        ...input,
      })
    })
  }

  function item(): QueuedPrompt {
    return {
      id: "queued",
      sessionID: "session",
      time: { created: 1 },
      type: "user",
      delivery: "queue",
      payload: { text: "later" },
    }
  }

  beforeEach(() => {
    setState({
      session: { id: "session", location: { directory: "/repo" } } as SessionInfo,
      error: "",
      sessionMessages: [],
    })
    connect(OpenCode.make({ baseUrl: "http://fixture.local" }))
  })

  afterEach(() => {
    disposers.splice(0).forEach((dispose) => dispose())
    connect(undefined)
    setState({ session: undefined, error: "" })
  })

  test("uses upstream's default delivery and offers Queue only while work is running", () => {
    let working = false
    const queue = makeQueue({ working: () => working, disabled: () => false })
    expect(queue.delivery()).toBe("steer")
    expect(queue.alternate()).toBeUndefined()
    working = true
    expect(queue.alternate()).toBe("queue")
    expect(queue.count()).toBe(1)
    expect(queue.rows()).toEqual([{ id: "queued", text: "later", attachments: 0 }])
    setState("session", { id: "other", location: { directory: "/repo" } } as SessionInfo)
    expect(queue.rows()).toEqual([])
  })

  test("applies follow-up preferences only to running turns and offers the opposite shortcut", () => {
    let working = false
    let behavior: "queue" | "steer" = "queue"
    const queue = makeQueue({ working: () => working, disabled: () => false, behavior: () => behavior })
    expect(queue.delivery()).toBe("steer")
    expect(queue.alternate()).toBeUndefined()
    working = true
    expect(queue.delivery()).toBe("queue")
    expect(queue.alternate()).toBe("steer")
    behavior = "steer"
    expect(queue.delivery()).toBe("steer")
    expect(queue.alternate()).toBe("queue")
    working = false
    expect(queue.delivery()).toBe("steer")
    expect(queue.alternate()).toBeUndefined()
  })

  test.each(["steer", "remove"] as const)("%s uses the server inbox API", async (action) => {
    const requests: unknown[] = []
    const original = item()
    currentRuntime()!.updatePending(() => [original])
    connect(
      OpenCode.make({
        baseUrl: "http://localhost",
        fetch: (async (input, init) => {
          const request = new Request(input, init)
          requests.push({
            path: new URL(request.url).pathname,
            method: request.method,
            body: request.method === "PATCH" ? await request.json() : undefined,
          })
          return new Response(null, { status: 204 })
        }) as typeof fetch,
      }),
    )
    currentRuntime()!.updatePending(() => [original])
    const queue = makeQueue({ working: () => true, disabled: () => false })
    await queue[action]("queued")
    expect(requests).toEqual([
      {
        path: "/api/session/session/inbox/queued",
        method: action === "steer" ? "PATCH" : "DELETE",
        body: action === "steer" ? { delivery: "steer" } : undefined,
      },
    ])
    expect(queue.rows()).toEqual([])
    expect(state.sessionPending).toEqual(action === "steer" ? [{ ...item(), delivery: "steer" }] : [])
    expect(original).toEqual(item())
    expect(queue.busy()).toBe(false)
  })

  test("preserves queued content after a failed action", async () => {
    connect(
      OpenCode.make({
        baseUrl: "http://localhost",
        fetch: (async (_input, _init) => new Response("Unavailable", { status: 503 })) as typeof fetch,
      }),
    )
    const queue = makeQueue({ working: () => true, disabled: () => false })
    await queue.remove("queued")
    expect(queue.count()).toBe(1)
    expect(state.error).not.toBe("")
    expect(queue.busy()).toBe(false)
  })

  const target = { sessionID: "session", messageID: "queued" }
  const steer = (): QueuedPrompt => ({ ...item(), delivery: "steer" })
  function inboxEvent(type: "delivered" | "cancelled" | "delivery.changed", delivery?: "queue" | "steer") {
    currentRuntime()!.apply({
      id: "evt_inbox",
      created: 2,
      type: `session.inbox.${type}`,
      data: { sessionID: target.sessionID, inboxID: target.messageID, delivery },
      location: { directory: "/repo" },
      durable: { aggregateID: target.sessionID, seq: 1, version: 1 },
    } as OpenCodeEvent)
  }

  test.each(["queue", "remove"] as const)(
    "delivery during timeline %s wins over its late HTTP result",
    async (action) => {
      const response = Promise.withResolvers<Response>()
      let writes = 0
      connect(
        OpenCode.make({
          baseUrl: "http://fixture.local",
          fetch: (async (_input, _init) => {
            writes++
            return response.promise
          }) as typeof fetch,
        }),
      )
      currentRuntime()!.updatePending(() => [steer()])
      const draft = createPromptState({ prompt: "keep", attachments: [] })
      const queue = makeQueue({ draft })
      const pending = queue.pending()!
      const write = pending[action](target)
      await pending[action](target)
      expect(writes).toBe(1)
      inboxEvent("delivered")
      await write
      expect(queue.busy()).toBe(false)
      response.resolve(new Response(null, { status: 503 }))
      await Bun.sleep(0)
      expect(state.error).toBe("")
      expect(state.sessionPending).toEqual([])
      expect(state.sessionMessages.map((row) => [row.id, row.type === "user" && row.text])).toEqual([
        ["queued", "later"],
      ])
      expect(draft.current()).toBe("keep")
    },
  )

  test("a move acknowledged by its event cannot overwrite the next promotion", async () => {
    const response = Promise.withResolvers<void>()
    const client = OpenCode.make({ baseUrl: "http://fixture.local" })
    const writes: string[] = []
    client.session.inbox.update = async ({ delivery }) => {
      writes.push(delivery)
      if (delivery === "queue") await response.promise
    }
    connect(client)
    currentRuntime()!.updatePending(() => [steer()])
    const queue = makeQueue()
    const first = queue.pending()!.queue(target)
    inboxEvent("delivery.changed", "steer")
    expect(queue.busy()).toBe(true)
    inboxEvent("delivery.changed", "queue")
    await first
    expect(queue.count()).toBe(1)
    await queue.steer(target.messageID)
    response.resolve()
    await Promise.resolve()
    expect(writes).toEqual(["queue", "steer"])
    expect(state.sessionPending).toEqual([steer()])
  })

  test("timeline callbacks require the original root activation and a still-steered user item", async () => {
    const writes: string[] = []
    const client = OpenCode.make({ baseUrl: "http://fixture.local" })
    client.session.inbox.cancel = async ({ inboxID }) => {
      writes.push(inboxID)
      throw new Error("offline")
    }
    connect(client)
    const queue = makeQueue()
    const old = queue.pending()!
    await old.remove(target)
    currentRuntime()!.updatePending(() => [steer()])
    await old.remove({ ...target, sessionID: "other" })
    setState("recentSessionSwitchingID", "other")
    await old.remove(target)
    setState("recentSessionSwitchingID", undefined)
    connect(client)
    currentRuntime()!.updatePending(() => [steer()])
    await old.remove(target)
    expect(writes).toEqual([])
    const active = queue.pending()!
    await active.remove(target)
    expect(writes).toEqual(["queued"])
    expect(state.error).toBe("offline")
    expect(state.sessionPending).toEqual([steer()])
    setState("session", "parentID", "parent")
    expect(queue.pending()).toBeUndefined()
    await active.remove(target)
    expect(writes).toEqual(["queued"])
  })

  test("Undo merges queued review context with a quote added while cancellation is pending", async () => {
    const response = Promise.withResolvers<Response>()
    connect(OpenCode.make({ baseUrl: "http://localhost", fetch: ((_input) => response.promise) as typeof fetch }))
    const card = {
      type: "file" as const,
      path: "old.ts",
      comment: "Keep it",
      side: "deletions" as const,
      preview: "old line",
    }
    const request = buildPromptRequest({ prompt: "", attachments: [], cards: [card] })
    const original = item()
    original.payload = { text: request.text, metadata: request.metadata }
    currentRuntime()!.updatePending(() => [original])
    const draft = createPromptState()
    const queue = makeQueue({ draft })
    const pending = queue.undo("queued")
    draft.addCard({ type: "quote", text: "another thought" })
    response.resolve(new Response(null, { status: 204 }))
    await pending
    expect(draft.capture()).toEqual({
      prompt: "",
      attachments: [],
      cards: [
        { type: "quote", text: "another thought" },
        { type: "file", path: "old.ts", comment: "Keep it", side: "deletions", preview: "old line" },
      ],
    })
  })

  test("blocks actions while the dock is disabled", async () => {
    let calls = 0
    connect(
      OpenCode.make({
        baseUrl: "http://localhost",
        fetch: (async (_input, _init) => {
          calls++
          return new Response(null, { status: 204 })
        }) as typeof fetch,
      }),
    )
    const queue = makeQueue({ working: () => true, disabled: () => true })
    await queue.steer("queued")
    await queue.remove("queued")
    expect(calls).toBe(0)
    expect(queue.count()).toBe(1)
  })

  test("ignores an old session's action result and prevents duplicate actions", async () => {
    const response = Promise.withResolvers<Response>()
    let calls = 0
    connect(
      OpenCode.make({
        baseUrl: "http://localhost",
        fetch: (async (_input, _init) => {
          calls++
          return response.promise
        }) as typeof fetch,
      }),
    )
    const queue = makeQueue({ working: () => true, disabled: () => false })
    const pending = queue.remove("queued")
    await queue.remove("queued")
    expect(calls).toBe(1)
    setState("session", { id: "other", location: { directory: "/repo" } } as SessionInfo)
    connect(OpenCode.make({ baseUrl: "http://fixture.local" }))
    currentRuntime()!.updatePending(() => [{ ...item(), sessionID: "other" }])
    response.resolve(new Response(null, { status: 204 }))
    await pending
    expect(queue.count()).toBe(1)
    expect(state.sessionPending[0].sessionID).toBe("other")
  })

  function filePrompt(): QueuedPrompt {
    return {
      ...item(),
      payload: {
        text: "Read @docs/a.txt\n\nKeep the original notes.",
        metadata: { displayText: "Read @docs/a.txt" },
        files: [
          {
            source: { type: "uri", uri: "file:///workspace/docs/a.txt" },
            name: "a.txt",
            mime: "text/plain",
            data: "aGVsbG8=",
            mention: { text: "@docs/a.txt", start: 5, end: 16 },
          },
          { source: { type: "inline" }, name: "photo.png", mime: "image/png", data: "aW1hZ2U=" },
        ],
      },
    }
  }

  test("undo reconstructs the full prompt with file mentions and inline attachments", () => {
    const original = filePrompt()
    const restored = queuedPromptUndoDraft(original)!
    expect(restored).toEqual({
      prompt: "Read @docs/a.txt\n\nKeep the original notes.",
      references: [
        {
          type: "file",
          path: "docs/a.txt",
          content: "@docs/a.txt",
          start: 5,
          end: 16,
          url: "data:text/plain;base64,aGVsbG8=",
        },
      ],
      attachments: [
        {
          id: "queued:file:1",
          filename: "photo.png",
          mime: "image/png",
          url: "data:image/png;base64,aW1hZ2U=",
        },
      ],
    })
    const draft = createPromptState(restored)
    expect(buildPromptRequest(createPromptState(draft.capture()).capture())).toEqual({
      text: "Read @docs/a.txt\n\nKeep the original notes.",
      files: [
        { uri: "data:text/plain;base64,aGVsbG8=", name: "a.txt", mention: { text: "@docs/a.txt", start: 5, end: 16 } },
        { uri: "data:image/png;base64,aW1hZ2U=", name: "photo.png" },
      ],
    })
    draft.store[1]("prompt", 1, (part) => (part.type === "file" ? { ...part, content: "changed" } : part))
    expect(original).toEqual(filePrompt())
    expect(restored.references?.[0].content).toBe("@docs/a.txt")
  })

  test("undo restores agent and skill mentions after cancellation and retains them through resubmission", async () => {
    const response = Promise.withResolvers<Response>()
    connect(
      OpenCode.make({
        baseUrl: "http://localhost",
        fetch: (async (_input, _init) => response.promise) as typeof fetch,
      }),
    )
    const original: QueuedPrompt = {
      ...item(),
      payload: {
        text: "Ask @explore use @review\n\nKeep the original notes.",
        metadata: { displayText: "Ask @explore use @review" },
        agents: [{ name: "explore", mention: { text: "@explore", start: 4, end: 12 } }],
        skills: [{ id: "plugin/review", name: "Review", mention: { text: "@review", start: 17, end: 24 } }],
      },
    }
    const snapshot = structuredClone(original)
    currentRuntime()!.updatePending(() => [original])
    let saved: unknown
    const draft = createPromptState({ prompt: "Draft", attachments: [] }, (value) => (saved = value))
    const queue = makeQueue({ draft })
    const pending = queue.undo("queued")
    expect(draft.current()).toBe("Draft")
    expect(queue.count()).toBe(1)
    response.resolve(new Response(null, { status: 204 }))
    await pending
    expect(queue.count()).toBe(0)
    expect(state.error).toBe("")
    const restored = createPromptState(Schema.decodeUnknownSync(PromptDraftSchema)(JSON.parse(JSON.stringify(saved))))
    expect(restored.capture()).toEqual({
      prompt: "Draft\n\nAsk @explore use @review\n\nKeep the original notes.",
      attachments: [],
      references: [
        { type: "agent", name: "explore", content: "@explore", start: 11, end: 19 },
        {
          type: "skill",
          id: Skill.ID.make("plugin/review"),
          name: Skill.Name.make("Review"),
          content: "@review",
          start: 24,
          end: 31,
        },
      ],
    })
    expect(buildPromptRequest(restored.capture())).toEqual({
      text: "Draft\n\nAsk @explore use @review\n\nKeep the original notes.",
      files: [],
      agents: [{ name: "explore", mention: { text: "@explore", start: 11, end: 19 } }],
      skills: [{ id: Skill.ID.make("plugin/review"), mention: { text: "@review", start: 24, end: 31 } }],
    })
    draft.store[1]("prompt", 1, { type: "agent", name: "changed" })
    expect(original).toEqual(snapshot)
  })

  test.each([
    [-1, 10],
    [5.5, 16],
    [5, 16.5],
    [5, 100],
    [5, 5],
    [0, 11],
  ])("undo refuses invalid mention offsets %s..%s", (start, end) => {
    const original = filePrompt()
    original.payload.files![0].mention = { text: "@docs/a.txt", start, end }
    expect(queuedPromptUndoDraft(original)).toBeUndefined()
  })

  test.each(["file", "agent", "skill"] as const)("undo refuses overlapping %s mentions", (type) => {
    const original = filePrompt()
    const mention = { text: "@docs/a.txt", start: 5, end: 16 }
    if (type === "file") original.payload.files!.push({ ...original.payload.files![0] })
    if (type === "agent") original.payload.agents = [{ name: "research", mention }]
    if (type === "skill") original.payload.skills = [{ id: "review", name: "Review", mention }]
    expect(queuedPromptUndoDraft(original)).toBeUndefined()
  })

  test("undo appends to the latest draft, persists it, and focuses after server cancellation", async () => {
    const response = Promise.withResolvers<Response>()
    const requests: string[] = []
    connect(
      OpenCode.make({
        baseUrl: "http://localhost",
        fetch: (async (input, init) => {
          const request = new Request(input, init)
          requests.push(`${request.method} ${new URL(request.url).pathname}`)
          return response.promise
        }) as typeof fetch,
      }),
    )
    const original = filePrompt()
    currentRuntime()!.updatePending(() => [original])
    const saved: unknown[] = []
    const draft = createPromptState(undefined, (value) => saved.push(value))
    const focused: number[] = []
    const queue = makeQueue({ draft, restoreFocus: (cursor) => focused.push(cursor) })
    const pending = queue.undo("queued")
    expect(queue.busy()).toBe(true)
    expect(queue.undoing()).toBe(true)
    expect(draft.current()).toBe("")
    await queue.undo("queued")
    await queue.steer("queued")
    await queue.remove("queued")
    // Other draft writers can still run while the editor is disabled.
    draft.restore({
      prompt: "@old.txt first",
      references: [{ type: "file", path: "old.txt", content: "@old.txt", start: 0, end: 8 }],
      attachments: [{ id: "old", filename: "old.txt", mime: "text/plain", url: "data:text/plain;base64,b2xk" }],
    })
    response.resolve(new Response(null, { status: 204 }))
    await pending
    expect(requests).toEqual(["DELETE /api/session/session/inbox/queued"])
    const expected: PromptDraft = {
      prompt: "@old.txt first\n\nRead @docs/a.txt\n\nKeep the original notes.",
      references: [
        { type: "file", path: "old.txt", content: "@old.txt", start: 0, end: 8 },
        {
          type: "file",
          path: "docs/a.txt",
          content: "@docs/a.txt",
          start: 21,
          end: 32,
          url: "data:text/plain;base64,aGVsbG8=",
        },
      ],
      attachments: [
        { id: "old", filename: "old.txt", mime: "text/plain", url: "data:text/plain;base64,b2xk" },
        { id: "queued:file:1", filename: "photo.png", mime: "image/png", url: "data:image/png;base64,aW1hZ2U=" },
      ],
    }
    expect(draft.capture()).toEqual(expected)
    expect(saved.at(-1)).toEqual(expected)
    expect(focused).toEqual([expected.prompt.length])
    expect(queue.rows()).toEqual([])
    expect(queue.busy()).toBe(false)
    expect(queue.undoing()).toBe(false)
    expect(original).toEqual(filePrompt())
  })

  test("undo keeps attachment-only drafts without introducing blank lines", async () => {
    connect(
      OpenCode.make({
        baseUrl: "http://localhost",
        fetch: (async (_input, _init) => new Response(null, { status: 204 })) as typeof fetch,
      }),
    )
    const draft = createPromptState({
      prompt: "",
      attachments: [{ id: "old", filename: "old.txt", mime: "text/plain", url: "data:text/plain;base64,b2xk" }],
    })
    await makeQueue({ draft }).undo("queued")
    expect(draft.capture()).toEqual({
      prompt: "later",
      attachments: [{ id: "old", filename: "old.txt", mime: "text/plain", url: "data:text/plain;base64,b2xk" }],
    })
  })

  test.each(["failed", "disabled", "context", "agent", "skill", "invalid mention"] as const)(
    "undo preserves the draft and queue when %s",
    async (reason) => {
      let requests = 0
      connect(
        OpenCode.make({
          baseUrl: "http://localhost",
          fetch: (async (_input, _init) => {
            requests++
            return new Response("Unavailable", { status: 503 })
          }) as typeof fetch,
        }),
      )
      const original = item()
      if (reason === "context")
        original.payload.files = [
          {
            source: { type: "uri", uri: "file:///workspace/context.txt" },
            mime: "text/plain",
            data: "Y29udGV4dA==",
          },
        ]
      if (reason === "agent") original.payload.agents = [{ name: "research" }]
      if (reason === "invalid mention")
        original.payload.agents = [{ name: "research", mention: { text: "@research", start: 0, end: 9 } }]
      if (reason === "skill") original.payload.skills = [{ id: "skill", name: "review" }]
      currentRuntime()!.updatePending(() => [original])
      const draft = createPromptState({ prompt: "keep me", attachments: [] })
      const focused: number[] = []
      const queue = makeQueue({
        draft,
        disabled: () => reason === "disabled",
        restoreFocus: (cursor) => focused.push(cursor),
      })
      await queue.undo("queued")
      expect(requests).toBe(reason === "failed" ? 1 : 0)
      expect(draft.capture()).toEqual({ prompt: "keep me", attachments: [] })
      expect(state.sessionPending).toEqual([original])
      expect(focused).toEqual([])
      expect(queue.undoing()).toBe(false)
      if (reason !== "disabled") expect(state.error).not.toBe("")
    },
  )

  test.each([false, true])("undo ignores results from an old activation (same session: %s)", async (sameSession) => {
    const response = Promise.withResolvers<Response>()
    connect(
      OpenCode.make({
        baseUrl: "http://localhost",
        fetch: (async (_input, _init) => response.promise) as typeof fetch,
      }),
    )
    const draft = createPromptState({ prompt: "original draft", attachments: [] })
    const queue = makeQueue({ draft })
    const pending = queue.undo("queued")
    setState("session", { id: sameSession ? "session" : "other" } as SessionInfo)
    connect(OpenCode.make({ baseUrl: "http://localhost" }))
    currentRuntime()!.updatePending(() => [{ ...item(), sessionID: sameSession ? "session" : "other" }])
    draft.set("new activation draft")
    response.resolve(new Response(null, { status: 204 }))
    await pending
    expect(draft.capture()).toEqual({ prompt: "new activation draft", attachments: [] })
    expect(queue.count()).toBe(1)
    expect(queue.undoing()).toBe(false)
  })
  test.each(["cancelled", "delivered"] as const)("Undo settles on an inbox %s event before HTTP", async (outcome) => {
    const response = Promise.withResolvers<Response>()
    connect(
      OpenCode.make({
        baseUrl: "http://fixture.local",
        fetch: (async (_input, _init) => response.promise) as typeof fetch,
      }),
    )
    const draft = createPromptState({ prompt: "keep", attachments: [] })
    const queue = makeQueue({ draft })
    const pending = queue.undo("queued")
    // An absent row is not confirmation of cancellation.
    currentRuntime()!.updatePending(() => [])
    expect(queue.undoing()).toBe(true)
    expect(draft.current()).toBe("keep")
    const event = {
      id: "evt_cancel",
      created: 1,
      type: `session.inbox.${outcome}`,
      data: { sessionID: "session", inboxID: "queued" },
      location: { directory: "/repo" },
      durable: { aggregateID: "session", seq: 1, version: 1 },
    } as OpenCodeEvent
    currentRuntime()!.apply(event)
    await pending
    expect(queue.busy()).toBe(false)
    expect(draft.current()).toBe(outcome === "cancelled" ? "keep\n\nlater" : "keep")
    response.resolve(new Response(null, { status: 204 }))
    await Bun.sleep(0)
    expect(draft.current()).toBe(outcome === "cancelled" ? "keep\n\nlater" : "keep")
  })

  test.each([false, true])(
    "an old completion cannot release the next activation's action (failure: %s)",
    async (failed) => {
      const old = Promise.withResolvers<Response>()
      const next = Promise.withResolvers<Response>()
      const client = (response: typeof old) =>
        OpenCode.make({
          baseUrl: "http://fixture.local",
          fetch: (async (_input, _init) => response.promise) as typeof fetch,
        })
      connect(client(old))
      const queue = makeQueue()
      const first = queue.remove("queued")
      connect(client(next))
      await first
      expect(queue.busy()).toBe(false)
      const second = queue.remove("queued")
      old.resolve(new Response(null, { status: failed ? 503 : 204 }))
      await Bun.sleep(0)
      expect(queue.busy()).toBe(true)
      expect(queue.count()).toBe(1)
      expect(state.error).toBe("")
      next.resolve(new Response(null, { status: 204 }))
      await second
      expect(queue.busy()).toBe(false)
      expect(queue.count()).toBe(0)
    },
  )

  test("disposal settles Undo without restoring a late cancellation", async () => {
    const response = Promise.withResolvers<Response>()
    connect(
      OpenCode.make({
        baseUrl: "http://fixture.local",
        fetch: (async (_input, _init) => response.promise) as typeof fetch,
      }),
    )
    const draft = createPromptState({ prompt: "keep", attachments: [] })
    const queue = makeQueue({ draft })
    const pending = queue.undo("queued")
    disposers.at(-1)!()
    await pending
    response.resolve(new Response(null, { status: 204 }))
    await Bun.sleep(0)
    expect(draft.current()).toBe("keep")
    expect(queue.busy()).toBe(false)
    await queue.remove("queued")
    expect(queue.count()).toBe(1)
  })
  test("disposal while clearing an error prevents the cancellation from being sent", async () => {
    let calls = 0
    const client = OpenCode.make({ baseUrl: "http://fixture.local" })
    client.session.inbox.cancel = async () => {
      calls++
    }
    connect(client)
    setState("error", "previous error")
    const queue = makeQueue()
    const disposeQueue = disposers.at(-1)!
    const stop = createRoot((dispose) => {
      createComputed(() => {
        if (!state.error) disposeQueue()
      })
      return dispose
    })
    try {
      await queue.undo("queued")
      expect(calls).toBe(0)
      expect(queue.busy()).toBe(false)
      expect(queue.count()).toBe(1)
    } finally {
      stop()
    }
  })
})
