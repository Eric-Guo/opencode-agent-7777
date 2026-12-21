import { rune } from "@/runtime/rune/state"
import { createEffect } from "solid-js"
import { render } from "solid-js/web"
import { AppBaseProviders, AppInterface } from "@/app"
import { SET_DOCUMENT_TITLE } from "@/constants/session"
import { isAgent7777Enabled } from "@/runtime/platform/platform-bridge"
import { currentLocalAgent } from "@/runtime/server/session-store-compact"

function Root() {
  createEffect(() => {
    if (!SET_DOCUMENT_TITLE) return
    document.title = currentLocalAgent()
  })
  return (
    <AppBaseProviders>
      <AppInterface />
    </AppBaseProviders>
  )
}

export function mount() {
  const agentRoot = document.getElementById("oc-agent")
  if (!(agentRoot instanceof HTMLElement)) {
    if (rune()) throw new Error("Missing Sigma application root")
    return
  }
  const electronOnly = import.meta.env.VITE_OPENCODE_7777_ACTIVATE_IN_ELECTRON_ONLY !== "false"
  if (rune() || isAgent7777Enabled(navigator.userAgent, electronOnly)) render(() => <Root />, agentRoot)
}

// The Rune entry owns mounting so it can check for disposal after loading this module.
if (!rune()) mount()
