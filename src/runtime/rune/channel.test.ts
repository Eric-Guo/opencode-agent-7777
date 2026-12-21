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
  const stop = new Request(origin + "/api/session/ses_a/interrupt?resume=true", { method: "POST" })
  expect(await operation(stop, "/project")).toMatchObject({ op: "stop", session: "ses_a", query: [["resume", "true"]] })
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

test("Stop passes a held save while queued reads keep their wire order", async () => {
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
  const interrupt = port.transport("/project")(origin + "/api/session/ses_a/interrupt?resume=true", { method: "POST" })
  await stop.promise
  expect(frames.map((f) => f.id)).toEqual([1, 2])
  expect(JSON.parse(frames[1]!.text)).toMatchObject({ op: "stop", session: "ses_a" })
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
