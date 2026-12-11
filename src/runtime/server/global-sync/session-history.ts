import { HISTORY_DIALOG_LIMIT } from "@/constants/session"
import { projectTimelineHistory } from "@/session/timeline/controller-projection"
import type { createSessionData } from "../data"

export function createSessionHistory(sessionID: string, source: ReturnType<typeof createSessionData>) {
  const sessions = source.data.session
  const needsOlderDialogs = () => {
    if (!sessions.message.more(sessionID)) return false
    const revertMessageID = sessions.get(sessionID)?.revert?.messageID
    return projectTimelineHistory(source.messages(), revertMessageID).dialogCount < HISTORY_DIALOG_LIMIT
  }

  async function read(signal: AbortSignal) {
    const started = source.revision()
    const pages = AbortSignal.any([signal, source.historyPageSignal()])
    await Promise.all([sessions.pending.sync(sessionID), sessions.message.sync(sessionID)])
    signal.throwIfAborted()
    source.acknowledgePending(started)
    while (!pages.aborted && needsOlderDialogs()) {
      await sessions.message.loadMore(sessionID, { signal: pages })
      signal.throwIfAborted()
    }
  }

  return { needsOlderDialogs, read }
}
