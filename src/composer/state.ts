import { uuid } from "@opencode/util/uuid"
import { batch, createSignal } from "solid-js"
import { createStore, type SetStoreFunction, type Store } from "solid-js/store"
import type { ComposerPersistedState } from "@/composer/types"
import type { PromptAttachment, PromptCard, PromptDraft } from "./schema"
import { hasComment, readCards } from "./comment-note"
import { promptText, removePromptAttachment, replacePromptText } from "./prompt-parts"
import { attachmentFromDraft, draftAttachments, draftFromPrompt, promptFromDraft } from "./prompt"

export type { Prompt } from "@/composer/types"
export type { PromptAttachment, PromptDraft } from "./schema"

type PromptStateChange = (draft: PromptDraft) => void

export type PromptState = {
  store: [Store<ComposerPersistedState>, SetStoreFunction<ComposerPersistedState>]
  scope: () => object
  current: () => string
  attachments: () => PromptAttachment[]
  dirty: () => boolean
  capture: () => PromptDraft
  persist: () => void
  set: (value: string) => void
  addCard: (card: PromptCard) => void
  restoreCards: (cards: unknown) => void
  addAttachment: (attachment: PromptAttachment) => void
  removeAttachment: (id: string) => void
  restore: (draft?: PromptDraft, options?: { cursor?: number; temporary?: boolean }) => void
  reset: () => void
}

function cardItems(cards: unknown) {
  return readCards(cards).map((card) => ({ ...card, key: uuid() }))
}

function promptState(draft?: PromptDraft): ComposerPersistedState {
  return {
    prompt: promptFromDraft(draft),
    cursor: draft?.prompt.length ?? 0,
    retry: draft?.retry && { ...draft.retry },
    context: { items: cardItems(draft?.cards) },
  }
}

export function createPromptState(initial?: PromptDraft, onChange?: PromptStateChange): PromptState {
  const [scope, setScope] = createSignal<object>({})
  const [state, setStore] = createStore(promptState(initial))
  const store: [typeof state, typeof setStore] = [state, setStore]
  let temporary = false

  const capture = () => {
    const cards = readCards(state.context.items)
    return { ...draftFromPrompt(state.prompt), ...(cards.length ? { cards } : {}) }
  }
  // Content captures also seed forks and queue undo. Only the saved tab draft carries a retry.
  const changed = () => {
    if (!temporary) onChange?.({ ...capture(), ...(state.retry && { retry: { ...state.retry } }) })
  }
  const restore: PromptState["restore"] = (draft, options) => {
    temporary = options?.temporary ?? false
    batch(() => {
      setScope({})
      const next = promptState(draft)
      if (options?.cursor !== undefined) next.cursor = options.cursor
      setStore(next)
    })
    changed()
  }

  return {
    store,
    scope,
    current: () => promptText(state.prompt),
    attachments: () => draftAttachments(state.prompt),
    dirty: () =>
      promptText(state.prompt).trim().length > 0 ||
      draftAttachments(state.prompt).length > 0 ||
      state.context.items.some(hasComment),
    capture,
    persist: changed,
    set(value: string) {
      batch(() => {
        setStore("prompt", (parts) => replacePromptText(parts, value))
        setStore("cursor", value.length)
        setStore("retry", undefined)
      })
      changed()
    },
    addCard(card) {
      setStore("context", "items", (items) => [...items, ...cardItems([card])])
      setStore("retry", undefined)
      changed()
    },
    restoreCards(cards) {
      setStore("context", "items", cardItems(cards))
      setStore("retry", undefined)
      changed()
    },
    addAttachment(attachment: PromptAttachment) {
      setStore("prompt", (parts) => [...parts, attachmentFromDraft(attachment)])
      setStore("retry", undefined)
      changed()
    },
    removeAttachment(id: string) {
      setStore("prompt", (parts) => removePromptAttachment(parts, id))
      setStore("retry", undefined)
      changed()
    },
    restore,
    reset: () => restore(),
  }
}
