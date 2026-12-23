import { operation } from "./operations"

const encoder = new TextEncoder()
const chunkSize = 48000
type Reply = { id: number; ack?: number; busy?: boolean; text: string; status: number; last: boolean; event: boolean }
type Pending = {
  id?: number
  capacity: number
  bytes: number
  dispatch(): void
  receive(frame: Reply): void
  fail(reason: Error): void
  ack?: (offset: number) => void
}

// Only one upload may await byte acknowledgements. A single-frame Stop
// needs no upload buffer and can use the host's reserved worker immediately.
export function channel(post: (message: string) => void) {
  const pending = new Set<Pending>()
  const waiting = new Set<Pending>()
  const active = new Set<Pending>()
  let serial = 0
  let closed = false
  let uploads = Promise.resolve()

  function dispatch() {
    if (closed) return
    for (const task of waiting) {
      if (active.size >= task.capacity) continue
      waiting.delete(task)
      active.add(task)
      task.dispatch()
    }
  }

  function request(input: { op: string; body?: unknown; item?: string; session?: string }, signal?: AbortSignal): Promise<Response> {
    if (closed || signal?.aborted) return Promise.reject(new DOMException("Disposed", "AbortError"))
    const stop = input.op === "stop" || input.op === "stopPrompt" || input.op === "meetingRecordingStop"
    const capacity = stop ? 8 : ["send", "bootstrap", "save"].includes(input.op) ? 7 : 6
    const message = JSON.stringify(input)
    const bytes = encoder.encode(message).length
    const limit = 32 << 20
    if (bytes > limit) return Promise.reject(new Error("Payload exceeds 32 MiB"))
    const queuedBytes = [...pending].reduce((total, task) => total + (active.has(task) ? 0 : task.bytes), bytes)
    if (pending.size >= (stop ? 32 : 30) || (!stop && queuedBytes > limit))
      return Promise.resolve(Response.json({ message: "Sigma is busy. Try again shortly." }, { status: 429 }))
    return new Promise((resolve, reject) => {
      let data = ""
      let events: ReadableStreamDefaultController<Uint8Array> | undefined
      let retries = 0
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      // The transcription provider has a five-minute deadline. Never replay a timed-out call.
      const timeout = input.op === "meetingRecordingTranscribe" ? 320_000 : 55_000
      const timer = setTimeout(() => task.fail(new Error("Sigma host timed out")), timeout)
      const abort = () => task.fail(new DOMException("Disposed", "AbortError"))
      function done() {
        pending.delete(task)
        waiting.delete(task)
        active.delete(task)
        signal?.removeEventListener("abort", abort)
        clearTimeout(timer)
        clearTimeout(retryTimer)
        task.ack?.(-1)
        dispatch()
      }
      const task: Pending = {
        bytes,
        capacity,
        dispatch() {
          if (stop && message.length <= chunkSize) {
            void upload().catch(failed)
            return
          }
          uploads = uploads.then(upload).catch(failed)
        },
        fail(reason) {
          if (!pending.has(task)) return
          done()
          reject(reason)
          events?.error(reason)
          if (!closed && task.id !== undefined) post(JSON.stringify({ kind: "cancel", id: task.id }))
        },
        receive(frame) {
          if (frame.ack !== undefined) return task.ack?.(frame.ack)
          // Only the host's pre-dispatch capacity reply is safe to replay. Service errors
          // and requests whose result may have been lost still go back to the caller.
          if (frame.busy && frame.last && frame.status === 429 && !events && retries < 6) {
            task.id = undefined
            task.ack?.(-1)
            task.ack = undefined
            data = ""
            active.delete(task)
            const delay = 50 * 2 ** retries
            retries++
            retryTimer = setTimeout(() => {
              waiting.add(task)
              dispatch()
            }, delay)
            dispatch()
            return
          }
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
      // Allocate IDs in wire order. Stop can overtake a queued request without
      // making its first frame look like a replay.
      async function upload() {
        if (!active.has(task)) return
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
      pending.add(task)
      waiting.add(task)
      signal?.addEventListener("abort", abort, { once: true })
      dispatch()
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
          const call = await operation(req, directory, agent)
          const response = await request(call, req.signal)
          if (call.op !== "meetingReadFile" || !response.ok) return response
          const { base64 } = await response.json()
          const bytes = Uint8Array.fromBase64(base64)
          return new Response(bytes, { status: response.status, headers: { "content-type": "application/octet-stream" } })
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
