import { describe, expect, test } from "bun:test"
import { createRequestQueue, isSetupRequest, isSlowRequest } from "./request-queue"

function setup(input?: {
  priorityStop?: boolean
  limit?: number
  slowLimit?: number
  stallMs?: number
  headersTimeoutMs?: number
  setupHeadersTimeoutMs?: number
}) {
  const pending: Array<{ url: string; signal: AbortSignal; resolve: () => void }> = []
  const logs: Array<{ message: string; data: Record<string, unknown> }> = []
  let clock = 0
  const queue = createRequestQueue({
    priorityStop: input?.priorityStop,
    limit: input?.limit ?? 2,
    slowLimit: input?.slowLimit,
    stallMs: input?.stallMs,
    headersTimeoutMs: input?.headersTimeoutMs,
    setupHeadersTimeoutMs: input?.setupHeadersTimeoutMs,
    now: () => clock,
    log: (message, data) => logs.push({ message, data }),
    fetch: Object.assign(
      (resource: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const request = new Request(resource, init)
          request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true })
          pending.push({ url: request.url, signal: request.signal, resolve: () => resolve(new Response("ok")) })
        }),
      { preconnect() {} },
    ),
  })
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
  return { queue, pending, logs, settle, tick: (ms: number) => (clock += ms) }
}

describe("createRequestQueue", () => {
  test.each(["session/ses_one/interrupt", "experimental/session/ses_one/inbox/msg_a/stop"])(
    "a managed %s bypasses four held reads and dispatches once",
    async (path) => {
      const input = setup({ priorityStop: true, limit: 4 })
      const reads = Array.from({ length: 4 }, () => input.queue.fetch("http://server/api/session"))
      const stop = input.queue.fetch("http://server/api/" + path, { method: "POST" })
      expect(input.pending).toHaveLength(5)
      expect(input.queue.inflight()).toBe(4)
      input.pending.forEach((item) => item.resolve())
      await Promise.all([...reads, stop])
      expect(input.queue.inflight()).toBe(0)
    },
  )

  test("starts a free slot before the caller continues its synchronous work", async () => {
    const input = setup()
    const response = input.queue.fetch("http://server/api/session")
    expect(input.pending.map((item) => new URL(item.url).pathname)).toEqual(["/api/session"])
    expect(input.queue.inflight()).toBe(1)
    input.pending[0]!.resolve()
    await response
    expect(input.queue.inflight()).toBe(0)
  })

  test.each(["session", "event"])("never sends an already-aborted %s request", async (path) => {
    const input = setup()
    const controller = new AbortController()
    controller.abort()
    await expect(input.queue.fetch(`http://server/api/${path}`, { signal: controller.signal })).rejects.toBeInstanceOf(
      DOMException,
    )
    expect(input.pending).toHaveLength(0)
    expect(input.queue.inflight()).toBe(0)
  })

  test("caps concurrent requests and starts queued ones as slots free up", async () => {
    const input = setup()
    const responses = ["/api/a", "/api/b", "/api/c"].map((path) => input.queue.fetch(`http://server${path}`))
    await input.settle()
    expect(input.pending.map((item) => new URL(item.url).pathname)).toEqual(["/api/a", "/api/b"])
    expect(input.queue.queued()).toBe(1)
    input.pending[0]!.resolve()
    await input.settle()
    expect(input.pending.map((item) => new URL(item.url).pathname)).toEqual(["/api/a", "/api/b", "/api/c"])
    input.pending.forEach((item) => item.resolve())
    await Promise.all(responses)
    expect(input.queue.inflight()).toBe(0)
  })

  test("slow endpoints hold at most their share of slots so small reads go first", async () => {
    const input = setup({ limit: 4, slowLimit: 2 })
    const paths = [
      "/api/vcs?location[directory]=%2Fa",
      "/api/vcs/diff?location[directory]=%2Fa",
      "/api/worktree",
      "/api/session/ses_1",
    ]
    const responses = paths.map((path) => input.queue.fetch(`http://server${path}`))
    await input.settle()
    const started = () => input.pending.map((item) => new URL(item.url).pathname)
    // Two slow requests fill the slow share; the worktree read waits while the session read jumps ahead.
    expect(started()).toEqual(["/api/vcs", "/api/vcs/diff", "/api/session/ses_1"])
    expect(input.queue.inflight()).toBe(3)
    expect(input.queue.queued()).toBe(1)
    // A fast request finishing does not free a slow slot.
    input.pending[2]!.resolve()
    await input.settle()
    expect(started()).toEqual(["/api/vcs", "/api/vcs/diff", "/api/session/ses_1"])
    input.pending[0]!.resolve()
    await input.settle()
    expect(started()).toEqual(["/api/vcs", "/api/vcs/diff", "/api/session/ses_1", "/api/worktree"])
    input.pending.forEach((item) => item.resolve())
    await Promise.all(responses)
    expect(input.queue.inflight()).toBe(0)
  })

  test("classifies git and worktree endpoints as slow", () => {
    expect(isSlowRequest("/api/vcs")).toBe(true)
    expect(isSlowRequest("/api/vcs/branch")).toBe(true)
    expect(isSlowRequest("/api/worktree")).toBe(true)
    expect(isSlowRequest("/api/vcsx")).toBe(false)
    expect(isSlowRequest("/api/session")).toBe(false)
  })

  test("never counts the event stream against the budget", async () => {
    const input = setup({ limit: 1 })
    const requests = [input.queue.fetch("http://server/api/session"), input.queue.fetch("http://server/api/event")]
    await input.settle()
    expect(input.pending.map((item) => new URL(item.url).pathname).toSorted()).toEqual(["/api/event", "/api/session"])
    expect(input.queue.inflight()).toBe(1)
    input.pending.forEach((item) => item.resolve())
    await Promise.all(requests)
  })

  test("aborted requests leave the queue without being sent", async () => {
    const input = setup({ limit: 1 })
    const controller = new AbortController()
    const first = input.queue.fetch("http://server/api/first")
    const aborted = input.queue.fetch("http://server/api/second", { signal: controller.signal })
    controller.abort()
    await expect(aborted).rejects.toBeInstanceOf(DOMException)
    expect(input.queue.queued()).toBe(0)
    expect(input.queue.inflight()).toBe(1)
    expect(input.pending.map((item) => new URL(item.url).pathname)).toEqual(["/api/first"])
    input.pending[0]!.resolve()
    await first
    expect(input.queue.inflight()).toBe(0)
  })

  test("releases slots when a custom transport throws synchronously", async () => {
    let calls = 0
    const queue = createRequestQueue({
      limit: 1,
      fetch: Object.assign(
        () => {
          if (calls++ === 0) throw new Error("transport failed")
          return Promise.resolve(new Response("ok"))
        },
        { preconnect() {} },
      ),
    })
    await expect(queue.fetch("http://server/api/first")).rejects.toThrow("transport failed")
    await expect(queue.fetch("http://server/api/next")).resolves.toBeInstanceOf(Response)
    expect(queue.inflight()).toBe(0)
  })

  test("keeps eligible requests FIFO across background reads, navigation and writes", async () => {
    const input = setup({ limit: 1 })
    const requests = [
      input.queue.fetch("http://server/api/first"),
      input.queue.fetch("http://server/api/model"),
      input.queue.fetch("http://server/api/session"),
      input.queue.fetch("http://server/api/session/ses_1/prompt", { method: "POST" }),
    ]
    for (let index = 0; index < requests.length; index++) {
      expect(input.pending).toHaveLength(index + 1)
      input.pending[index]!.resolve()
      await requests[index]
    }
    expect(input.pending.map(({ url }) => new URL(url).pathname)).toEqual([
      "/api/first",
      "/api/model",
      "/api/session",
      "/api/session/ses_1/prompt",
    ])
    expect(input.queue.inflight()).toBe(0)
    expect(input.queue.queued()).toBe(0)
  })

  test("an abort between a slot grant and dispatch skips fetch and admits the next caller", async () => {
    const input = setup({ limit: 1 })
    const controller = new AbortController()
    const first = input.queue.fetch("http://server/api/first")
    const second = input.queue.fetch("http://server/api/cancelled", { signal: controller.signal })
    const third = input.queue.fetch("http://server/api/next")
    const reason = new Error("cancel after grant")
    const rejected = second.catch((error: unknown) => error)
    input.pending[0]!.resolve()
    // The first continuation grants the slot; resume before the granted caller dispatches fetch.
    await Promise.resolve()
    expect(input.queue.inflight()).toBe(1)
    expect(input.queue.queued()).toBe(1)
    controller.abort(reason)
    await first
    expect(await rejected).toBe(reason)
    expect(input.pending.map(({ url }) => new URL(url).pathname)).toEqual(["/api/first", "/api/next"])
    expect(input.queue.inflight()).toBe(1)
    expect(input.queue.queued()).toBe(0)
    input.pending[1]!.resolve()
    await third
    expect(input.queue.inflight()).toBe(0)
  })

  test("releases slots after headers without waiting for a streaming response body", async () => {
    const input = setup({ limit: 1 })
    const first = input.queue.fetch("http://server/api/first")
    const second = input.queue.fetch("http://server/api/second")
    input.pending[0]!.resolve()
    const response = await first
    expect(response.bodyUsed).toBe(false)
    expect(input.pending).toHaveLength(2)
    input.pending[1]!.resolve()
    await second
  })

  test("a request the server never answers times out and frees its slot", async () => {
    const input = setup({ limit: 1, headersTimeoutMs: 10 })
    const dead = input.queue.fetch("http://server/api/dead")
    const next = input.queue.fetch("http://server/api/next")
    expect(input.queue.queued()).toBe(1)
    const error = await dead.catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(DOMException)
    expect((error as DOMException).name).toBe("TimeoutError")
    expect(input.pending.map((item) => new URL(item.url).pathname)).toEqual(["/api/dead", "/api/next"])
    input.pending[1]!.resolve()
    await expect(next).resolves.toBeInstanceOf(Response)
    expect(input.queue.inflight()).toBe(0)
  })

  test("worktree creation gets the setup deadline while worktree reads keep the normal one", async () => {
    const input = setup({ limit: 4, headersTimeoutMs: 10, setupHeadersTimeoutMs: 200 })
    const create = input.queue.fetch("http://server/api/worktree?location[directory]=%2Fa", { method: "POST" })
    const list = input.queue.fetch("http://server/api/worktree?location[directory]=%2Fa")
    const listError = await list.catch((cause: unknown) => cause)
    expect((listError as DOMException).name).toBe("TimeoutError")
    // Past the normal deadline, the create is still on the wire.
    expect(input.pending[0]!.signal.aborted).toBe(false)
    input.pending[0]!.resolve()
    await expect(create).resolves.toBeInstanceOf(Response)
    expect(input.queue.inflight()).toBe(0)
  })

  test("only worktree creation counts as a setup request", () => {
    expect(isSetupRequest("POST", "/api/worktree")).toBe(true)
    expect(isSetupRequest("GET", "/api/worktree")).toBe(false)
    expect(isSetupRequest("POST", "/api/worktree/refresh")).toBe(false)
    expect(isSetupRequest("DELETE", "/api/worktree")).toBe(false)
  })

  test("caller aborts still reach the underlying request", async () => {
    const input = setup({ limit: 1 })
    const controller = new AbortController()
    const request = input.queue.fetch("http://server/api/slow", { signal: controller.signal })
    await input.settle()
    expect(input.pending[0]!.signal.aborted).toBe(false)
    controller.abort()
    expect(input.pending[0]!.signal.aborted).toBe(true)
    await expect(request).rejects.toBeInstanceOf(DOMException)
    expect(input.queue.inflight()).toBe(0)
  })

  test("a diff deadline can abort the response body after headers release the queue slot", async () => {
    const input = setup()
    const controller = new AbortController()
    const reading = input.queue.fetch("http://server/api/vcs/diff", { signal: controller.signal })
    input.pending[0]!.resolve()
    await reading
    expect(input.queue.inflight()).toBe(0)
    controller.abort()
    expect(input.pending[0]!.signal.aborted).toBe(true)
  })

  test("a burst that drains promptly is not thrashing", async () => {
    const input = setup({ stallMs: 5 })
    const responses = Array.from({ length: 12 }, (_, index) => input.queue.fetch(`http://server/api/${index}`))
    await input.settle()
    expect(input.queue.queued()).toBe(10)
    // Drain two at a time before the stall threshold elapses.
    for (let round = 0; round < 6; round++) {
      input.pending.splice(0).forEach((item) => item.resolve())
      await input.settle()
    }
    await Promise.all(responses)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(input.logs).toEqual([])
  })

  test("logs what is in flight and queued once per burst after requests stall", async () => {
    const input = setup({ stallMs: 5 })
    const requests = [input.queue.fetch("http://server/api/worktree?location[directory]=%2Fa")]
    input.tick(50)
    requests.push(input.queue.fetch("http://server/api/worktree?location[directory]=%2Fb"))
    input.tick(50)
    requests.push(input.queue.fetch("http://server/api/worktree?location[directory]=%2Fc"))
    input.tick(100)
    requests.push(input.queue.fetch("http://server/api/info"))
    expect(input.logs).toEqual([])
    input.tick(2_000)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(input.logs).toEqual([
      {
        message: "server thrashing detected",
        data: {
          limit: 2,
          inflight: [
            { method: "GET", url: "http://server/api/worktree?location[directory]=%2Fa", ms: 2_200 },
            { method: "GET", url: "http://server/api/worktree?location[directory]=%2Fb", ms: 2_150 },
          ],
          queued: [
            { method: "GET", url: "http://server/api/worktree?location[directory]=%2Fc", ms: 2_100 },
            { method: "GET", url: "http://server/api/info", ms: 2_000 },
          ],
        },
      },
    ])
    // Still stalled within the rate limit: no repeat.
    input.tick(2_000)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(input.logs).toHaveLength(1)
    input.tick(10_000)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(input.logs).toHaveLength(2)
    input.pending.splice(0).forEach((item) => item.resolve())
    await input.settle()
    input.pending.splice(0).forEach((item) => item.resolve())
    await Promise.all(requests)
  })
})
