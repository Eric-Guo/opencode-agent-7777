import { expect, mock, test } from "bun:test"
import { OpenCode } from "@opencode/client/promise"
import { createAttachmentDestination } from "./destination"

function destination(send: (url: URL, init: RequestInit) => Promise<Response>) {
  const client = OpenCode.make({
    baseUrl: "http://meeting.test",
    fetch: Object.assign(
      (resource: RequestInfo | URL, init?: RequestInit) =>
        send(new URL(resource instanceof Request ? resource.url : resource), init ?? {}),
      { preconnect() {} },
    ),
  })
  return createAttachmentDestination({ client, directory: "/meeting" })
}

const audio = () => new File([new Uint8Array([0, 255, 0])], "notes.mp3", { type: "audio/mpeg" })
const info = () => Response.json({ paths: { tmp: "/server/tmp" } })

test("writes the original audio File to the captured workspace and returns the server's path", async () => {
  const file = audio()
  const { signal } = new AbortController()
  const requests: string[] = []
  const target = destination(async (url, init) => {
    requests.push(url.pathname)
    expect(init.signal).toBe(signal)
    if (url.pathname === "/api/info") return info()
    expect(init.body).toBe(file)
    expect(url.searchParams.get("location[directory]")).toBe("/meeting")
    expect(url.searchParams.get("path")).toMatch(/^\/server\/tmp\/uploads\/[^/]+\/notes\.mp3$/)
    return Response.json({ data: { path: "/resolved/notes.mp3" } })
  })
  expect(await target.upload(file, signal)).toBe("/resolved/notes.mp3")
  expect(requests).toEqual(["/api/info", "/api/experimental/fs/write"])
})

test("cancelling during server lookup prevents a write even if the lookup completes", async () => {
  const lookup = Promise.withResolvers<Response>()
  const controller = new AbortController()
  const send = mock((_url: URL, init: RequestInit) => {
    expect(init.signal).toBe(controller.signal)
    return lookup.promise
  })
  const pending = destination(send).upload(audio(), controller.signal)
  controller.abort()
  lookup.resolve(info())
  await expect(pending).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(1)
})

test("cancelling during upload reaches the outstanding file write", async () => {
  const entered = Promise.withResolvers<AbortSignal>()
  const controller = new AbortController()
  const target = destination(async (url, init) => {
    if (url.pathname === "/api/info") return info()
    const signal = init.signal!
    entered.resolve(signal)
    return new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
  })
  const pending = target.upload(audio(), controller.signal)
  const signal = await entered.promise
  controller.abort()
  expect(signal.aborted).toBe(true)
  await expect(pending).rejects.toThrow()
})
