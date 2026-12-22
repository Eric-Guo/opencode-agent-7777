import { channel } from "./runtime/rune/channel"
import { profile } from "./runtime/rune/profile"
import { attach, settleSubmissions } from "./runtime/rune/state"

function port() {
  return (window as Window & { opencode?: { postMessage(value: string): void } }).opencode
}

let disposed = false

async function start() {
  if (
    import.meta.env.MODE !== "rune" ||
    window !== window.top ||
    !/^http:\/\/127\.0\.0\.1:\d+\/index\.html#[a-f0-9]{32}$/.test(location.href)
  )
    throw new Error("Missing trusted host")
  // Rune installs the message bridge when Chromium reports the document ready.
  for (let i = 0; i < 200 && !port()?.postMessage; i++) await new Promise((next) => setTimeout(next, 50))
  const embed = port()
  if (!embed?.postMessage) throw new Error("No embed")
  const host = channel((value) => embed.postMessage(value))
  const receive = (event: Event) => {
    if (!(event instanceof CustomEvent) || !event.detail) return
    const frame = event.detail
    if (frame.kind === "recover") {
      document.body.inert = false
      return
    }
    if (frame.kind === "flush") {
      document.body.inert = true
      void ready.then(async (config) => {
        const settled = await settleSubmissions()
        // Persist recovery even when departure must pause for explicit review.
        const saved = (await config.flush()) && settled
        if (!saved) document.body.inert = false
        if (saved) document.getElementById("sigma-save-error")?.remove()
        embed.postMessage(JSON.stringify({ kind: "flushed", saved, attempt: frame.attempt }))
      })
      return
    }
    if (frame.kind === "deleted") {
      void ready.then(async (config) => {
        config.removed(frame.session)
        const { sessionRemoved } = await import("./home/sessions/switcher-compact")
        sessionRemoved(frame.session)
      })
      return
    }
    host.receive(frame)
  }
  window.addEventListener("opencode:message", receive)
  window.addEventListener(
    "pagehide",
    () => {
      disposed = true
      window.removeEventListener("opencode:message", receive)
      host.close()
    },
    { once: true },
  )
  const ready = profile(host, () => {
    if (document.getElementById("sigma-save-error")) return
    const warning = document.createElement("div")
    warning.id = "sigma-save-error"
    warning.role = "alert"
    warning.textContent =
      "Draft not saved. Copy your changes. If storage is full, remove large attachments or clear an unused draft, then retry."
    document.body.prepend(warning)
  })
  const config = await ready
  if (disposed) return
  attach(config)
  embed.postMessage(JSON.stringify({ kind: "attached" }))
  const { mount } = await import("./entry")
  if (disposed) return
  mount()
  embed.postMessage(JSON.stringify({ kind: "started" }))
}

void start().catch(() => {
  if (disposed) return
  port()?.postMessage(JSON.stringify({ kind: "failed" }))
  document.body.textContent = "SigmaAgents could not connect. Reopen this tab or continue in Electron."
})
