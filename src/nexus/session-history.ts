import type { TurnPage } from "@cybros/agent"
import { HISTORY_DIALOG_LIMIT } from "../constants/session"
import { projectTurn, type ChatTurn } from "./chat"

export function latestDialogs(turns: ChatTurn[]) {
  const first = turns.filter((turn) => turn.prompt !== null).at(-HISTORY_DIALOG_LIMIT)
  return first ? turns.slice(turns.indexOf(first)) : turns
}

export const HISTORY_PAGE_SIZE = 36

// Nexus returns the first position even on a short page.
export function olderTurnCursor(page: TurnPage, before?: number) {
  const cursor = page.before_position
  if (page.items.length === HISTORY_PAGE_SIZE && cursor !== null && (before === undefined || cursor < before))
    return cursor
}

export async function loadTurns(page: (before?: number) => Promise<TurnPage>, parentID?: string) {
  const rows = new Map<string, ChatTurn>()
  let before: number | undefined
  let more: number | undefined
  do {
    const result = await page(before)
    for (const turn of result.items) rows.set(turn.public_id, projectTurn(turn, parentID))
    more = olderTurnCursor(result, before)
    if (more === undefined) break
    before = more
  } while (Array.from(rows.values()).filter((row) => row.prompt !== null).length < HISTORY_DIALOG_LIMIT)
  const turns = latestDialogs(Array.from(rows.values()).sort((a, b) => a.position - b.position))
  return { turns, hasOlder: more !== undefined || turns.length < rows.size }
}
