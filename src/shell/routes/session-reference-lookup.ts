import { createSignal, onCleanup, type Signal } from "solid-js"
import type { ConversationOptions } from "@/nexus/chat"
import { listenConversationMetadata } from "@/nexus/conversation-metadata"
import { request } from "@/nexus/controller"
import { transitionSessionReferenceLookup, type SessionReferenceLookupState } from "./session-reference-lookup-machine"

// Nexus uses UUIDs for conversations, runs and tasks. Only a readable conversation can supply a title.
const reference = /(?<![\w/@:-])(?:@session:)?([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})(?![\w/-])/gi

export function conversationReferences(text: string) {
  // Leave fenced examples and Markdown link destinations alone.
  const prose = text.replace(/^`{3,}[^\n]*[\s\S]*?(?:^`{3,}[^\n]*$|(?![\s\S]))/gm, "").replace(/\]\([^)]*\)/g, "]")
  return [...new Set(Array.from(prose.matchAll(reference), (match) => match[1].toLowerCase()))]
}

export function createSessionReferenceLookup(scope: string, signal: AbortSignal) {
  const entries = new Map<string, Signal<SessionReferenceLookupState>>()
  const dispatch = (id: string, event: Parameters<typeof transitionSessionReferenceLookup>[1]) => {
    if (signal.aborted) return
    entries.get(id)?.[1]((current) => transitionSessionReferenceLookup(current, event))
  }
  onCleanup(
    listenConversationMetadata((change) => {
      if (change.scope === scope) dispatch(change.id, change)
    }),
  )
  let pending = Promise.resolve()

  function title(id: string) {
    let entry = entries.get(id)
    if (!entry && !signal.aborted) {
      entry = createSignal<SessionReferenceLookupState>({ status: "loading" })
      entries.set(id, entry)
      // Logs can contain many unrelated UUIDs. Serialize discovery and cancel it with the transcript.
      pending = pending.then(async () => {
        if (signal.aborted || entries.get(id)?.[0]().status !== "loading") return
        try {
          const result = await request<ConversationOptions>(
            "/chats/" + encodeURIComponent(id) + "/options",
            scope,
            undefined,
            signal,
          )
          if (result.archived) unavailable(id)
          else dispatch(id, { type: "resolved", title: result.title || id })
        } catch {
          // A run, task or unreadable conversation remains plain text.
          unavailable(id)
        }
      })
    }
    const state = entry?.[0]()
    return state?.status === "ready" ? state.title : undefined
  }

  function unavailable(id: string) {
    dispatch(id, { type: "unavailable" })
  }

  return { title, unavailable }
}
