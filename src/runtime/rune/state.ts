import type { profile } from "./profile"

type Host = {
  server: Awaited<ReturnType<typeof profile>>["server"]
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
const submissions = new Set<Promise<unknown>>()

export function trackSubmission<T>(task: Promise<T>) {
  submissions.add(task)
  return task.finally(() => submissions.delete(task))
}

let unresolved = 0
export function unresolvedStop() {
  unresolved++
}

export async function settleSubmissions() {
  const before = unresolved
  while (submissions.size) await Promise.allSettled(submissions)
  return before === unresolved
}
