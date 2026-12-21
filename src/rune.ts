import { channel } from "./runtime/rune/channel"
import { profile } from "./runtime/rune/profile"
import { attach } from "./runtime/rune/state"

function port() {
  return (window as Window & { opencode?: { postMessage(value: string): void } }).opencode
}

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
    if (event instanceof CustomEvent && event.detail) host.receive(event.detail)
  }
  window.addEventListener("opencode:message", receive)
  window.addEventListener(
    "pagehide",
    () => {
      window.removeEventListener("opencode:message", receive)
      host.close()
    },
    { once: true },
  )
  attach(
    await profile(host, () => {
      if (document.getElementById("sigma-save-error")) return
      const warning = document.createElement("div")
      warning.id = "sigma-save-error"
      warning.role = "alert"
      warning.textContent = "Draft could not be saved. Copy your changes before leaving."
      document.body.prepend(warning)
    }),
  )
  await import("./entry")
}

void start().catch(() => {
  document.body.textContent = "SigmaAgents could not connect. Reopen this tab or continue in Electron."
})
