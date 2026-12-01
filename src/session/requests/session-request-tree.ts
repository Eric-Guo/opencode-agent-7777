import type { FormInfo, SessionInfo } from "@opencode/client/promise"

export function isRoutedForm(item: FormInfo) {
  const kind = item.metadata?.kind
  return kind === "question" || kind === "websearch.provider" || kind === "mcp-elicitation"
}

export function firstSessionRequest<T>(
  ids: ReadonlySet<string>,
  requests: Readonly<Record<string, readonly T[] | undefined>>,
  include: (item: T) => boolean = () => true,
) {
  for (const id of ids) {
    const request = requests[id]?.find(include)
    if (request !== undefined) return request
  }
}

export function sessionTreeIDs(
  sessions: readonly Pick<SessionInfo, "id" | "parentID">[],
  sessionID?: string,
): ReadonlySet<string> {
  const ids = new Set<string>()
  if (!sessionID) return ids
  const children = new Map<string, string[]>()
  for (const session of sessions) {
    if (!session.parentID) continue
    const siblings = children.get(session.parentID)
    if (siblings) siblings.push(session.id)
    else children.set(session.parentID, [session.id])
  }
  ids.add(sessionID)
  // Set iteration visits newly added children in order and skips duplicates and cycles.
  for (const id of ids) {
    for (const child of children.get(id) ?? []) ids.add(child)
  }
  return ids
}
