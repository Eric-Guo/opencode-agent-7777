import { operation } from "./operations"

const encoder = new TextEncoder()
type Reply = { id: number; ack?: number; text: string; status: number; last: boolean; event: boolean }
type Pending = {
  receive(frame: Reply): void
  fail(reason: Error): void
  ack?: (offset: number) => void
}

// A single upload at a time fits the embed's bounded outbound queue. Requests may
// overlap after the last part, including one long-lived server event stream.
export function channel(post: (message: string) => void) {
  const pending = new Map<number, Pending>()
  let serial = 0
  let closed = false
  let uploads = Promise.resolve()

  function request(input: { op: string; body?: unknown }, signal?: AbortSignal): Promise<Response> {
    if (closed || signal?.aborted) return Promise.reject(new DOMException("Disposed", "AbortError"))
    const limit = input.op === "stop" ? 8 : 7
    if (pending.size >= limit) return Promise.resolve(Response.json({ error: "Sigma is busy" }, { status: 429 }))
    const id = ++serial
    const message = JSON.stringify(input)
    if (encoder.encode(message).length > 32 << 20) return Promise.reject(new Error("Payload exceeds 32 MiB"))
    return new Promise((resolve, reject) => {
      let data = ""
      let events: ReadableStreamDefaultController<Uint8Array> | undefined
      const timer = setTimeout(() => task.fail(new Error("Sigma host timed out")), 55000)
      const abort = () => task.fail(new DOMException("Disposed", "AbortError"))
      function done() {
        pending.delete(id)
        signal?.removeEventListener("abort", abort)
        clearTimeout(timer)
        task.ack?.(-1)
      }
      const task: Pending = {
        fail(reason) {
          if (!pending.has(id)) return
          done()
          reject(reason)
          events?.error(reason)
          if (!closed) post(JSON.stringify({ kind: "cancel", id }))
        },
        receive(frame) {
          if (frame.ack !== undefined) return task.ack?.(frame.ack)
          // A rejected late chunk must not concatenate an error with a partial result.
          if (frame.status >= 400) data = ""
          data += frame.text
          if (!frame.last) return
          if (frame.event) {
            if (!events) {
              clearTimeout(timer)
              const stream = new ReadableStream<Uint8Array>(
                {
                  start(controller) {
                    events = controller
                  },
                  cancel() {
                    events = undefined
                    abort()
                  },
                },
                { highWaterMark: 256 },
              )
              resolve(new Response(stream, { headers: { "content-type": "text/event-stream" } }))
            }
            if (events?.desiredSize === 0) return task.fail(new Error("Event backlog requires resync"))
            events?.enqueue(encoder.encode(data + "\n"))
            data = ""
            return
          }
          done()
          if (events) return events.close()
          resolve(new Response(data || null, { status: frame.status, headers: { "content-type": "application/json" } }))
        },
      }
      pending.set(id, task)
      signal?.addEventListener("abort", abort, { once: true })
      uploads = uploads
        .then(async () => {
          let offset = 0
          for (let start = 0; start < message.length && pending.has(id); ) {
            let end = Math.min(message.length, start + 48000)
            if (/[\uD800-\uDBFF]/.test(message[end - 1]!)) end--
            const text = message.slice(start, end)
            const last = end === message.length
            const ack = last
              ? undefined
              : new Promise<number>((resolve) => {
                  task.ack = resolve
                })
            post(JSON.stringify({ kind: "part", id, text, offset, last }))
            offset += encoder.encode(text).length
            if (ack && (await ack) !== offset) return task.fail(new Error("Upload interrupted"))
            task.ack = undefined
            start = end
          }
        })
        .catch(() => task.fail(new Error("Sigma transport unavailable")))
    })
  }

  return {
    request,
    receive(frame: Reply) {
      pending.get(frame.id)?.receive(frame)
    },
    transport(directory: string): typeof fetch {
      return Object.assign(
        async (resource: RequestInfo | URL, init?: RequestInit) => {
          const req = new Request(resource, init)
          return request(await operation(req, directory), req.signal)
        },
        { preconnect: () => {} },
      )
    },
    close() {
      closed = true
      for (const task of pending.values()) task.fail(new DOMException("Disposed", "AbortError"))
    },
  }
}
