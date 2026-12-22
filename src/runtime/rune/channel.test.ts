import { expect, test } from "bun:test"
import { channel } from "./channel"
import { jobRefresh } from "./jobs"
import { operation, origin } from "./operations"

test("only named operations in the admitted project cross the port", async () => {
  const call = (path: string) => operation(new Request(origin + path), "/project")
  await expect(call("/api/session?directory=%2Fforeign")).rejects.toThrow()
  await expect(call("/api/credential")).rejects.toThrow()
  await expect(call("/api/session/ses_a%2F..%2Fcommand")).rejects.toThrow()
  expect(await call("/api/session/ses_a/message?limit=30")).toMatchObject({
    op: "history",
    session: "ses_a",
    query: [["limit", "30"]],
  })
  const targeted = new Request(origin + "/api/experimental/session/ses_a/inbox/msg_user/stop", { method: "POST" })
  expect(await operation(targeted, "/project")).toMatchObject({ op: "stopPrompt", session: "ses_a", item: "msg_user" })
  await expect(call("/api/experimental/session/ses_a/inbox/msg_user/stop")).rejects.toThrow()
  const stop = new Request(origin + "/api/session/ses_a/interrupt?resume=true", { method: "POST" })
  expect(await operation(stop, "/project")).toMatchObject({ op: "stop", session: "ses_a", query: [["resume", "true"]] })
})

test.each(["7777", "cybros-bi"])("%s restricts slash reads to its admitted scope", async (agent) => {
  const read = (path: string, method = "GET") => operation(new Request(origin + path, { method }), "/project", agent)
  const path = `/api/experimental/skill/agent/${agent}`
  expect(await read(path + "?location[directory]=%2Fproject")).toMatchObject({ op: "skills", query: [] })
  await expect(read(path + "?directory=%2Fother")).rejects.toThrow()
  await expect(read(path + "?workspaceID=other")).rejects.toThrow()
  await expect(read(path, "POST")).rejects.toThrow()
  await expect(read("/api/experimental/skill/agent/other")).rejects.toThrow()
  await expect(read("/api/skill")).rejects.toThrow()
  await expect(read("/api/command")).rejects.toThrow()
  await expect(read("/api/session/ses_active/command", "POST")).rejects.toThrow()
})

test("only the Meeting renderer maps project and workspace file operations", async () => {
  const url = origin + "/api/fs/read/reports/minutes%20draft.html?location[directory]=%2Fmeeting"
  for (const agent of ["7777", "cybros-bi"]) {
    await expect(operation(new Request(url), "/meeting", agent)).rejects.toThrow()
    await expect(operation(new Request(origin + "/api/project"), "/meeting", agent)).rejects.toThrow()
  }
  expect(await operation(new Request(url), "/meeting", "plm-meeting")).toMatchObject({
    op: "meetingReadFile",
    item: "reports/minutes draft.html",
    query: [],
  })
  await expect(operation(new Request(url), "/other", "plm-meeting")).rejects.toThrow("Outside this project")
  const select = new Request(origin + "/api/project/project-a", {
    method: "PATCH",
    body: JSON.stringify({ myTodo: { project_id: 1, work_package_id: 2, project_name: "Meeting" } }),
  })
  expect(await operation(select, "/meeting", "plm-meeting")).toMatchObject({
    op: "meetingSelectProject",
    item: "project-a",
  })
})

test("uploads serialize on byte acknowledgements, replies complete independently", async () => {
  const calls = new Map<number, string>()
  const received = Promise.withResolvers<void>()
  const port = channel((value) => {
    const part = JSON.parse(value)
    const previous = calls.get(part.id) ?? ""
    expect(part.offset).toBe(new TextEncoder().encode(previous).length)
    const text = previous + part.text
    calls.set(part.id, text)
    if (!part.last)
      port.receive({
        id: part.id,
        ack: new TextEncoder().encode(text).length,
        text: "",
        event: false,
        last: false,
        status: 0,
      })
    if (part.id === 2) received.resolve()
  })
  const body = "🐾".repeat(75000)
  const upload = port.request({ op: "save", body })
  const read = port.request({ op: "sessions" })
  await received.promise
  expect(JSON.parse(calls.get(1)!)).toEqual({ op: "save", body })
  port.receive({ id: 2, status: 200, event: false, text: "{}", last: true })
  expect(await (await read).json()).toEqual({})
  port.close()
  port.receive({ id: 1, status: 200, event: false, text: "true", last: true })
  await expect(upload).rejects.toMatchObject({ name: "AbortError" })
})

test.each([
  { op: "stop", path: "/api/session/ses_a/interrupt?resume=true" },
  { op: "stopPrompt", path: "/api/experimental/session/ses_a/inbox/msg_one/stop" },
])("$op passes a held save while queued reads keep their wire order", async ({ op, path }) => {
  const first = Promise.withResolvers<void>()
  const stop = Promise.withResolvers<void>()
  const read = Promise.withResolvers<void>()
  const frames: { id: number; offset: number; text: string; last: boolean }[] = []
  const port = channel((value) => {
    const frame = JSON.parse(value)
    frames.push(frame)
    if (frames.length === 1) return first.resolve()
    if (frame.id === 2) return stop.resolve()
    if (frame.id === 3) return read.resolve()
    if (!frame.last) ack(frame.offset + new TextEncoder().encode(frame.text).length)
  })
  function ack(bytes: number) {
    port.receive({ id: 1, ack: bytes, status: 0, text: "", event: false, last: false })
  }
  const body = "草🐾".repeat(50000)
  const saved = port.request({ op: "save", body })
  await first.promise
  const queued = port.request({ op: "sessions" })
  const interrupt = port.transport("/project")(origin + path, { method: "POST" })
  await stop.promise
  expect(frames.map((f) => f.id)).toEqual([1, 2])
  expect(JSON.parse(frames[1]!.text)).toMatchObject({ op, session: "ses_a" })
  port.receive({ id: 2, status: 200, event: false, text: "{}", last: true })
  expect((await interrupt).ok).toBe(true)

  ack(new TextEncoder().encode(frames[0]!.text).length)
  await read.promise
  expect(frames.at(-1)?.id).toBe(3)
  expect(frames.filter((f) => f.id === 2)).toHaveLength(1)
  expect(
    JSON.parse(
      frames
        .filter((f) => f.id === 1)
        .map((f) => f.text)
        .join(""),
    ),
  ).toEqual({ op: "save", body })
  port.receive({ id: 3, status: 200, event: false, text: "[]", last: true })
  port.receive({ id: 1, status: 200, event: false, text: "{}", last: true })
  expect((await queued).ok).toBe(true)
  expect((await saved).ok).toBe(true)
  port.close()
})

test("cancelling an unsent request does not cancel a Stop that passed it", async () => {
  const first = Promise.withResolvers<void>()
  const sent: { kind: string; id: number }[] = []
  const port = channel((value) => {
    sent.push(JSON.parse(value))
    first.resolve()
  })
  const save = port.request({ op: "save", body: "a".repeat(50000) })
  await first.promise
  const controller = new AbortController()
  const read = port.request({ op: "sessions" }, controller.signal)
  const stop = port.request({ op: "stop" })
  controller.abort()
  await expect(read).rejects.toMatchObject({ name: "AbortError" })
  expect(sent.map((frame) => [frame.kind, frame.id])).toEqual([
    ["part", 1],
    ["part", 2],
  ])
  port.receive({ id: 2, status: 200, event: false, text: "{}", last: true })
  expect((await stop).ok).toBe(true)
  port.close()
  await expect(save).rejects.toMatchObject({ name: "AbortError" })
})

test("catalog reads wait for capacity and leave a slot for Stop", async () => {
  const sent: number[] = []
  const firstBatch = Promise.withResolvers<void>()
  const nextBatch = Promise.withResolvers<void>()
  const port = channel((value) => {
    sent.push(JSON.parse(value).id)
    if (sent.length === 6) firstBatch.resolve()
    if (sent.length === 9) nextBatch.resolve()
  })
  const calls = Array.from({ length: 8 }, () => port.request({ op: "models" }))
  await firstBatch.promise
  const stop = port.request({ op: "stop" })
  expect(sent).toEqual([1, 2, 3, 4, 5, 6, 7])
  const reply = (id: number) => port.receive({ id, status: 200, event: false, text: "{}", last: true })
  for (const id of [7, 1, 2]) reply(id)
  await nextBatch.promise
  for (const id of [3, 4, 5, 6, 8, 9]) reply(id)
  expect((await Promise.all([...calls, stop])).every((response) => response.ok)).toBe(true)
  port.close()
})

test("only a bridge capacity rejection is replayed", async () => {
  const first = Promise.withResolvers<void>()
  const replay = Promise.withResolvers<void>()
  const parts: { id: number; text: string }[] = []
  const port = channel((value) => {
    parts.push(JSON.parse(value))
    if (parts.length === 1) first.resolve()
    if (parts.length === 2) replay.resolve()
  })
  const result = port.request({ op: "models" })
  await first.promise
  port.receive({ id: 1, status: 429, busy: true, event: false, text: "{}", last: true })
  await replay.promise
  expect(parts[1]).toMatchObject({ id: 2, text: parts[0]!.text })
  port.receive({ id: 2, status: 429, event: false, text: '{"message":"Rate limited"}', last: true })
  const response = await result
  expect(response.status).toBe(429)
  expect(await response.json()).toEqual({ message: "Rate limited" })
  port.close()
})

test("a burst behind the 128th event keeps its order and disposal rejects late writes", async () => {
  const sent = Promise.withResolvers<void>()
  const port = channel(() => sent.resolve())
  const ready = port.request({ op: "stream" })
  await sent.promise
  for (let i = 1; i <= 129; i++) {
    port.receive({ id: 1, status: 200, event: true, text: "data: " + i + "\n", last: true })
  }
  const reader = (await ready).body!.getReader()
  for (let i = 1; i <= 129; i++) {
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: " + i + "\n\n")
  }
  port.close()
  await expect(port.request({ op: "save", body: {} })).rejects.toMatchObject({ name: "AbortError" })
})

test("a held Job survives overlapping refreshes, an inconclusive list and late completion", async () => {
  const reads: ReturnType<typeof Promise.withResolvers<string[]>>[] = []
  const observed: string[][] = []
  const task = jobRefresh(
    () => {
      const read = Promise.withResolvers<string[]>()
      reads.push(read)
      return read.promise
    },
    (rows) => observed.push(rows),
    () => {},
  )
  task.refresh()
  task.refresh()
  task.refresh()
  expect(reads).toHaveLength(1)
  reads[0]!.resolve(["held"])
  await Bun.sleep(0)
  expect(reads).toHaveLength(2)
  reads[1]!.reject(new Error("unavailable"))
  await Bun.sleep(0)
  task.refresh()
  task.close()
  reads[2]!.resolve([])
  await Bun.sleep(0)
  expect(observed).toEqual([["held"]])
})
