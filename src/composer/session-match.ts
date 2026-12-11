import type { RecentChat } from "@/nexus/chat"

export type SessionCandidate = RecentChat | Pick<RecentChat, "id" | "title">

// Nexus public IDs also identify runs and tasks. Only explicit tokens become editor mentions.
const uuid = /[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/
export const SESSION_ID = new RegExp(`^${uuid.source}$`, "i")
const reference = new RegExp(`(?<![\\w/@:-])(@session:)?(${uuid.source})(?![\\w/-])`, "gi")

export function sessionTokens(text: string) {
  return Array.from(text.matchAll(reference), (match) => ({
    id: match[2].toLowerCase(),
    explicit: !!match[1],
    content: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }))
}

// The editor has already removed the leading @.
export function sessionQueryID(query: string) {
  const id = query.replace(/^session:/i, "")
  if (SESSION_ID.test(id)) return id.toLowerCase()
}

// Each word must start a consecutive title word. A final space asks for another word.
export function rankSessionTitle(title: string, query: string) {
  if (!query) return 0
  const label = title.toLowerCase()
  const search = query.toLowerCase()
  if (label === search) return 0
  const words = label.split(/\s+/)
  const prefixes = search.split(" ")
  const start = words.findIndex((_, i) => prefixes.every((prefix, j) => words[i + j]?.startsWith(prefix)))
  if (start >= 0) return start === 0 ? 1 : 2
}
