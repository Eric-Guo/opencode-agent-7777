import type { ServerInfo } from "../server/resolver-compact"

type Host = {
  server: ServerInfo
  select(id?: string, created?: boolean): void
  removed(id: string): void
  fetch: typeof fetch
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">
}

// A Chromium document owns one instance. Install before evaluating any Solid singletons.
let host: Host | undefined
export function rune() {
  return host
}

export function attach(hosted: Host) {
  if (host) throw new Error("This document is already bound")
  host = hosted
}
