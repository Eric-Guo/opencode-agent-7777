import { operation } from "./operations"

const encoder = new TextEncoder()
const chunkSize = 48000
type Reply = { id: number; ack?: number; text: string; status: number; last: boolean; event: boolean }
type Pending = {
  id?: number
  receive(frame: Reply): void
  fail(reason: Error): void
  ack?: (offset: number) => void
}

// Only one upload may await byte acknowledgements. A single-frame Stop
// needs no upload buffer and can use the host's reserved worker immediately.
export function channel(post: (message: string) => void) {
  const pending = new Set<Pending>()
  let serial = 0
  let closed = false
  let uploads = Promise.resolve()

  function request(input: { op: string; body?: unknown }, signal?: AbortSignal): Promise<Response> {
    if (closed || signal?.aborted) return Promise.reject(new DOMException("Disposed", "AbortError"))
    const stop = input.op === "stop" || input.op === "stopPrompt"
    const limit = stop ? 8 : 7
    if (pending.size >= limit)
      return Promise.resolve(Response.json({ message: "Sigma is busy. Try again shortly." }, { status: 429 }))
    const message = JSON.stringify(input)
    if (encoder.encode(message).length > 32 << 20) return Promise.reject(new Error("Payload exceeds 32 MiB"))
    return new Promise((resolve, reject) => {
      let data = ""
      let events: ReadableStreamDefaultController<Uint8Array> | undefined
      const timer = setTimeout(() => task.fail(new Error("Sigma host timed out")), 55000)
      const abort = () => task.fail(new DOMException("Disposed", "AbortError"))
      function done() {
        pending.delete(task)
        signal?.removeEventListener("abort", abort)
        clearTimeout(timer)
        task.ack?.(-1)
      }
      const task: Pending = {
        fail(reason) {
          if (!pending.has(task)) return
          done()
          reject(reason)
          events?.error(reason)
          if (!closed && task.id !== undefined) post(JSON.stringify({ kind: "cancel", id: task.id }))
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
      pending.add(task)
      signal?.addEventListener("abort", abort, { once: true })
      // Allocate IDs in wire order. Stop can overtake a queued request without
      // making its first frame look like a replay.
      async function upload() {
        if (!pending.has(task)) return
        const id = ++serial
        task.id = id
        let offset = 0
        for (let start = 0; start < message.length && pending.has(task); ) {
          let end = Math.min(message.length, start + chunkSize)
          if (/[\uD800-\uDBFF]/.test(message[end - 1]!)) end--
          const text = message.slice(start, end)
          const last = end === message.length
          const previous = offset
          const ack = last
            ? undefined
            : new Promise<number>((resolve) => {
                task.ack = (bytes) => {
                  if (bytes === -1 || bytes > previous) resolve(bytes)
                }
              })
          post(JSON.stringify({ kind: "part", id, text, offset, last }))
          offset += encoder.encode(text).length
          if (ack && (await ack) !== offset) return task.fail(new Error("Upload interrupted"))
          task.ack = undefined
          start = end
        }
      }
      const failed = () => task.fail(new Error("Sigma transport unavailable"))
      if (stop && message.length <= chunkSize) {
        void upload().catch(failed)
        return
      }
      uploads = uploads.then(upload).catch(failed)
    })
  }

  return {
    request,
    receive(frame: Reply) {
      for (const task of pending) {
        if (task.id !== undefined && task.id === frame.id) return task.receive(frame)
      }
    },
    transport(directory: string, agent?: string): typeof fetch {
      return Object.assign(
        async (resource: RequestInfo | URL, init?: RequestInit) => {
          const req = new Request(resource, init)
          return request(await operation(req, directory, agent), req.signal)
        },
        { preconnect: () => {} },
      )
    },
    close() {
      closed = true
      for (const task of pending) task.fail(new DOMException("Disposed", "AbortError"))
    },
  }
}
