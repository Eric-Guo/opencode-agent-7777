import { createSignal, onCleanup, type Signal } from "solid-js"
import { sessionTokens } from "@/composer/session-match"
import type { ConversationOptions } from "@/nexus/chat"
import { listenConversationMetadata } from "@/nexus/conversation-metadata"
import { request } from "@/nexus/controller"
import { transitionSessionReferenceLookup, type SessionReferenceLookupState } from "./session-reference-lookup-machine"

export function conversationReferences(text: string) {
  // Leave fenced examples and Markdown link destinations alone.
  const prose = text.replace(/^`{3,}[^\n]*[\s\S]*?(?:^`{3,}[^\n]*$|(?![\s\S]))/gm, "").replace(/\]\([^)]*\)/g, "]")
  return [...new Set(sessionTokens(prose).map((token) => token.id))]
}

// The shared renderer recognizes OpenCode IDs. Keep the original Nexus text available for copy and quote.
export function referenceAtPointer(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof Element)) return
  const button = target.closest<HTMLElement>("button[data-session-reference]")
  if (button) return button.dataset.sessionId
  if (
    target.closest("a, button, pre") ||
    !target.closest('[data-slot="user-message-text"], [data-slot="text-part-body"]')
  )
    return
  const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY)
  if (!caret || !(caret.offsetNode instanceof Text) || !target.contains(caret.offsetNode)) return
  const token = sessionTokens(caret.offsetNode.data).find(
    (part) => part.start <= caret.offset && caret.offset <= part.end,
  )
  return token?.id
}

export function createSessionReferenceLookup(scope: string, signal: AbortSignal) {
  const entries = new Map<string, Signal<SessionReferenceLookupState>>()
  const dispatch = (id: string, event: Parameters<typeof transitionSessionReferenceLookup>[1]) => {
    if (signal.aborted) return
    entries.get(id)?.[1]((current) => transitionSessionReferenceLookup(current, event))
  }
  onCleanup(
    listenConversationMetadata((change) => {
      if (change.scope === scope) dispatch(change.id, change)
    }),
  )
  let pending = Promise.resolve()

  function title(id: string) {
    let entry = entries.get(id)
    if (!entry && !signal.aborted) {
      entry = createSignal<SessionReferenceLookupState>({ status: "loading" })
      entries.set(id, entry)
      // Logs can contain many unrelated UUIDs. Serialize discovery and cancel it with the transcript.
      pending = pending.then(async () => {
        if (signal.aborted || entries.get(id)?.[0]().status !== "loading") return
        try {
          const result = await request<ConversationOptions>(
            "/chats/" + encodeURIComponent(id) + "/options",
            scope,
            undefined,
            signal,
          )
          if (result.archived) unavailable(id)
          else dispatch(id, { type: "resolved", title: result.title || id })
        } catch {
          // A run, task or unreadable conversation remains plain text.
          unavailable(id)
        }
      })
    }
    const state = entry?.[0]()
    return state?.status === "ready" ? state.title : undefined
  }

  function unavailable(id: string) {
    dispatch(id, { type: "unavailable" })
  }

  return { title, unavailable, signal }
}
