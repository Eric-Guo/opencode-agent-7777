import { createSignal, type Accessor } from "solid-js"
import type { ConversationOptions, RecentChat, RecentPage } from "@/nexus/chat"
import { request, RequestError, type ChatController } from "@/nexus/controller"
import { rankSessionTitle, sessionQueryID, SESSION_ID, type SessionCandidate } from "./session-match"
import { sessionSuggestions } from "./suggestions/catalog-compact"

// The Nexus full-text search includes message bodies and cannot match title prefixes.
// Reuse the workspace's active root pages while this menu is open, including across keystrokes.
export function createSessionSearch(chat: ChatController, locale: Accessor<string>) {
  const scope = chat.s.connection?.scope
  const current = chat.s.id
  const owner = chat.selectionSignal()
  const [recent, setRecent] = createSignal<RecentChat[]>([])
  const seen = new Set<string>()
  const visited = new Set<string>()
  let cursor: string | null | undefined

  async function search(word: string, signal: AbortSignal): Promise<SessionCandidate[]> {
    if (!scope || owner.aborted) return []
    const read = AbortSignal.any([owner, signal])
    const id = sessionQueryID(word)
    if (id) {
      if (id === current) return []
      try {
        const info = await request<ConversationOptions>("/chats/" + id + "/options", scope, undefined, read)
        return info.archived || info.owned ? [] : [{ id, title: info.title }]
      } catch (error) {
        if (error instanceof RequestError && [403, 404, 410].includes(error.status)) return []
        throw error
      }
    }

    const limit = word ? 50 : 5
    let count = recent().filter((row) => rankSessionTitle(row.title.trim(), word) !== undefined).length
    while (cursor !== null && count < limit) {
      const path = cursor ? "/chats?after=" + encodeURIComponent(cursor) : "/chats"
      const page: RecentPage = await request(path, scope, undefined, read)
      read.throwIfAborted()
      const rows = page.items.filter((row) => {
        if (row.id === current || seen.has(row.id) || !SESSION_ID.test(row.id)) return false
        seen.add(row.id)
        if (rankSessionTitle(row.title.trim(), word) !== undefined) count++
        return true
      })
      cursor = page.next || null
      if (cursor && visited.has(cursor)) throw new Error("Conversation cursor did not advance")
      if (cursor) visited.add(cursor)
      setRecent((prev) => [...prev, ...rows])
    }
    return recent()
  }

  return {
    search,
    suggestions(query: string, results: readonly SessionCandidate[]) {
      // A direct lookup must supersede the list, even when the conversation is now unavailable.
      return sessionSuggestions(query, sessionQueryID(query) ? results : recent(), locale())
    },
  }
}
