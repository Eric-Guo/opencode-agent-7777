import { expect, test } from "bun:test"
import { createDesktopBridge } from "./desktop"

test("the desktop bridge closes its loopback listener once and rejects subsequent requests", async () => {
  const bridge = await createDesktopBridge(() => ({}))
  try {
    const response = await bridge(new Request("http://renderer.invalid/not-a-route"))
    expect(response.status).toBe(404)
    await response.text()
  } finally {
    const first = bridge.dispose()
    expect(bridge.dispose()).toBe(first)
    await first
  }
  await expect(bridge(new Request("http://renderer.invalid/not-a-route"))).rejects.toThrow()
})

test("only an explicit main-process relay can discover Nexus without Basic credentials", async () => {
  const { nexusService } = await import("./native")
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (request.headers.has("authorization") || new URL(request.url).pathname !== "/api/experimental/nexus/extensions")
        return new Response(null, { status: 403 })
      return Response.json([])
    },
  })
  try {
    const url = server.url.origin
    expect(() => nexusService({ url, password: null })).toThrow()
    const relay = { url, password: null, managedRelay: true } as const
    for (const other of ["https://example.invalid", url + "/other", url.replace("127.0.0.1", "localhost")])
      expect(() => nexusService({ ...relay, url: other })).toThrow()
    expect(await nexusService(relay).extensions()).toEqual([])
  } finally {
    await server.stop(true)
  }
})
