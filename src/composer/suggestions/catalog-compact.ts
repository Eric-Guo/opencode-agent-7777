import { recentSessionDescription } from "@/home/sessions/records"
import { rankSessionTitle, sessionQueryID, type SessionCandidate } from "../session-match"
import type { ComposerSuggestion } from "../types"

export function sessionSuggestions(
  query: string,
  sessions: readonly SessionCandidate[],
  locale: string,
): ComposerSuggestion[] {
  const exact = sessionQueryID(query)
  // Nexus lists by last activity, so a stable rank sort preserves recency within each group.
  return sessions
    .flatMap((session) => {
      const label = session.title.trim() || session.id
      const rank = session.id === exact ? -1 : rankSessionTitle(label, query)
      return rank === undefined ? [] : [{ session, label, rank }]
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 5)
    .map(({ session, label }) => ({
      id: `session:${session.id}`,
      kind: "session",
      label,
      description: "time" in session ? recentSessionDescription(session, locale) : session.id,
      mention: { type: "session", id: session.id, content: `@${label}`, start: 0, end: 0 },
    }))
}
