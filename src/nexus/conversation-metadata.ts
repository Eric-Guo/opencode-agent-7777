import type { ConversationTarget } from "./chat"

type MetadataChange = ConversationTarget & ({ type: "renamed"; title: string } | { type: "unavailable" })

// Confirmed changes in this window can overtake a reference's pending options read.
const listeners = new Set<(change: MetadataChange) => void>()

export function listenConversationMetadata(listener: (change: MetadataChange) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function publishConversationMetadata(change: MetadataChange) {
  for (const listener of listeners) listener(change)
}
