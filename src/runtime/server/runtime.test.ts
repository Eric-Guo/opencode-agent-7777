import { afterEach, expect, jest, test } from "bun:test"
import {
  OpenCode,
  type OpenCodeEvent,
  type SessionInboxInfo,
  type SessionInfo,
  type SessionMessageInfo,
  type SessionMessageUser,
} from "@opencode/client/promise"
import { unwrap } from "solid-js/store"
import { createCompactTimelineModel } from "@/session/timeline/model-compact"
import { OperationTimeoutError } from "./operation"
import { createSessionRuntime, type SessionView } from "./runtime"
import { browserSuite } from "./runtime.test-fixture"

browserSuite(import.meta.path, () => {
  const disposers: (() => void)[] = []
  afterEach(() => {
    jest.useRealTimers()
    disposers.splice(0).forEach((dispose) => dispose())
  })
  const session = (): SessionInfo => ({
    id: "session",
    agent: "build",
    projectID: "project",
    location: { directory: "/repo" },
    title: "Session",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
  })
  const user = (index: number): SessionMessageUser => ({
    id: `msg_${index.toString().padStart(3, "0")}`,
    type: "user",
    text: `prompt ${index}`,
    time: { created: index },
  })
  const inbox = (id = "pending", delivery: "queue" | "steer" = "queue"): SessionInboxInfo => ({
    id,
    sessionID: "session",
    type: "user",
    delivery,
    payload: { text: "pending prompt" },
    time: { created: 100 },
  })
  function fixture(initial = session()) {
    const requests: URL[] = []
    const failures: unknown[] = []
    let messages: SessionMessageInfo[] = []
    let pending: SessionInboxInfo[] = []
    let read: ((url: URL, signal: AbortSignal) => Promise<unknown> | unknown) | undefined
    let sequence = 0
    let publications = 0
    const views: SessionView[] = []
    const client = OpenCode.make({
      baseUrl: "http://fixture.local",
      fetch: (async (input, init) => {
        const request = new Request(input, init)
        const url = new URL(request.url)
        requests.push(url)
        const override = await read?.(url, request.signal)
        if (override instanceof Response) return override
        if (override) return Response.json(override)
        if (url.pathname.endsWith("/inbox")) return Response.json({ data: pending })
        if (url.pathname.endsWith("/message")) return Response.json({ data: messages.toReversed(), cursor: {} })
        if (url.pathname === "/api/session/session") return Response.json({ data: initial })
        if (url.pathname.includes("/message/")) {
          const id = url.pathname.split("/").at(-1)
          const row = messages.find((row) => row.id === id)
          if (row) return Response.json({ data: row })
        }
        throw new Error(`Unexpected fixture request: ${url.pathname}`)
      }) as typeof fetch,
    })
    const runtime = createSessionRuntime({
      client,
      session: initial,
      changed: (view) => {
        publications++
        views.push(structuredClone(unwrap(view)))
      },
      error: (error) => failures.push(error),
    })
    disposers.push(runtime.dispose)
    const emit = (type: string, data: object, extra: object = {}) =>
      runtime.apply({
        id: `evt_${++sequence}`,
        created: 100 + sequence,
        type,
        data: { sessionID: "session", ...data },
        location: { directory: "/repo" },
        durable: { aggregateID: "session", seq: sequence, version: 1 },
        ...extra,
      } as OpenCodeEvent)
    return {
      runtime,
      emit,
      initial,
      requests,
      failures,
      publications: () => publications,
      views,
      snapshot: (rows: SessionMessageInfo[], items: SessionInboxInfo[] = []) => {
        messages = rows
        pending = items
      },
      read: (handler: typeof read) => {
        read = handler
      },
      rows: () => structuredClone(unwrap(runtime.view().sessionMessages)),
      pending: () => structuredClone(unwrap(runtime.view().sessionPending)),
    }
  }

  const longHistory = Array.from({ length: 60 }, (_, index) => user(60 - index))

  test.each(["deadline", "retirement"] as const)("compaction bounds response decoding on %s", async (ending) => {
    jest.useFakeTimers()
    const f = fixture()
    const entered = Promise.withResolvers<AbortSignal>()
    const decoded = Promise.withResolvers<string>()
    f.read((url, signal) => {
      if (!url.pathname.endsWith("/compact")) return
      const response = Response.json({})
      response.text = () => {
        entered.resolve(signal)
        return decoded.promise
      }
      return response
    })
    const pending = f.runtime.data.session.compact({ sessionID: "session" })
    const result = pending.catch((reason) => reason)
    const [item] = f.pending()
    expect(item).toMatchObject({ type: "compaction" })
    const transport = await entered.promise
    if (ending === "deadline") {
      jest.advanceTimersByTime(60_000)
      expect(await result).toBeInstanceOf(OperationTimeoutError)
    } else {
      f.runtime.dispose()
      expect(await result).toBe(f.runtime.signal.reason)
    }
    expect(transport.aborted).toBe(true)
    decoded.resolve(JSON.stringify({ data: item }))
    await Promise.resolve()
    expect(f.pending()).toEqual([])
    expect(f.requests.map((url) => url.pathname)).toEqual(["/api/session/session/compact"])
  })

  test("a late compaction receipt does not resurrect a coalesced inbox item consumed by SSE", async () => {
    const f = fixture()
    const receipt = Promise.withResolvers<unknown>()
    f.read((url) => (url.pathname.endsWith("/compact") ? receipt.promise : undefined))
    const run = f.runtime.data.session.compact({ sessionID: "session" })
    const [optimistic] = f.pending()
    const canonical = { id: "canonical", type: "compaction", delivery: "steer", payload: {} } as const
    const item = { type: canonical.type, delivery: canonical.delivery, payload: canonical.payload }
    f.emit("session.inbox.enqueued", { inboxID: canonical.id, item })
    expect(f.pending()).toMatchObject([canonical])
    f.emit("session.compaction.started", { inputID: canonical.id, reason: "manual" })
    f.emit("session.compaction.ended", { reason: "manual", text: "Condensed history" })
    receipt.resolve({ data: { ...canonical, sessionID: "session", time: { created: 101 } } })
    expect((await run).id).not.toBe(optimistic.id)
    expect(f.pending()).toEqual([])
    expect(f.rows()).toMatchObject([
      { id: canonical.id, type: "compaction", status: "completed", summary: "Condensed history" },
    ])
  })

  test("live shell events supersede a held inventory and a later greeting reconciles missed exits", async () => {
    const f = fixture()
    const shells = f.runtime.shells()!
    const location = f.initial.location
    const info = (id: string) => ({
      id,
      status: "running",
      command: "check",
      cwd: "/repo",
      shell: "sh",
      file: "out",
      time: { started: 1 },
      metadata: {},
    })
    const held = Promise.withResolvers<unknown>()
    let lists = 0
    f.read((url) => {
      if (url.pathname === "/api/shell") {
        lists++
        return lists === 1 ? held.promise : { location, data: [] }
      }
      if (url.pathname.endsWith("/output"))
        return { location, data: { output: "", cursor: 0, size: 0, truncated: false } }
    })
    shells.refresh()
    expect(lists).toBe(0)
    const events: string[] = []
    f.runtime.events.listen(({ name }) => events.push(name))
    await shells.output({ id: "old" })
    expect(f.emit("shell.created", { info: info("unrelated") }, { location: { directory: "/other" } })).toBe(false)
    f.emit("shell.exited", { id: "exited", exit: 0, status: "exited" })
    f.emit("shell.deleted", { id: "deleted" })
    f.emit("shell.created", { info: info("new") }, { location: { directory: "/repo/", workspaceID: "work" } })
    expect(shells.running("new")).toBe(true)
    held.resolve({ location, data: ["old", "exited", "deleted"].map(info) })
    await Bun.sleep(0)
    expect(
      f.runtime.data.shell
        .list(location)
        .map((shell) => shell.id)
        .sort(),
    ).toEqual(["new", "old"])
    expect(events).toEqual(["shell.exited", "shell.deleted", "shell.created"])
    shells.refresh()
    await Bun.sleep(0)
    expect(lists).toBe(2)
    expect(shells.running("new")).toBe(false)
  })

  test("moving directories aborts inventory and output, including a move back to the same path", async () => {
    const f = fixture()
    const held = Promise.withResolvers<unknown>()
    const signals: AbortSignal[] = []
    f.read((_, signal) => {
      signals.push(signal)
      return held.promise
    })
    const first = f.runtime.shells()!
    const output = first.output({ id: "sh_old" })
    f.runtime.setSession({ ...f.initial, location: { directory: "/moved" } })
    // The public client serializes reads for /repo. Return and leave again before its old
    // inventory settles: the queued replacement must still belong to that departed scope.
    f.runtime.setSession({ ...f.initial, location: { directory: "/repo" } })
    const returning = f.runtime.shells()!.output({ id: "sh_return" })
    f.runtime.setSession({ ...f.initial, location: { directory: "/moved" } })
    await expect(output).rejects.toBeDefined()
    await expect(returning).rejects.toBeDefined()
    await Bun.sleep(0)
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true, true])
    await expect(first.output({ id: "sh_old" })).rejects.toBeDefined()
    expect(signals).toHaveLength(3)
    f.runtime.setSession({ ...f.initial, location: { directory: "/repo" } })
    held.resolve({ location: { directory: "/repo" }, data: [{ id: "sh_old" }] })
    await Bun.sleep(0)
    expect(f.runtime.shells()!.running("sh_old")).toBe(false)
  })

  function historyPage(url: URL) {
    const offset = Number(url.searchParams.get("cursor") ?? 0)
    const limit = Number(url.searchParams.get("limit"))
    const next = offset + limit
    return { data: longHistory.slice(offset, next), cursor: next < longHistory.length ? { next: String(next) } : {} }
  }

  test("a stalled hydration releases loading and its shared sync entry before retry", async () => {
    jest.useFakeTimers()
    const f = fixture()
    const held = Promise.withResolvers<unknown>()
    f.read((url) => (url.pathname.endsWith("/message") ? held.promise : undefined))
    const pending = f.runtime.refreshMessages()
    void pending.catch(() => {})
    jest.advanceTimersByTime(60_000)
    await expect(pending).rejects.toThrow("timed out")
    expect(f.runtime.view().messagesLoading).toBe(false)
    f.read(undefined)
    f.snapshot([user(2)])
    await f.runtime.refreshMessages()
    held.resolve({ data: [user(1)], cursor: {} })
    await Promise.resolve()
    expect(f.rows()).toEqual([user(2)])
    expect(f.runtime.view().messagesLoading).toBe(false)
  })

  test("disposal settles hydration callers even when a transport never settles", async () => {
    const f = fixture()
    f.read(() => new Promise(() => {}))
    const pending = f.runtime.refreshMessages()
    f.runtime.dispose()
    await pending
    expect(f.runtime.alive()).toBe(false)
  })

  test("hydrates nine dialogs through shared cursor reads and leaves visible history bounded", async () => {
    const f = fixture()
    f.read((url) => {
      if (!url.pathname.endsWith("/message")) return
      if (!url.searchParams.has("cursor")) return { data: [user(11), user(10)], cursor: { next: "older" } }
      return { data: Array.from({ length: 9 }, (_, index) => user(9 - index)), cursor: { next: "unused" } }
    })
    await f.runtime.refreshMessages()
    const reads = f.requests.filter((url) => url.pathname.endsWith("/message"))
    expect(reads.map((url) => [url.searchParams.get("limit"), url.searchParams.get("cursor")])).toEqual([
      ["36", null],
      ["20", "older"],
    ])
    const timeline = createCompactTimelineModel({
      sessionID: () => "session",
      messages: () => f.runtime.view().sessionMessages,
      loading: () => false,
    })
    expect(timeline.userDialogCount()).toBe(9)
    expect(timeline.visibleMessages().map((row) => row.id)).toEqual(
      Array.from({ length: 9 }, (_, index) => user(index + 3).id),
    )
  })

  test.each([
    { boundary: 28, first: 19, count: 9, cursors: [null, "36"] },
    { boundary: 3, first: 1, count: 2, cursors: [null, "36", "56"] },
  ])(
    "hydrates up to nine visible dialogs when reopening at turn $boundary",
    async ({ boundary, first, count, cursors }) => {
      const f = fixture({ ...session(), revert: { messageID: user(boundary).id } })
      f.read((url) => (url.pathname.endsWith("/message") ? historyPage(url) : undefined))
      const timeline = createCompactTimelineModel({
        sessionID: () => "session",
        messages: () => f.runtime.view().sessionMessages,
        loading: () => f.runtime.view().messagesLoading,
        revertMessageID: () => f.runtime.view().session.revert?.messageID,
      })

      await f.runtime.refreshMessages()

      expect(timeline.userDialogCount()).toBe(count)
      expect(timeline.visibleMessages().map((row) => row.id)).toEqual(
        Array.from({ length: count }, (_, index) => user(first + index).id),
      )
      expect(
        f.requests.filter((url) => url.pathname.endsWith("/message")).map((url) => url.searchParams.get("cursor")),
      ).toEqual([...cursors])
      expect(f.rows()).toContainEqual(user(boundary))
    },
  )

  test("uses the current revert boundary when an older page resolves", async () => {
    const f = fixture({ ...session(), revert: { messageID: user(13).id } })
    const requested = Promise.withResolvers<URL>()
    const held = Promise.withResolvers<ReturnType<typeof historyPage>>()
    f.read((url) => {
      if (!url.pathname.endsWith("/message")) return
      if (url.searchParams.get("cursor") !== "36") return historyPage(url)
      requested.resolve(url)
      return held.promise
    })
    const refreshing = f.runtime.refreshMessages()
    void refreshing.then(
      () => requested.reject(new Error("Hydration stopped before asking for older messages")),
      requested.reject,
    )
    const page = await requested.promise
    f.emit("session.revert.cleared", {})
    held.resolve(historyPage(page))
    await refreshing

    expect(f.runtime.view().session.revert).toBeUndefined()
    expect(f.rows()).toContainEqual(user(60))
    expect(f.requests.filter((url) => url.pathname.endsWith("/message"))).toHaveLength(2)
  })

  test("a committed revert discards older in-flight pages and restarts from the head", async () => {
    const f = fixture({ ...session(), revert: { messageID: user(3).id } })
    const requested = Promise.withResolvers<URL>()
    const held = Promise.withResolvers<ReturnType<typeof historyPage>>()
    f.read((url) => {
      if (!url.pathname.endsWith("/message")) return
      if (url.searchParams.get("cursor") !== "36") return historyPage(url)
      requested.resolve(url)
      return held.promise
    })
    const refreshing = f.runtime.refreshMessages()
    void refreshing.then(
      () => requested.reject(new Error("Hydration stopped before asking for older messages")),
      requested.reject,
    )
    const stalePage = historyPage(await requested.promise)
    f.read(undefined)
    f.snapshot([user(1), user(2)])
    f.emit("session.revert.committed", { to: user(3).id })
    const afterCommit = f.views.length
    held.resolve(stalePage)
    await refreshing

    expect(f.rows()).toEqual([user(1), user(2)])
    expect(
      f.views
        .slice(afterCommit)
        .flatMap((view) => view.sessionMessages)
        .every((row) => row.id < user(3).id),
    ).toBe(true)
    expect(
      f.requests.filter((url) => url.pathname.endsWith("/message")).map((url) => url.searchParams.get("cursor")),
    ).toEqual([null, "36", null])
  })

  test("a stale older page cannot exhaust the replacement head's cursor", async () => {
    const f = fixture()
    const requested = Promise.withResolvers<void>()
    const held = Promise.withResolvers<ReturnType<typeof historyPage>>()
    f.read((url) => {
      if (!url.pathname.endsWith("/message")) return
      if (!url.searchParams.has("cursor")) return { data: [user(25), user(24)], cursor: { next: "older" } }
      requested.resolve()
      return held.promise
    })
    const refreshing = f.runtime.refreshMessages()
    await requested.promise

    f.read((url) => {
      if (!url.pathname.endsWith("/message")) return
      if (!url.searchParams.has("cursor")) return { data: [user(19), user(18)], cursor: { next: "older" } }
      return { data: Array.from({ length: 10 }, (_, i) => user(17 - i)), cursor: { next: "unneeded" } }
    })
    f.emit("session.revert.committed", { to: user(20).id })
    await f.runtime.data.session.message.sync("session")
    held.resolve({ data: [user(23)], cursor: {} })
    await refreshing

    const timeline = createCompactTimelineModel({
      sessionID: () => "session",
      messages: () => f.runtime.view().sessionMessages,
      loading: () => f.runtime.view().messagesLoading,
    })
    expect(timeline.visibleMessages().map((row) => row.id)).toEqual(
      Array.from({ length: 9 }, (_, i) => user(11 + i).id),
    )
    expect(
      f.requests.filter((url) => url.pathname.endsWith("/message")).map((url) => url.searchParams.get("cursor")),
    ).toEqual([null, "older", null, "older"])
  })

  test("a committed revert during the initial head read starts one fresh read", async () => {
    const f = fixture()
    const requested = Promise.withResolvers<void>()
    const held = Promise.withResolvers<ReturnType<typeof historyPage>>()
    f.read((url) => {
      if (!url.pathname.endsWith("/message")) return
      requested.resolve()
      return held.promise
    })
    const refreshing = f.runtime.refreshMessages()
    await requested.promise
    f.read(undefined)
    f.snapshot([user(1)])
    f.emit("session.revert.committed", { to: user(2).id })
    held.resolve({ data: [user(3), user(2)], cursor: { next: "stale" } })
    await refreshing

    expect(f.rows()).toEqual([user(1)])
    expect(
      f.requests.filter((url) => url.pathname.endsWith("/message")).map((url) => url.searchParams.get("cursor")),
    ).toEqual([null, null])
  })

  test("a server revert schedules hydration when the visible window is short", async () => {
    const f = fixture()
    f.read((url) => (url.pathname.endsWith("/message") ? historyPage(url) : undefined))
    await f.runtime.refreshMessages()

    f.emit("session.revert.staged", { revert: { messageID: user(28).id } })
    await Bun.sleep(150)

    expect(f.runtime.view().session.revert?.messageID).toBe(user(28).id)
    expect(f.rows()).toContainEqual(user(19))
    expect(
      f.requests.filter((url) => url.pathname.endsWith("/message")).map((url) => url.searchParams.get("cursor")),
    ).toEqual([null, null, "36"])
    expect(f.runtime.view().messagesLoading).toBe(false)
  })

  test.each(["empty", "repeat", "duplicate"])("stops %s cursor pages without looping", async (mode) => {
    const f = fixture()
    f.read((url) =>
      url.pathname.endsWith("/message")
        ? {
            data: mode === "empty" && url.searchParams.has("cursor") ? [] : [user(1)],
            cursor: { next: mode === "duplicate" ? String(f.requests.length) : "same" },
          }
        : undefined,
    )
    await f.runtime.refreshMessages()
    expect(f.rows()).toEqual([user(1)])
    expect(f.requests.filter((url) => url.pathname.endsWith("/message"))).toHaveLength(2)
  })

  test("hydration counts shell dialogs and excludes queued inputs from the nine-root target", async () => {
    const f = fixture()
    const shell: SessionMessageInfo = {
      id: "msg_shell",
      type: "shell",
      shellID: "shell",
      command: "pwd",
      status: "exited",
      output: { output: "/repo", cursor: 5, size: 5, truncated: false },
      time: { created: 20, completed: 21 },
    }
    f.read((url) => {
      if (url.pathname.endsWith("/inbox")) return { data: [inbox()] }
      if (!url.pathname.endsWith("/message")) return
      if (!url.searchParams.has("cursor"))
        return {
          data: [shell, ...Array.from({ length: 7 }, (_, index) => user(10 - index))],
          cursor: { next: "older" },
        }
      return { data: [user(3)], cursor: { next: "unneeded" } }
    })
    await f.runtime.refreshMessages()
    const timeline = createCompactTimelineModel({
      sessionID: () => "session",
      messages: () => f.runtime.view().sessionMessages,
      loading: () => false,
    })
    expect(f.requests.filter((url) => url.pathname.endsWith("/message"))).toHaveLength(2)
    expect(timeline.userDialogCount()).toBe(9)
    expect(timeline.visibleMessages().map((row) => row.id)).toEqual([
      "msg_003",
      "msg_004",
      "msg_005",
      "msg_006",
      "msg_007",
      "msg_008",
      "msg_009",
      "msg_010",
      "msg_shell",
    ])
    expect(f.pending()).toEqual([inbox()])
  })

  test("publishes inbox promotion and HTTP cancellation atomically with transcript overlays", () => {
    const f = fixture()
    f.runtime.updatePending(() => [inbox()])
    f.views.length = 0
    f.emit("session.inbox.delivery.changed", { inboxID: "pending", delivery: "steer" })
    expect(
      f.views.map((view) => ({
        messages: view.sessionMessages.map((row) => row.id),
        pending: view.sessionPending.map((item) => [item.id, item.delivery]),
      })),
    ).toEqual([{ messages: ["pending"], pending: [["pending", "steer"]] }])
    f.views.length = 0
    f.runtime.updatePending(() => [])
    expect(f.views.map((view) => ({ messages: view.sessionMessages, pending: view.sessionPending }))).toEqual([
      { messages: [], pending: [] },
    ])
  })

  test("queue hydration, promotion and cancellation use one shared inbox without consuming dialogs", async () => {
    const f = fixture()
    f.snapshot([user(1)], [inbox()])
    await f.runtime.refreshMessages()
    expect(f.rows()).toEqual([user(1)])
    expect(f.pending()).toEqual([inbox()])
    f.emit("session.inbox.delivered", { inboxID: "pending" })
    expect(f.pending()).toEqual([])
    expect(f.rows().map((row) => row.id)).toEqual(["msg_001", "pending"])
    f.emit("session.inbox.enqueued", {
      inboxID: "cancel",
      item: { type: "user", delivery: "steer", payload: { text: "cancelled" } },
    })
    f.emit("session.inbox.cancelled", { inboxID: "cancel" })
    expect(f.rows().map((row) => row.id)).toEqual(["msg_001", "pending"])
  })

  test("projects delivery events immediately after HTTP-only admission", () => {
    const f = fixture()
    f.runtime.updatePending(() => [inbox()])
    f.emit("session.inbox.delivery.changed", { inboxID: "pending", delivery: "steer" })
    expect(f.rows()).toMatchObject([{ id: "pending", text: "pending prompt" }])
    f.emit("session.inbox.delivery.changed", { inboxID: "pending", delivery: "queue" })
    expect(f.rows()).toEqual([])
    f.emit("session.inbox.delivered", { inboxID: "pending" })
    expect(f.pending()).toEqual([])
    expect(f.rows()).toMatchObject([{ id: "pending", text: "pending prompt", time: { created: 103 } }])
    expect(f.runtime.deliveredPrompt("pending")?.text).toBe("pending prompt")
  })

  test("pending status follows local echoes, receipts and the execution boundary before SSE catches up", async () => {
    const f = fixture()
    const prompt = user(20)
    const status = () => f.runtime.pendingStatus(prompt.id)
    f.snapshot([user(1)])
    await f.runtime.refreshMessages()
    f.runtime.echo(prompt)
    expect(status()).toBe("sending")
    f.runtime.updatePending(() => [inbox(prompt.id, "steer")])
    expect(status()).toBe("starting")
    f.runtime.setStatus({ type: "busy" })
    expect(status()).toBe("steering")
    f.emit("session.execution.succeeded", {})
    expect(status()).toBe("stranded")
    f.runtime.updatePending(() => [inbox(prompt.id, "queue")])
    expect(status()).toBe("queued")
    f.runtime.updatePending(() => [])
    expect(status()).toBeUndefined()
    expect(f.rows().map((row) => row.id)).not.toContain(prompt.id)
  })

  test("confirmed delivery mode overrides stale shared status until the event arrives", async () => {
    const f = fixture()
    f.snapshot([user(1)], [inbox()])
    await f.runtime.refreshMessages()
    f.runtime.setStatus({ type: "busy" })
    f.runtime.updatePending(() => [inbox("pending", "steer")])
    expect(f.runtime.data.session.pending.status("session", "pending")).toBe("queued")
    expect(f.runtime.pendingStatus("pending")).toBe("steering")
    f.emit("session.inbox.delivery.changed", { inboxID: "pending", delivery: "steer" })
    expect(f.runtime.pendingStatus("pending")).toBe("steering")
    f.emit("session.inbox.delivered", { inboxID: "pending" })
    expect(f.runtime.pendingStatus("pending")).toBeUndefined()
    expect(f.runtime.deliveredPrompt("pending")?.text).toBe("pending prompt")
  })

  test("an inbox cancellation overtaking a snapshot cannot restore the item", async () => {
    const f = fixture()
    const held = Promise.withResolvers<unknown>()
    let reading = false
    f.read((url) => {
      if (url.pathname.endsWith("/inbox")) {
        reading = true
        return held.promise
      }
    })
    const refresh = f.runtime.refreshMessages()
    await Bun.sleep(0)
    expect(reading).toBe(true)
    f.emit("session.inbox.cancelled", { inboxID: "pending" })
    held.resolve({ data: [inbox()] })
    await refresh
    expect(f.pending()).toEqual([])
    expect(f.rows()).toEqual([])
  })

  test.each(["event", "snapshot"] as const)(
    "a later %s confirms delivery despite an HTTP removal",
    async (confirmation) => {
      const f = fixture()
      const pending = inbox("msg_009", "steer")
      const delivered = { ...user(9), text: "pending prompt" }
      f.runtime.updatePending(() => [pending])
      const held = Promise.withResolvers<unknown>()
      const started = Promise.withResolvers<void>()
      f.read((url) => {
        if (!url.pathname.endsWith("/message")) return
        started.resolve()
        return held.promise
      })
      const old = f.runtime.refreshMessages()
      await started.promise
      f.runtime.updatePending(() => [])
      if (confirmation === "event") {
        f.emit("session.inbox.delivered", { inboxID: pending.id })
        expect(f.runtime.deliveredPrompt(pending.id)?.text).toBe("pending prompt")
      }
      held.resolve({ data: confirmation === "event" ? [] : [delivered], cursor: {} })
      await old
      if (confirmation === "snapshot") expect(f.rows()).toEqual([])
      f.read(undefined)
      f.snapshot([delivered])
      await f.runtime.refreshMessages()
      expect(f.pending()).toEqual([])
      expect(f.rows()).toEqual([delivered])
      expect(f.runtime.deliveredPrompt(pending.id)).toEqual(delivered)
    },
  )

  test("retains live assistant, compaction and shell rows across history refreshes", async () => {
    const f = fixture()
    f.snapshot([user(1)])
    await f.runtime.refreshMessages()
    f.emit("session.step.started", {
      assistantMessageID: "assistant",
      started: 102,
      agent: "build",
      model: { id: "model", providerID: "provider" },
    })
    f.emit("session.text.started", { assistantMessageID: "assistant", ordinal: 0 })
    f.emit("session.text.delta", { assistantMessageID: "assistant", ordinal: 0, delta: "live" })
    f.emit("session.compaction.started", { inputID: "compaction", reason: "manual" })
    f.emit(
      "session.shell.started",
      { shell: { id: "shell", command: "pwd", status: "running", metadata: { background: true } } },
      { id: "evt_shell" },
    )
    await f.runtime.refreshMessages()
    expect(f.rows().map((row) => row.id)).toEqual(["msg_001", "assistant", "compaction", "msg_shell"])
    expect(f.rows().find((row) => row.id === "assistant")).toMatchObject({ content: [{ type: "text", text: "live" }] })
    expect(f.rows().find((row) => row.id === "msg_shell")).toMatchObject({ metadata: { background: true } })
    const incomplete = f.rows().map((row) => (row.type === "assistant" ? { ...row, content: [] } : row))
    f.snapshot(incomplete)
    await f.runtime.refreshMessages()
    expect(f.rows().find((row) => row.id === "assistant")).toMatchObject({ content: [{ type: "text", text: "live" }] })
    const completed = f
      .rows()
      .map((row) => (row.id === "assistant" ? { ...row, time: { ...row.time, completed: 200 } } : row))
    f.snapshot(completed)
    await f.runtime.refreshMessages()
    expect(f.rows().find((row) => row.id === "assistant")).toMatchObject({ time: { completed: 200 } })
  })

  test("events arriving during a stale read win without losing their next streamed delta", async () => {
    const f = fixture()
    f.snapshot([user(1)])
    await f.runtime.refreshMessages()
    f.emit("session.step.started", {
      assistantMessageID: "assistant",
      started: 101,
      agent: "build",
      model: { id: "model", providerID: "provider" },
    })
    f.emit("session.text.started", { assistantMessageID: "assistant", ordinal: 0 })
    const held = Promise.withResolvers<unknown>()
    f.read((url) => (url.pathname.endsWith("/message") ? held.promise : undefined))
    const refresh = f.runtime.refreshMessages()
    await Bun.sleep(0)
    f.emit("session.text.delta", { assistantMessageID: "assistant", ordinal: 0, delta: "new" })
    held.resolve({ data: [user(1)], cursor: {} })
    await refresh
    f.emit("session.text.delta", { assistantMessageID: "assistant", ordinal: 0, delta: " text" })
    expect(f.rows().find((row) => row.id === "assistant")).toMatchObject({
      content: [{ type: "text", text: "new text" }],
    })
  })

  test("shared tool, reasoning, generated-file and retry projections survive compact publication", () => {
    const f = fixture()
    const target = { assistantMessageID: "assistant" }
    f.emit("session.step.started", {
      ...target,
      started: 101,
      agent: "build",
      model: { id: "model", providerID: "provider" },
    })
    f.emit("session.reasoning.started", { ...target, ordinal: 0 })
    f.emit("session.reasoning.delta", { ...target, ordinal: 0, delta: "thinking" })
    f.emit("session.reasoning.ended", { ...target, ordinal: 0, text: "thought" })
    f.emit("session.tool.input.started", { ...target, ordinal: 1, id: "call", name: "read" })
    f.emit("session.tool.called", { ...target, id: "call", input: { path: "file" } })
    f.emit("session.tool.success", { ...target, id: "call", content: [{ type: "text", text: "result" }], metadata: {} })
    const file = {
      type: "file",
      id: "generated",
      mime: "image/png",
      url: "data:image/png;base64,aGk=",
      filename: "image.png",
    }
    f.emit("session.file.generated", { ...target, file })
    f.emit("session.retry.scheduled", { ...target, attempt: 2, at: 300, error: { message: "retry" } })
    const assistant = f.rows().find((row) => row.type === "assistant")
    expect(assistant).toMatchObject({
      retry: { attempt: 2 },
      content: [
        { type: "reasoning", text: "thought" },
        { type: "tool", state: { status: "completed" } },
        { type: "file" },
      ],
    })
    f.emit("session.execution.interrupted", { reason: "user" })
    expect(f.runtime.view().sessionStatus).toEqual({ type: "idle" })
    expect(f.rows().find((row) => row.type === "assistant")).not.toHaveProperty("retry")
  })

  test("preserves skill rows and durable selection predecessors without mutating server inputs", () => {
    const f = fixture()
    const before = structuredClone(f.initial)
    f.emit("session.skill.activated", { id: "review", name: "Review", text: "Instructions" })
    f.emit("session.agent.selected", { agent: "plan", previous: "review" })
    expect(f.rows()).toMatchObject([
      { type: "skill", skill: "review", name: "Review", text: "Instructions" },
      { type: "agent-switched", previous: "review" },
    ])
    expect(f.initial).toEqual(before)
    expect(f.runtime.data.session.get("session").agent).toBe("plan")
  })

  test("keeps optimistic attachment previews until the admission echo and honors HTTP cancellation", () => {
    const f = fixture()
    const echo = {
      ...user(1),
      files: [{ mime: "text/plain", name: "note", data: "aGk=", source: { type: "inline" as const } }],
    }
    f.runtime.echo(echo)
    expect(f.runtime.pendingStatus(echo.id)).toBe("sending")
    expect(f.rows()[0]).toEqual(echo)
    f.emit("session.inbox.enqueued", {
      inboxID: echo.id,
      item: { type: "user", delivery: "steer", payload: { text: "durable", files: echo.files } },
    })
    expect(f.rows()).toHaveLength(1)
    expect(f.rows()[0]).toMatchObject({ text: "durable", files: echo.files })
    expect(f.runtime.pendingStatus(echo.id)).toBe("starting")
    f.runtime.updatePending(() => [])
    expect(f.rows()).toEqual([])
    expect(f.pending()).toEqual([])
    expect(echo.text).toBe("prompt 1")
  })

  test("an older history read cannot erase a manual compaction failure without a start event", async () => {
    const f = fixture()
    const held = Promise.withResolvers<unknown>()
    f.read((url) => (url.pathname.endsWith("/message") ? held.promise : undefined))
    const refreshing = f.runtime.refreshMessages()
    await Bun.sleep(0)
    f.emit("session.compaction.failed", { inputID: "manual", reason: "manual", error: { message: "No model" } })
    expect(f.rows()).toMatchObject([{ id: "manual", type: "compaction", status: "failed" }])
    held.resolve({ data: [], cursor: {} })
    await refreshing
    expect(f.rows()).toMatchObject([{ id: "manual", type: "compaction", status: "failed" }])
  })

  test("completed shells and compactions win over a history read already in flight", async () => {
    const f = fixture()
    f.emit(
      "session.shell.started",
      { shell: { id: "shell", command: "pwd", status: "running", metadata: { background: true } } },
      { id: "evt_shell" },
    )
    f.emit("session.compaction.started", { inputID: "compact", reason: "manual" })
    const held = Promise.withResolvers<unknown>()
    f.read((url) => (url.pathname.endsWith("/message") ? held.promise : undefined))
    const refreshing = f.runtime.refreshMessages()
    await Bun.sleep(0)
    f.emit("session.shell.ended", { shell: { id: "shell", status: "completed", exit: 0 }, output: "/repo" })
    f.emit("session.compaction.ended", { reason: "manual", text: "Summary", recent: [], cost: 0, tokens: {} })
    held.resolve({ data: [], cursor: {} })
    await refreshing
    expect(f.rows()).toMatchObject([
      { id: "msg_shell", status: "completed", output: "/repo", metadata: { background: true } },
      { id: "compact", status: "completed", summary: "Summary" },
    ])
  })

  test("hydrates a delivered input whose admission event was missed", async () => {
    const f = fixture()
    f.snapshot([user(1)])
    f.emit("session.inbox.delivered", { inboxID: "msg_001" })
    await Bun.sleep(180)
    expect(f.rows()).toEqual([user(1)])
    expect(f.requests.some((url) => url.pathname.endsWith("/message"))).toBe(true)
  })

  test("projects instructions and movement through the shared session store", () => {
    const f = fixture()
    f.emit("session.instructions.updated", { delta: { agents: "hash" }, text: "Changed instructions" })
    f.emit("session.moved", { projectID: "next", location: { directory: "/next" }, subpath: "src" })
    expect(f.rows()).toMatchObject([
      { type: "system", text: "Changed instructions", description: "Instructions updated: agents" },
      {
        type: "location-switched",
        location: { directory: "/next" },
        previous: { projectID: "project", location: { directory: "/repo" } },
      },
    ])
    expect(f.runtime.view().session.location.directory).toBe("/next")
  })

  test("HTTP mutation receipts survive older reads and retire on subsequent snapshots", async () => {
    const f = fixture()
    f.snapshot([], [inbox()])
    await f.runtime.refreshMessages()
    const held = Promise.withResolvers<unknown>()
    f.read((url) => (url.pathname.endsWith("/inbox") ? held.promise : undefined))
    const refreshing = f.runtime.refreshMessages()
    await Bun.sleep(0)
    f.runtime.updatePending((items) => items.map((item) => ({ ...item, delivery: "steer" })))
    held.resolve({ data: [inbox()] })
    await refreshing
    expect(f.pending()).toEqual([inbox("pending", "steer")])
    f.read(undefined)
    f.snapshot([{ ...user(1), id: "pending" }])
    await f.runtime.refreshMessages()
    expect(f.pending()).toEqual([])
    expect(f.rows()).toHaveLength(1)
  })

  test("a snapshot retires an old removal while preserving a newer removal and admission", async () => {
    const f = fixture()
    const original = [inbox("first"), inbox("second"), inbox("third")]
    f.snapshot([], original)
    await f.runtime.refreshMessages()
    f.runtime.updatePending((items) => items.filter((item) => item.id !== "first"))

    const started = Promise.withResolvers<void>()
    const held = Promise.withResolvers<unknown>()
    f.read((url) => {
      if (!url.pathname.endsWith("/inbox")) return
      started.resolve()
      return held.promise
    })
    const refresh = f.runtime.refreshMessages()
    await started.promise
    f.runtime.updatePending((items) => [...items.filter((item) => item.id !== "second"), inbox("new", "steer")])
    held.resolve({ data: original })
    await refresh
    expect(f.pending()).toEqual([inbox("first"), inbox("third"), inbox("new", "steer")])
    expect(f.rows().map((row) => row.id)).toEqual(["new"])

    f.read(undefined)
    f.snapshot([], [inbox("new"), inbox("third")])
    await f.runtime.refreshMessages()
    expect(f.pending()).toEqual([inbox("new"), inbox("third")])
    expect(f.rows()).toEqual([])
  })

  test("an inbox echo replaces only its receipt and a readmitted prompt can be delivered", () => {
    const f = fixture()
    f.runtime.updatePending(() => [inbox("one", "steer"), inbox("two", "steer")])
    f.emit("session.inbox.enqueued", {
      inboxID: "one",
      item: { type: "user", delivery: "queue", payload: { text: "canonical" } },
    })
    expect(f.pending()).toMatchObject([
      { id: "one", delivery: "queue", payload: { text: "canonical" } },
      inbox("two", "steer"),
    ])
    f.runtime.updatePending((items) => items.filter((item) => item.id !== "two"))
    expect(f.rows()).toEqual([])
    f.runtime.updatePending((items) => [...items, inbox("two")])
    f.emit("session.inbox.delivered", { inboxID: "two" })
    expect(f.pending().map((item) => item.id)).toEqual(["one"])
    expect(f.rows()).toMatchObject([{ id: "two", text: "pending prompt", time: { created: 102 } }])
  })

  test.each(["queued", "withdrawn"] as const)(
    "a delayed admission echo keeps an HTTP-%s steer out of the transcript",
    (outcome) => {
      const f = fixture()
      f.runtime.updatePending(() => [inbox("same", "steer")])
      f.runtime.updatePending(() => (outcome === "queued" ? [inbox("same", "queue")] : []))
      const enqueue = (created: number) =>
        f.emit(
          "session.inbox.enqueued",
          {
            inboxID: "same",
            item: { type: "user", delivery: "steer", payload: { text: "follow-up" } },
          },
          { created },
        )
      enqueue(100)
      expect(f.rows()).toEqual([])
      expect(f.pending().map((item) => item.delivery)).toEqual(outcome === "queued" ? ["queue"] : [])
      if (outcome === "queued") f.emit("session.inbox.delivery.changed", { inboxID: "same", delivery: "queue" })
      f.emit("session.inbox.cancelled", { inboxID: "same" })
      enqueue(105)
      expect(f.rows()).toMatchObject([{ id: "same", text: "follow-up" }])
    },
  )

  test.each(["snapshot", "failure"] as const)("a late status %s keeps the newer execution event", async (outcome) => {
    const f = fixture()
    const held = Promise.withResolvers<unknown>()
    f.read((url) => (url.pathname === "/api/session/active" ? held.promise : undefined))
    const reading = f.runtime.refreshStatus("idle")
    f.emit("session.execution.started", {})
    if (outcome === "snapshot") held.resolve({ data: {} })
    else held.reject(new Error("disconnected"))
    await reading
    expect(f.runtime.view().sessionStatus).toEqual({ type: "busy" })
  })

  test("session refresh cannot overwrite a newer successful revert", async () => {
    const f = fixture()
    const held = Promise.withResolvers<unknown>()
    f.read((url) => (url.pathname === "/api/session/session" ? held.promise : undefined))
    f.runtime.data.session.invalidate("session")
    const refreshing = f.runtime.data.session.sync("session")
    await Bun.sleep(0)
    f.runtime.setSession({ ...f.initial, revert: { messageID: "msg_001" } })
    held.resolve({ data: f.initial })
    await refreshing
    expect(f.runtime.view().session.revert).toEqual({ messageID: "msg_001" })
  })

  test("disposal isolates late reads and suppresses later events and publications", async () => {
    const f = fixture()
    const held = Promise.withResolvers<unknown>()
    f.read((url) => (url.pathname.endsWith("/message") ? held.promise : undefined))
    const refresh = f.runtime.refreshMessages().catch(() => undefined)
    await Bun.sleep(0)
    f.runtime.dispose()
    const publications = f.publications()
    held.resolve({ data: [user(1)], cursor: {} })
    await refresh
    expect(f.publications()).toBe(publications)
    expect(f.runtime.alive()).toBe(false)
    expect(f.emit("session.execution.started", {})).toBe(false)
    expect(f.failures).toEqual([])
  })

  test("does not run full-app bootstrap on a connection event", async () => {
    const f = fixture()
    expect(f.emit("server.connected", {})).toBe(false)
    await Bun.sleep(0)
    expect(f.requests).toEqual([])
  })

  test.each(["model", "provider", "agent", "command", "skill", "integration"] as const)(
    "disposal prevents late %s catalog publication",
    async (resource) => {
      const f = fixture()
      const held = Promise.withResolvers<unknown>()
      f.read((url) => (url.pathname === `/api/${resource}` ? held.promise : undefined))
      const catalog = f.runtime.data.location[resource]
      const refresh = catalog.sync({ directory: "/repo" })
      await Bun.sleep(0)
      f.runtime.dispose()
      held.resolve({ location: { directory: "/repo" }, data: [] })
      await expect(refresh).rejects.toMatchObject({ name: "AbortError" })
      expect(catalog.list({ directory: "/repo" })).toBeUndefined()
      expect(f.failures).toEqual([])
    },
  )
})
