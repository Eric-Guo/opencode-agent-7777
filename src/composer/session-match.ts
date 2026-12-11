import { parseSessionMention } from "@opencode/util/session-mention"

// The trigger has already been removed, including the @ of a pasted @session:ses_… token.
export function sessionQueryID(query: string) {
  return parseSessionMention(query.startsWith("session:") ? "@" + query : query)?.id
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
