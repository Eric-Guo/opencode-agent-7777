import { Option, Schema } from "effect"
import { persisted, storageGet, storageSet } from "@/runtime/persistence/storage"
import { PromptHistoryState } from "../schema"
import type { ComposerHistory } from "../types"
import { cloneHistoryEntry, limitHistoryEntries, prependHistoryEntry } from "./entry"

export const PROMPT_HISTORY_KEY = "opencode.7777.prompt.history"
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(PromptHistoryState))

export function createComposerHistory(
  key = PROMPT_HISTORY_KEY,
  storage: Pick<Storage, "getItem" | "setItem"> = { getItem: storageGet, setItem: storageSet },
): ComposerHistory {
  const read = () => {
    try {
      const decoded = decode(storage.getItem(key))
      return Option.isSome(decoded) ? limitHistoryEntries(decoded.value.entries) : []
    } catch {
      return []
    }
  }
  const [store, setStore] = persisted({
    read: () => ({ entries: read() }),
    write(value) {
      try {
        storage.setItem(key, JSON.stringify(value))
      } catch {
        // Storage may be full or unavailable; recall remains usable for this page's lifetime.
      }
    },
  })
  return {
    hasEntries: (mode) => mode === "normal" && store.entries.length > 0,
    // Clone at the editor boundary: a Solid draft may mutate nested attachment references in place.
    entries(mode) {
      if (mode !== "normal") return []
      return store.entries.map((entry) => {
        const { prompt, cards } = cloneHistoryEntry(entry)
        return { prompt, ...(cards && { metadata: cards }) }
      })
    },
    add(prompt, mode, cards) {
      if (mode !== "normal") return
      const entries = prependHistoryEntry(store.entries, prompt, cards)
      if (entries === store.entries) return
      setStore("entries", entries)
    },
  }
}
