import { comparablePathKey } from "@opencode/util/path"
import type { QuestionState } from "./question-machine"
import type { RequestKey } from "./reply-machine"

type Snapshot = Pick<QuestionState, "tab" | "answers">
export type QuestionDraftHandle = { initial?: Snapshot; save: (snapshot: Snapshot) => void }
type Entry = { scope: string; request: RequestKey; snapshot: Snapshot }
const MAX_DRAFTS = 100

export function questionScope(server: string | undefined, directory: string | undefined) {
  if (server && directory !== undefined) return JSON.stringify([server, comparablePathKey(directory)])
}

export function createQuestionDraftCache() {
  const entries = new Map<string, Entry>()
  const cacheKey = (scope: string | undefined, request: RequestKey) =>
    JSON.stringify([scope, request.sessionID, request.id])

  return {
    open(scope: string | undefined, { sessionID, id }: RequestKey): QuestionDraftHandle | undefined {
      if (scope === undefined) return
      const request = { sessionID, id }
      const key = cacheKey(scope, request)
      return {
        initial: entries.get(key)?.snapshot,
        save(snapshot) {
          entries.delete(key)
          entries.set(key, { scope, request, snapshot })
          // A closed directory might never publish another pending-form list.
          if (entries.size > MAX_DRAFTS) entries.delete(entries.keys().next().value!)
        },
      }
    },
    forget(scope: string | undefined, request: RequestKey) {
      entries.delete(cacheKey(scope, request))
    },
    retain(scope: string | undefined, groups: Record<string, readonly RequestKey[] | undefined>) {
      for (const [key, { scope: savedScope, request }] of entries) {
        if (savedScope === scope && !groups[request.sessionID]?.some((form) => form.id === request.id))
          entries.delete(key)
      }
    },
  }
}
