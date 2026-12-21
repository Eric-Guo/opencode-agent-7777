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

// The composer clears its draft optimistically. A document must keep the
// admission receipt (or the restored draft) alive through a departure flush.
const submissions = new Set<Promise<void>>()

export function trackSubmission(task: Promise<void>) {
  submissions.add(task)
  return task.finally(() => submissions.delete(task))
}

export async function settleSubmissions() {
  while (submissions.size) await Promise.allSettled(submissions)
}
