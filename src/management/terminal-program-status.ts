import type { Terminal } from "@xterm/xterm"

const priority = ["idle", "working", "done", "error", "blocked"] as const
const kinds = ["permission", "question", "auth"] as const
const segment = /^[A-Za-z0-9_.+-]{1,32}$/
const reply = "\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\"
const encoder = new TextEncoder()
const decoder = new TextDecoder("utf-8", { fatal: true })

export type ProgramStatus = {
  id: string
  state: (typeof priority)[number]
  kind?: (typeof kinds)[number]
  app?: string
  msg?: string
  title?: string
  progress?: number
}

function decodeText(value: string, max: number) {
  const bytes = atob(value)
  if (bytes.length > max) throw new Error("Status text is too long")

  const text = decoder.decode(Uint8Array.from(bytes, (char) => char.charCodeAt(0)))
  if (/[\u0000-\u001f\u007f-\u009f]/u.test(text)) throw new Error("Status text contains a control character")

  return text.replace(/[\p{Cf}\u2028\u2029]/gu, "")
}

function parse(body: string): ProgramStatus | { id: string; state: "clear" } | undefined {
  // The numeric OSC header and the two-byte terminator are outside the body.
  if (body.length > 4087 || encoder.encode(body).length > 4087) return

  const fields = new Map<string, string>()
  for (const pair of body.split(":")) {
    const separator = pair.indexOf("=")
    if (separator < 0) continue

    const key = pair.slice(0, separator).trim()
    const value = pair.slice(separator + 1).trim()
    if (key.length > 16) return
    if (!/^[a-z]+$/.test(key)) continue
    if (
      key === "id" &&
      (value.length > 128 || value.split("/").length > 8 || !value.split("/").every((part) => segment.test(part)))
    )
      return
    if (
      (key === "app" && value.length > 32) ||
      (key === "msg" && value.length > 2732) ||
      (key === "title" && value.length > 256)
    )
      return
    if (!/^[A-Za-z0-9_.,+/=-]*$/.test(value)) continue

    if (key === "msg" || key === "title") {
      try {
        fields.set(key, decodeText(value, key === "msg" ? 2048 : 192))
      } catch {
        return
      }
      continue
    }

    fields.set(key, value)
  }

  const id = fields.get("id") ?? ""
  if (fields.get("state") === "clear") return { id, state: "clear" }

  const state = priority.find((state) => state === fields.get("state"))
  if (!state) return

  const app = fields.get("app")
  const progress = fields.get("progress")
  return {
    id,
    state,
    app: app && segment.test(app) ? app : undefined,
    kind: state === "blocked" ? kinds.find((kind) => kind === fields.get("kind")) : undefined,
    msg: fields.get("msg"),
    title: fields.get("title"),
    progress:
      (state === "blocked" || state === "working") && progress && /^\d+$/.test(progress) && Number(progress) <= 100
        ? Number(progress)
        : undefined,
  }
}

export function terminalProgramStatus(
  parser: Terminal["parser"],
  options: { show(status: ProgramStatus | null): void; reply(text: string): void },
) {
  const records = new Map<string, ProgramStatus>()
  let exited = false

  function publish() {
    let selected: ProgramStatus | undefined
    for (const record of records.values()) {
      if (!selected || priority.indexOf(record.state) >= priority.indexOf(selected.state)) selected = record
    }

    if (!selected) {
      options.show(null)
      return
    }

    let id = selected.id
    let app = selected.app
    while (id && !app) {
      id = id.slice(0, Math.max(0, id.lastIndexOf("/")))
      app = records.get(id)?.app
    }

    options.show({ ...selected, app })
  }

  function remove(matches: (record: ProgramStatus) => boolean) {
    let changed = false
    for (const record of records.values()) {
      if (matches(record)) changed = records.delete(record.id) || changed
    }
    if (changed) publish()
  }

  const transient = (record: ProgramStatus) => record.state === "working" || record.state === "blocked"
  const reset = () => remove(() => true)
  parser.registerOscHandler(7501, (body) => {
    if (body === "?") {
      if (!exited) options.reply(reply)
      return true
    }

    const record = parse(body)
    if (!record) return true
    if (record.state === "clear") {
      remove((entry) => !record.id || entry.id === record.id || entry.id.startsWith(record.id + "/"))
      return true
    }

    if (exited && transient(record)) {
      // xterm can parse the last pending output block after the PTY has exited.
      remove((entry) => entry.id === record.id && transient(entry))
      return true
    }

    records.delete(record.id)
    if (records.size === 256) {
      const oldest = records.keys().next()
      if (!oldest.done) records.delete(oldest.value)
    }
    records.set(record.id, record)
    publish()
    return true
  })
  parser.registerOscHandler(133, (body) => {
    if (body.split(";", 1)[0] === "A") remove(transient)
    return false
  })
  parser.registerEscHandler({ final: "c" }, () => {
    reset()
    return false
  })

  return {
    reset,
    finish() {
      exited = true
      remove(transient)
    },
  }
}
