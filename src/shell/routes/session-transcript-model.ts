import { createEffect, createMemo, onCleanup } from "solid-js"
import { createChatController, type ChatController } from "@/nexus/controller"
import { timeline } from "@/nexus/timeline"

export function sessionTranscriptTarget(
  chat: ChatController,
  id: string,
  child?: boolean,
  ancestors: readonly string[] = [],
) {
  const { connection, id: parentID, accessDenied } = chat.s
  const signal = chat.selectionSignal()
  if (
    !connection ||
    (child && !parentID) ||
    !id ||
    parentID === id ||
    ancestors.includes(id) ||
    accessDenied ||
    signal.aborted
  )
    return
  return {
    parent: chat,
    connection,
    id,
    parentID: child ? parentID : undefined,
    signal,
    ancestors: parentID ? [...ancestors, parentID] : [...ancestors],
  }
}

export function createSessionTranscriptModel(
  target: NonNullable<ReturnType<typeof sessionTranscriptTarget>>,
  close: VoidFunction,
  unavailable?: VoidFunction,
) {
  const chat = createChatController()
  chat.observeTranscript(target.connection, target.id, target.parentID)
  const dispose = () => chat.close()
  target.signal.addEventListener("abort", dispose, { once: true })
  onCleanup(() => {
    target.signal.removeEventListener("abort", dispose)
    dispose()
  })
  createEffect(() => {
    if (target.parent.s.accessDenied) {
      dispose()
      close()
    } else if (chat.s.accessDenied) unavailable?.()
  })
  const document = createMemo(() => timeline(chat.s.id, chat.s.snapshot, chat.s.live, chat.s.connection))
  return { chat, document }
}
