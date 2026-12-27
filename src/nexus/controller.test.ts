import { expect, setSystemTime, test } from "bun:test"
import { createChatController, RequestError, type request } from "./controller"
import type { Connection, Snapshot } from "./chat"
import { timeline } from "./timeline"

const connection: Connection = {
  scope: "scope",
  workspace: "workspace",
  agent: "OpenCode",
  user: "Human",
  runner: "runner",
  model: "model",
}
const empty = (): Snapshot => ({ turns: [], pending: [], busy: false, decisions: [], problem: null })
class Events extends EventTarget {
  onerror?: () => void
  closed = false
  close() {
    this.closed = true
  }
}
function fixture(
  handle: (path: string, body?: any, signal?: AbortSignal) => Promise<unknown>,
  saved = new Map<string, string>(),
  defaultRunner = () => "runner",
) {
  const sources: Events[] = []
  const api = (async (path, _scope, body, signal) =>
    path === "/connection"
      ? connection
      : path === "/choices"
        ? {
            models: [],
            defaultRunner: defaultRunner(),
            runners: [
              { id: "runner", name: "Laptop", own: true, presence: "online" },
              { id: "remote", name: "Remote", own: false, presence: "online" },
            ],
            approvals: ["ask", "rules"],
            modes: { code_mode: true, subagent: false, available: true, code_mode_available: true },
          }
        : handle(path, body, signal)) as typeof request
  const controller = createChatController(
    api,
    () => {
      const e = new Events()
      sources.push(e)
      queueMicrotask(() => e.dispatchEvent(new Event("ready")))
      return e as unknown as EventSource
    },
    {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => {
        saved.set(key, value)
      },
    },
  )
  return { controller, sources }
}
test("a draft with an unavailable runner leaves the selector empty", async () => {
  for (const draft of [{}, { runner: "retired", runnerEdited: true }]) {
    const storage = new Map([["7777.nexus.scope.draft.", JSON.stringify(draft)]])
    const chat = fixture(async () => empty(), storage, () => "retired").controller
    await chat.connect()
    expect(chat.s.choices?.runners).toHaveLength(2)
    expect(chat.s.runner).toBeNull()
    chat.close()
  }
})

test("editing a prepared Bypass draft uses Ask for the new submission", async () => {
  const saved = new Map([
    [
      "7777.nexus.scope.draft.chat",
      JSON.stringify({
        text: "Original draft",
        approval: "bypass",
        attempt: {
          text: "Original draft",
          model: null,
          approval: "bypass",
          runner: "runner",
          createKey: "original-chat",
          inputKey: "original-input",
          ticket: "original-ticket",
        },
      }),
    ],
  ])
  const submissions: unknown[] = []
  const { controller: chat } = fixture(async (path, body) => {
    if (path.endsWith("/prepare")) return { ticket: "new-ticket" }
    if (path.endsWith("/inputs")) {
      submissions.push(body)
      throw new RequestError(400, "Approval mode can only tighten the Agent's declared approval mode")
    }
    return empty()
  }, saved)
  try {
    await chat.connect(undefined, "chat")
    await chat.refresh()
    expect(chat.s.prepared).toBe(true)
    await chat.send()
    expect(submissions[0]).toMatchObject({ approval: "bypass", ticket: "original-ticket" })
    expect(chat.s.error).toContain("Approval mode can only tighten")

    chat.edit("Updated draft")
    expect(chat.s.approval).toBe("ask")
    await chat.send()
    expect(submissions[1]).toMatchObject({ approval: "ask", ticket: "new-ticket" })
  } finally {
    chat.close()
  }
})

test("a live invalidation during a decision read refreshes the selected conversation again", async () => {
  const staleRead = Promise.withResolvers<Snapshot>()
  let hold = false
  let reads = 0
  const { controller: chat, sources } = fixture(async (path) => {
    if (path !== "/chats/chat" || !hold) return empty()
    reads++
    return reads === 1 ? staleRead.promise : empty()
  })
  const decision = {
    run: "run",
    key: "ask",
    kind: "ask",
    tool: null,
    prompt: "Outstanding question",
    options: null,
    multi: null,
    fields: null,
    tool_input: null,
  } satisfies Snapshot["decisions"][number]
  try {
    await chat.connect()
    chat.select("chat")
    await chat.refresh()
    hold = true
    const refresh = chat.refresh()
    sources[0].dispatchEvent(new Event("refresh"))
    // Hold the HTTP response until the stream's batched invalidation has arrived.
    await Bun.sleep(70)
    expect(reads).toBe(1)
    staleRead.resolve({ ...empty(), decisions: [decision] })
    await refresh
    expect(reads).toBe(2)
    expect(chat.s.snapshot.decisions).toEqual([])
  } finally {
    chat.close()
  }
})

test.each(["chat", "transcript"] as const)("a newer turn wins over an outstanding %s snapshot", async (view) => {
  const turn = {
    id: "turn",
    variant: "variant",
    status: "running",
    position: 1,
    created: 0,
    input: null,
    run: null,
    prompt: null,
    text: "",
  }
  const initial = () => ({ ...empty(), busy: true, turns: [{ ...turn }] })
  const stale = Promise.withResolvers<Snapshot>()
  const fresh = Promise.withResolvers<Snapshot>()
  const reads = [stale, fresh]
  let hold = false
  const { controller: chat, sources } = fixture(async () => (hold ? reads.shift()!.promise : initial()))
  try {
    await chat.connect()
    if (view === "chat") chat.select("current")
    else chat.observeTranscript(connection, "child", "current")
    await chat.refresh()
    hold = true
    const refreshing = chat.refresh()
    const completed = { ...turn, status: "completed", text: "Final answer" }
    sources[0].dispatchEvent(
      new MessageEvent("frame", {
        data: JSON.stringify({
          type: "turn",
          turn_public_id: turn.id,
          variant_public_id: turn.variant,
          turn: completed,
        }),
      }),
    )
    stale.resolve(initial())
    await Bun.sleep(0)
    expect(reads).toHaveLength(0)
    expect(chat.s.snapshot.turns[0].status).toBe("completed")
    expect(chat.s.snapshot.turns[0].text).toBe("Final answer")
    fresh.resolve({ ...empty(), turns: [completed] })
    await refreshing
    expect(chat.s.snapshot.busy).toBe(false)
  } finally {
    chat.close()
  }
})

test.each(["snapshot", "failure"])(
  "a late %s keeps the transcript status until its queued refresh",
  async (outcome) => {
    const stale = Promise.withResolvers<Snapshot>()
    const fresh = Promise.withResolvers<Snapshot>()
    const reads = [stale, fresh]
    let hold = false
    const { controller: chat, sources } = fixture(async () =>
      hold ? reads.shift()!.promise : { ...empty(), busy: true },
    )
    try {
      chat.observeTranscript(connection, "other")
      await chat.refresh()
      hold = true
      const refreshing = chat.refresh()
      sources[0].dispatchEvent(new MessageEvent("refresh", { data: JSON.stringify("turn_status") }))
      void chat.refresh()
      if (outcome === "snapshot") stale.resolve(empty())
      else stale.reject(new Error("Old status request failed"))
      await Bun.sleep(0)
      expect(chat.s.error).toBe("")
      expect(chat.s.snapshot.busy).toBe(true)
      expect(reads).toHaveLength(0)
      fresh.resolve(empty())
      await refreshing
      expect(chat.s.snapshot.busy).toBe(false)
    } finally {
      chat.close()
    }
  },
)

test("deleting the newest turn retires an in-flight snapshot and page and reads the new head once", async () => {
  const staleHead = Promise.withResolvers<Snapshot>()
  const stalePage = Promise.withResolvers<unknown>()
  const signals: AbortSignal[] = []
  let phase: "initial" | "reading" | "deleted" = "initial"
  let replacementReads = 0
  const oldHead = {
    ...empty(),
    hasOlder: true,
    turns: [
      {
        id: "gone",
        position: 2,
        created: 0,
        prompt: "Old",
        text: "",
        input: null,
        variant: null,
        run: null,
        status: "completed",
      },
    ],
  }
  const { controller: chat, sources } = fixture(async (path, _body, signal) => {
    if (phase === "initial") return oldHead
    if (phase === "reading") {
      signals.push(signal!)
      return path.includes("/history?") ? stalePage.promise : staleHead.promise
    }
    replacementReads++
    return { ...empty(), hasOlder: false }
  })
  try {
    await chat.connect()
    chat.select("current")
    await chat.refresh()
    phase = "reading"
    const head = chat.refresh()
    const page = chat.earlier()
    phase = "deleted"
    sources[0].dispatchEvent(new Event("refresh"))
    sources[0].dispatchEvent(new MessageEvent("refresh", { data: JSON.stringify("turn_deleted") }))
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true])
    await chat.refresh()
    staleHead.resolve(oldHead)
    stalePage.resolve({ items: [], before_position: null })
    await Promise.all([head, page])
    await Bun.sleep(70)
    expect(replacementReads).toBe(1)
    expect(chat.s.snapshot.turns).toEqual([])
    expect(chat.s.snapshot.expanded).toBeUndefined()
    expect(chat.s.hasOlder).toBe(false)
    expect(chat.s.loadingHistory).toBe(false)
  } finally {
    chat.close()
  }
})

test("earlier history expands the dialog window, survives refresh, and is fenced on conversation switch", async () => {
  const page = Promise.withResolvers<unknown>()
  let pendingRead: AbortSignal | undefined
  const later = Array.from({ length: 9 }, (_, index) => ({
    id: String(index + 46),
    input: "input" + index,
    variant: null,
    run: null,
    position: index + 46,
    created: 0,
    prompt: "Prompt " + index,
    text: "Answer",
    status: "completed",
  }))
  const { controller: c } = fixture(async (path, _body, signal) => {
    if (path.includes("/history?before=46"))
      return {
        items: Array.from({ length: 36 }, (_, index) => ({
          public_id: "older-" + index,
          position: index + 10,
          kind: "direct_reply",
          role: "assistant",
          status: "completed",
          created_at: "2026-01-01T00:00:00Z",
          active_variant: { public_id: "variant", prompt_text: "Earlier prompt", content: "Earlier answer" },
        })),
        before_position: 10,
      }
    if (path.includes("/history?before=10")) {
      pendingRead = signal
      return page.promise
    }
    return { ...empty(), turns: path === "/chats/current" ? later : [] }
  })
  try {
    await c.connect()
    c.select("current")
    await c.refresh()
    await c.earlier()
    expect(c.s.snapshot.expanded).toBe(true)
    expect(timeline("current", c.s.snapshot, {}).messages.filter((row) => row.type === "user")).toHaveLength(45)
    await c.refresh()
    expect(c.s.snapshot.turns[0].id).toBe("older-0")
    const pending = c.earlier()
    expect(c.s.loadingHistory).toBe(true)
    expect(pendingRead?.aborted).toBe(false)
    c.select("other")
    expect(pendingRead?.aborted).toBe(true)
    page.resolve({ items: [], before_position: null })
    await pending
    await c.refresh()
    expect(c.s.snapshot.expanded).toBeUndefined()
    expect(c.s.snapshot.turns).toEqual([])
    expect(c.s.loadingHistory).toBe(false)
  } finally {
    c.close()
  }
})
test("retry after a lost creation receipt and a lost input receipt reuses the original keys across reload", async () => {
  let defaultRunner = "remote"
  const creates: string[] = [],
    inputs: string[] = []
  let prepares = 0
  const storage = new Map<string, string>()
  const handler = async (path: string, body?: any) => {
    if (path === "/chats") {
      expect(body.runner).toBe("remote")
      creates.push(body.key)
      if (creates.length === 1) throw new Error("lost create receipt")
      return { id: "chat" }
    }
    if (path.endsWith("/prepare")) return { ticket: "prepared-" + ++prepares }
    if (path.endsWith("/inputs")) {
      expect(body.ticket).toBe("prepared-1")
      inputs.push(body.key)
      if (inputs.length === 1) throw new Error("lost input receipt")
      return { id: "input" }
    }
    return empty()
  }
  const first = fixture(handler, storage, () => defaultRunner).controller
  await first.connect()
  first.edit("hello")
  await first.send()
  expect(first.s.error).toBe("lost create receipt")
  defaultRunner = "runner"
  await first.connect()
  expect(first.s.runner).toBe("remote")
  await first.send()
  expect(first.s.error).toBe("lost input receipt")
  expect(first.s.draft).toBe("hello")
  first.close()
  const next = fixture(handler, storage).controller
  await next.connect()
  await next.send()
  expect(next.s.draft).toBe("")
  expect(creates).toHaveLength(2)
  expect(inputs).toHaveLength(2)
  expect(prepares).toBe(1)
  expect(creates[0]).toBe(creates[1])
  expect(inputs[0]).toBe(inputs[1])
  expect(inputs[0]).not.toBe(creates[0])
  next.close()
})
test.each(["expired", "legacy"])("%s creation receipts retain the draft until an explicit new attempt", async (kind) => {
  const storage = new Map<string, string>()
  const writes: string[] = []
  const keys: string[] = []
  const handler = async (path: string, body?: { key: string }) => {
    if (body) writes.push(path)
    if (path === "/chats" && body) {
      keys.push(body.key)
      throw new Error("lost create receipt")
    }
    return empty()
  }
  const start = Date.UTC(2026, 0, 1)
  const day = 24 * 60 * 60 * 1000
  const first = fixture(handler, storage).controller
  const restored = fixture(handler, storage).controller
  try {
    setSystemTime(start)
    await first.connect()
    first.edit("Keep this draft")
    await first.send()
    if (kind === "legacy") {
      const key = "7777.nexus.scope.draft."
      const saved = JSON.parse(storage.get(key)!)
      delete saved.attempt.createStartedAt
      storage.set(key, JSON.stringify(saved))
    } else {
      setSystemTime(start + day - 1)
      await first.send()
      expect(keys).toEqual([keys[0], keys[0]])
      setSystemTime(start + day)
    }
    await restored.connect()
    writes.length = 0
    await restored.send()
    expect(writes).toEqual([])
    expect(restored.s.error).toContain("recent conversations")
    expect(restored.s.draft).toBe("Keep this draft")
    restored.edit("Start a fresh conversation")
    await restored.send()
    expect(writes).toEqual(["/chats"])
    expect(keys.at(-1)).not.toBe(keys[0])
  } finally {
    first.close()
    restored.close()
    setSystemTime()
  }
})
test("a card-only retry reuses its ticket after reload and preserves newer draft edits on acceptance", async () => {
  const storage = new Map<string, string>()
  const posted: { text: string; key: string; ticket: string }[] = []
  const accepted = Promise.withResolvers<void>()
  const retrying = Promise.withResolvers<void>()
  let prepares = 0
  const handler = async (path: string, body?: any) => {
    if (path.endsWith("/prepare")) return { ticket: "prepared-" + ++prepares }
    if (path.endsWith("/inputs")) {
      posted.push(body)
      if (posted.length === 1) throw new Error("receipt lost")
      retrying.resolve()
      await accepted.promise
    }
    return empty()
  }
  const first = fixture(handler, storage).controller
  try {
    await first.connect(undefined, "chat")
    await first.refresh()
    first.addCard({ type: "quote", text: "One\nTwo" })
    first.select("other")
    expect(first.hasDraft()).toBe(false)
    first.select("chat")
    await first.refresh()
    await first.send()
    expect(first.s.error).toBe("receipt lost")
    expect(first.history.entries("normal")).toEqual([])
  } finally {
    first.close()
  }
  const retry = fixture(handler, storage).controller
  try {
    await retry.connect()
    await retry.refresh()
    expect(retry.s.prepared).toBe(true)
    expect(retry.s.draft).toBe("")
    expect(retry.hasDraft()).toBe(true)
    const sending = retry.send()
    await retrying.promise
    retry.edit("Newer draft")
    retry.addCard({ type: "quote", text: "Next" })
    accepted.resolve()
    await sending
    expect(posted).toHaveLength(2)
    expect(posted[1]).toEqual(posted[0])
    expect(posted[1]).toMatchObject({ text: "> One\n> Two", ticket: "prepared-1" })
    expect(prepares).toBe(1)
    expect(retry.s.cards).toHaveLength(1)
    expect(retry.s.cards[0]).toMatchObject({ type: "quote", text: "Next" })
    expect(retry.s.draft).toBe("Newer draft")
    expect(retry.history.entries("normal")).toHaveLength(1)
    expect(retry.history.entries("normal")[0].metadata).toEqual([{ type: "quote", text: "One\nTwo" }])
    retry.edit("")
    retry.removeCard(retry.s.cards[0].key)
    expect(retry.hasDraft()).toBe(false)
  } finally {
    retry.close()
  }
})

test("Undo restores matching mention and card metadata, falling back to the delivered text after an edit", async () => {
  const id = "018f1234-5678-7000-8000-000000000001"
  const { controller: chat } = fixture(async () => empty())
  try {
    await chat.connect()
    chat.history.add(
      [{ type: "session", id, content: "@Notes", start: 0, end: 6 }],
      "normal",
      [{ type: "quote", text: "Original", comment: "Check this" }],
    )
    chat.restorePrompt("@session:" + id + "\n\n> Original\nCheck this")
    expect(chat.draft[0].prompt).toEqual([{ type: "session", id, content: "@Notes", start: 0, end: 6 }])
    expect(chat.history.capture?.()).toEqual([{ type: "quote", text: "Original", comment: "Check this" }])
    chat.restorePrompt("@session:" + id + "\n\n> Changed")
    expect(chat.s.draft).toBe("@session:" + id + "\n\n> Changed")
    expect(chat.draft[0].prompt[0]).toMatchObject({ type: "session", id })
    expect(chat.s.cards).toEqual([])
  } finally {
    chat.close()
  }
})

test("a prepared mention retries by UUID and acceptance keeps a newer same-title draft", async () => {
  const first = "018f1234-5678-7000-8000-000000000001"
  const second = "018f1234-5678-7000-8000-000000000002"
  const mention = (id: string) => ({ type: "session" as const, id, content: "@Notes", start: 0, end: 6 })
  const storage = new Map([
    [
      "7777.nexus.scope.draft.chat",
      JSON.stringify({
        text: "@Notes",
        references: [mention(first)],
        attempt: {
          text: "@session:" + first,
          createKey: "create",
          inputKey: "original",
          ticket: "prepared",
          runner: "runner",
          model: null,
        },
      }),
    ],
  ])
  const accepted = Promise.withResolvers<void>()
  const writes: unknown[] = []
  const { controller: chat } = fixture(async (path, body) => {
    if (body) writes.push(body)
    if (path.endsWith("/inputs")) await accepted.promise
    return empty()
  }, storage)
  try {
    await chat.connect(undefined, "chat")
    await chat.refresh()
    chat.draft[1]("cursor", 0)
    chat.onDraftChange()
    expect(chat.s.prepared).toBe(true)
    const sending = chat.send()
    chat.draft[1]("prompt", [mention(second)])
    chat.onDraftChange()
    accepted.resolve()
    await sending
    expect(writes).toEqual([
      expect.objectContaining({ text: "@session:" + first, key: "original", ticket: "prepared" }),
    ])
    expect(chat.history.entries("normal")[0].prompt).toEqual([mention(first)])
    expect(chat.draft[0].prompt).toEqual([mention(second)])
    chat.select("other")
    chat.select("chat")
    expect(chat.draft[0].prompt).toEqual([mention(second)])
  } finally {
    chat.close()
  }
})

test("a new chat keeps the draft typed during creation and sends the clicked text once", async () => {
  const create = Promise.withResolvers<{ id: string }>()
  const storage = new Map<string, string>()
  const posts: string[] = []
  const handler = async (path: string, body?: { text?: string }) => {
    if (path === "/chats") return create.promise
    if (path.endsWith("/prepare")) return { ticket: "ticket" }
    if (path.endsWith("/inputs")) posts.push(body!.text!)
    return empty()
  }
  const chat = fixture(handler, storage).controller
  try {
    await chat.connect()
    chat.edit("first")
    const sending = chat.send()
    chat.edit("second")
    await chat.send()
    create.resolve({ id: "created" })
    await sending
    expect(posts).toEqual(["first"])
    expect(chat.s.draft).toBe("second")
    await chat.connect()
    expect(chat.s.id).toBe("created")
    expect(chat.s.draft).toBe("second")
    chat.select("")
    expect(chat.s.draft).toBe("")
  } finally {
    chat.close()
  }
})

test("switch fences late history and frames; reconnect hydrates current pending inputs; Stop targets the current chat", async () => {
  let resume!: (value: unknown) => void
  let snapshot = empty()
  const routes: string[] = []
  const { controller: c, sources } = fixture(async (path) => {
    routes.push(path)
    if (path === "/chats/old")
      return new Promise((resolve) => {
        resume = resolve
      })
    return snapshot
  })
  await c.connect()
  c.select("old")
  c.select("new")
  await Bun.sleep(0)
  resume({ ...empty(), problem: "stale" })
  sources[0].dispatchEvent(
    new MessageEvent("frame", {
      data: JSON.stringify({ type: "text_delta", turn_public_id: "old", variant_public_id: "old", text: "stale" }),
    }),
  )
  expect(sources[0].closed).toBe(true)
  snapshot = { ...empty(), busy: true, pending: [{ id: "pending", text: "waiting", created: 1 }] }
  sources[1].dispatchEvent(new Event("ready"))
  await Bun.sleep(0)
  expect(c.s.snapshot.problem).toBe(null)
  expect(c.s.snapshot.pending[0].text).toBe("waiting")
  expect(c.s.live).toEqual({})
  await c.stop()
  expect(routes).toContain("/chats/new/stop")
  c.close()
})
test("a successful refresh clears a stale read failure without hiding a newer command failure", async () => {
  const failures: { read?: Error; rename?: Error } = {
    read: new Error("Could not complete the Nexus request. Check the OpenCode Nexus connection."),
  }
  const { controller: c } = fixture(async (path) => {
    if (path.endsWith("/rename")) {
      if (failures.rename) throw failures.rename
      return {}
    }
    if (failures.read) throw failures.read
    return empty()
  })
  try {
    await c.connect()
    c.select("current")
    await c.refresh()
    expect(c.s.error).toContain("Could not complete the Nexus request")
    delete failures.read
    await c.refresh()
    expect(c.s.error).toBe("")
    failures.rename = new Error("Rename failed")
    await c.command("rename", { title: "Blocked" })
    expect(c.s.error).toBe("Rename failed")
  } finally {
    c.close()
  }
})
test("failed workspace access leaves the composer disconnected", async () => {
  const c = createChatController(async () => {
    throw new Error("Nexus: forbidden")
  })
  await c.connect()
  expect(c.s.connection).toBeUndefined()
  expect(c.s.error).toBe("Nexus: forbidden")
  await c.send()
  expect(c.s.id).toBe("")
})

test("switching and reloading restores independent drafts, choices and the original uncertain steer", async () => {
  const storage = new Map<string, string>()
  const submits: any[] = [],
    promotes: any[] = []
  const snap = {
    ...empty(),
    busy: true,
    detail: { active: "turn" },
    turns: [{ id: "turn", run: "run" }],
    pending: [{ id: "wait", text: "first", state: "steering", delivery: "steer", version: 2, position: 1 }],
  }
  const handle = async (path: string, body?: any) => {
    if (path.endsWith("/prepare")) return { ticket: "sealed" }
    if (path.endsWith("/inputs")) {
      submits.push(body)
      if (submits.length === 1) throw new Error("receipt lost")
      return { id: "accepted" }
    }
    if (path.endsWith("/promote")) {
      promotes.push(body)
      return {}
    }
    return snap
  }
  const c = fixture(handle, storage).controller
  await c.connect()
  c.edit("new chat draft")
  c.select("a")
  await c.refresh()
  c.edit("urgent")
  c.configure({ model: "other", approval: "rules" })
  await c.send(true)
  expect(submits[0]).toMatchObject({
    text: "urgent",
    model: "other",
    approval: "rules",
    delivery: "steer_now",
    target: "run",
  })
  c.select("b")
  c.edit("second")
  c.select("")
  expect(c.s.draft).toBe("new chat draft")
  c.select("a")
  c.close()
  const reload = fixture(handle, storage).controller
  await reload.connect()
  await reload.refresh()
  expect(reload.s.draft).toBe("urgent")
  reload.configure({ model: "changed", approval: "bypass" })
  expect(reload.s.model).toBe("other")
  await reload.send()
  expect(submits[1]).toEqual(submits[0])
  await reload.send(true)
  expect(promotes).toEqual([{ id: "wait", version: 2 }])
  expect(submits).toHaveLength(2)
  reload.select("b")
  expect(reload.s.draft).toBe("second")
  reload.close()
})

for (const changed of [false, true]) {
  test(
    "a lost first mode write is checked on reload" +
      (changed ? " and preserves another client’s edit" : " before the first input"),
    async () => {
      const storage = new Map<string, string>()
      let writes = 0,
        reads = 0,
        inputs = 0
      const handle = async (p: string, body?: any) => {
        if (p === "/chats") return { id: "created" }
        if (p.endsWith("/modes")) {
          if (body) {
            expect(body).toEqual({ code_mode: false, subagent: false })
            writes++
            throw new Error("lost response")
          }
          reads++
          return { available: true, code_mode_available: true, code_mode: changed, subagent: false }
        }
        if (p.endsWith("/prepare")) return { ticket: "sealed" }
        if (p.endsWith("/inputs")) inputs++
        return empty()
      }
      const first = fixture(handle, storage).controller
      await first.connect()
      await first.changeMode("code_mode", false)
      first.edit("first message")
      await first.send()
      expect(first.s.error).toBe("lost response")
      first.close()
      const second = fixture(handle, storage).controller
      await second.connect()
      await second.send()
      expect([writes, reads, inputs]).toEqual([1, 1, changed ? 0 : 1])
      if (changed) expect(second.s.error).toContain("check Run settings")
      second.close()
    },
  )
}

test("conversation write access gates sends and Stop while archived and owned views retain their own controls", async () => {
  const access = { writable: false, archived: false, owned: false }
  const writes: string[] = []

  const { controller: c } = fixture(async (path, body) => {
    if (body !== undefined) writes.push(path)

    return {
      ...empty(),
      detail: { title: "Shared", runner: "runner", version: 0, active: null, ...access },
    }
  })

  try {
    await c.connect()
    c.select("shared")
    await c.refresh()
    c.edit("Retained draft")
    expect(c.writable()).toBe(false)
    expect(c.manageable()).toBe(false)
    expect(c.stoppable()).toBe(false)
    await c.send()
    await c.stop()
    expect(writes).toEqual([])
    expect(c.s.draft).toBe("Retained draft")

    access.writable = true
    access.archived = true
    await c.refresh()
    expect(c.writable()).toBe(false)
    expect(c.manageable()).toBe(true)
    expect(c.stoppable()).toBe(true)

    access.archived = false
    access.owned = true
    await c.refresh()
    expect(c.writable()).toBe(false)
    expect(c.manageable()).toBe(false)
    expect(c.stoppable()).toBe(true)

    access.owned = false
    await c.refresh()
    expect(c.writable()).toBe(true)
  } finally {
    c.close()
  }
})

test.each([401, 403, 404])(
  "an authoritative %i closes the feed and prevents an uncertain send from bypassing lost access",
  async (status) => {
    const state: { refusal?: RequestError } = {}
    const writes: string[] = []

    const { controller: c, sources } = fixture(async (path, body) => {
      if (body !== undefined) {
        writes.push(path)
        throw new Error("Preparation unavailable")
      }

      if (state.refusal) throw state.refusal

      return { ...empty(), detail: { writable: true } }
    })

    try {
      await c.connect()
      c.select("shared")
      await c.refresh()
      c.edit("Retained uncertain send")
      await c.send()
      expect(c.s.prepared).toBe(true)
      expect(writes).toEqual(["/chats/shared/prepare"])
      state.refusal = new RequestError(status, "Access ended")
      sources[0].onerror?.()
      await c.refresh()
      expect(c.writable()).toBe(false)
      expect(c.manageable()).toBe(false)
      expect(c.stoppable()).toBe(false)
      expect(sources[0].closed).toBe(true)
      await c.send()
      await c.command("rename", { title: "Blocked" })
      await c.stop()
      expect(writes).toEqual(["/chats/shared/prepare"])
      expect(c.s.draft).toBe("Retained uncertain send")
      state.refusal = undefined
      await c.refresh()
      expect(c.writable()).toBe(true)
    } finally {
      c.close()
    }
  },
)

test("an older snapshot cannot erase a failed summary received without its start frame", async () => {
  const stale = Promise.withResolvers<Snapshot>()
  const fresh = Promise.withResolvers<Snapshot>()
  const reads = [stale, fresh]
  let hold = false
  const { controller: chat, sources } = fixture(async () => (hold ? reads.shift()!.promise : empty()))
  try {
    await chat.connect(undefined, "chat")
    await chat.refresh()
    const turn = {
      id: "summary",
      variant: null,
      kind: "summary" as const,
      status: "failed",
      position: 1,
      created: 1,
      input: null,
      run: null,
      prompt: null,
      text: "",
    }
    hold = true
    const refreshing = chat.refresh()
    sources[0].dispatchEvent(
      new MessageEvent("frame", {
        data: JSON.stringify({ type: "turn", turn_public_id: "summary", variant_public_id: null, turn }),
      }),
    )
    stale.resolve(empty())
    await Bun.sleep(0)
    expect(chat.s.snapshot.turns).toMatchObject([{ id: "summary", status: "failed" }])
    expect(timeline("chat", chat.s.snapshot, {}).messages.map((row) => row.id)).toEqual(["summary"])
    fresh.resolve({ ...empty(), turns: [turn], problem: "No model" })
    await refreshing
    expect(chat.s.snapshot.problem).toBe("No model")
  } finally {
    chat.close()
  }
})

test("editing a single quote retires the prepared ticket and preserves newer edits through delivery", async () => {
  const stored = new Map<string, string>()
  const posted: { text: string; ticket: string }[] = []
  const sending = Promise.withResolvers<void>()
  const accepted = Promise.withResolvers<void>()
  const { controller: chat } = fixture(async (path, body) => {
    if (path.endsWith("/prepare")) return { ticket: "ticket-" + posted.length }
    if (path.endsWith("/inputs")) {
      posted.push(body)
      if (posted.length === 1) throw new Error("Lost receipt")
      sending.resolve()
      await accepted.promise
    }
    return empty()
  }, stored)
  try {
    await chat.connect(undefined, "chat")
    await chat.refresh()
    chat.addCard({ type: "quote", text: "Same", comment: "Keep" })
    chat.addCard({ type: "quote", text: "Same" })
    await chat.send()
    const [first, second] = chat.s.cards
    chat.updateCardComment(first.key, " Keep ")
    chat.updateCardComment(second.key, "   ")
    expect(chat.s.prepared).toBe(true)
    chat.updateCardComment(second.key, "  New\nnote  ")
    expect(chat.s.prepared).toBe(false)
    expect(JSON.parse(stored.get("7777.nexus.scope.draft.chat")!).cards).toEqual([
      { type: "quote", text: "Same", comment: "Keep" },
      { type: "quote", text: "Same", comment: "New\nnote" },
    ])
    const delivery = chat.send()
    await sending.promise
    chat.updateCardComment(second.key, "")
    accepted.resolve()
    await delivery
    expect(posted[1]).toMatchObject({ text: "> Same\nKeep\n\n> Same\nNew\nnote", ticket: "ticket-1" })
    expect(chat.s.cards).toHaveLength(1)
    expect(chat.s.cards[0].key).toBe(second.key)
    expect(chat.s.cards[0].comment).toBeUndefined()
    expect(chat.history.entries("normal")[0].metadata).toEqual([
      { type: "quote", text: "Same", comment: "Keep" },
      { type: "quote", text: "Same", comment: "New\nnote" },
    ])
  } finally {
    chat.close()
  }
})
