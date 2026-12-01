import { expect, test } from "bun:test"
import { OpenCode, type SkillListOutput } from "@opencode/client/promise"
import { boundedReadClient } from "./read-client"

const location = { directory: "/fixture" }
const client = OpenCode.make({ baseUrl: "http://fixture.local" })

test.each(["owner", "caller"] as const)("checks %s cancellation after the underlying read resolves", async (source) => {
  const owner = new AbortController()
  const caller = new AbortController()
  const decoded = Promise.withResolvers<SkillListOutput>()
  const reads = boundedReadClient({ ...client, skill: { ...client.skill, list: () => decoded.promise } }, owner.signal)
  const result = reads.skill.list({ location }, { signal: caller.signal })
  const reason = new Error("read retired")
  decoded.resolve({ location, data: [] })
  queueMicrotask(() => (source === "owner" ? owner : caller).abort(reason))
  await expect(result).rejects.toBe(reason)
})

test("cancelling during body decoding preserves the owner's next read and request headers", async () => {
  const decoding = Promise.withResolvers<void>()
  const body = Promise.withResolvers<string>()
  const received: Request[] = []
  const api = OpenCode.make({
    baseUrl: "http://fixture.local",
    fetch: (async (input, init) => {
      received.push(new Request(input, init))
      if (received.length > 1) return Response.json({ location, data: [] })
      return new Response(
        new ReadableStream({
          async pull(controller) {
            decoding.resolve()
            controller.enqueue(new TextEncoder().encode(await body.promise))
            controller.close()
          },
        }),
        { headers: { "Content-Type": "application/json" } },
      )
    }) as typeof fetch,
  })
  const owner = new AbortController()
  const caller = new AbortController()
  const reads = boundedReadClient(api, owner.signal)
  const result = reads.skill.list({ location }, { signal: caller.signal, headers: { "x-read-test": "one" } })
  await decoding.promise
  caller.abort()
  await expect(result).rejects.toBe(caller.signal.reason)
  expect(received[0].signal.aborted).toBe(true)
  expect(received[0].headers.get("x-read-test")).toBe("one")
  expect(await reads.skill.list({ location })).toEqual({ location, data: [] })
  body.resolve(JSON.stringify({ location, data: [] }))
  expect(received).toHaveLength(2)
})
