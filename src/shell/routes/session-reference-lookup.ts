import { createSignal } from "solid-js"
import type { ConversationOptions } from "@/nexus/chat"
import { request } from "@/nexus/controller"

// Nexus uses UUIDs for conversations, runs and tasks. Only a readable conversation can supply a title.
const reference = /(?<![\w/@:-])(?:@session:)?([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})(?![\w/-])/gi

export function conversationReferences(text: string) {
  // Leave fenced examples and Markdown link destinations alone.
  const prose = text.replace(/^`{3,}[^\n]*[\s\S]*?(?:^`{3,}[^\n]*$|(?![\s\S]))/gm, "").replace(/\]\([^)]*\)/g, "]")
  return [...new Set(Array.from(prose.matchAll(reference), (match) => match[1].toLowerCase()))]
}

export function createSessionReferenceLookup(scope: string, signal: AbortSignal) {
  const entries = new Map<string, () => string | undefined>()
  let pending = Promise.resolve()
  return (id: string) => {
    let entry = entries.get(id)
    if (!entry && !signal.aborted) {
      const [title, setTitle] = createSignal<string>()
      entry = title
      entries.set(id, title)
      // Logs can contain many unrelated UUIDs. Serialize discovery and cancel it with the transcript.
      pending = pending.then(async () => {
        if (signal.aborted) return
        try {
          const result = await request<ConversationOptions>(
            "/chats/" + encodeURIComponent(id) + "/options",
            scope,
            undefined,
            signal,
          )
          if (!signal.aborted && !result.archived) setTitle(result.title || id)
        } catch {
          // A run, task or unreadable conversation remains plain text.
        }
      })
    }
    return entry?.()
  }
}
