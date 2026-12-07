import { batch, createRoot, createSignal } from "solid-js"
import {
  COMMIT_ACK_TIMEOUT_MS,
  createModelSelectionState,
  transitionModelSelection,
  type ModelSelectionEvent,
} from "./selection-machine"
import { DEFAULT_MODEL_CONFIG } from "@/providers/models/default-config"
import { resolveSelectedModel } from "./configured"
import { createModelsController, findModel, modelOptions, type ModelKey, type ModelOption } from "./models"
import type { ProviderListResponse } from "@/runtime/server/types"
import {
  readModelSelection,
  readSessionModelSelections,
  writeModelSelection,
  writeSessionModelSelections,
  type SessionModelSelection,
} from "@/runtime/server/persistence"
import { currentDirectory, currentLocalAgent, setState, state } from "@/runtime/server/session-store-compact"

export { resolveSelectedModel }

export type ModelLoadStatus = "loading" | "ready" | "failed"

export type ModelSelectorState = {
  current: () => ModelOption | undefined
  list: () => ModelOption[]
  recent: () => ModelOption[]
  cycle: (direction: 1 | -1) => void
  set: (model: ModelKey | undefined, options?: { recent?: boolean }) => void
  visible: (model: ModelKey) => boolean
  setVisibility: (model: ModelKey, visible: boolean) => void
  setProviderVisibility: (providerID: string, visible: boolean) => void
  trackSessionCommit: (selection: SessionModelSelection) => () => void
  variant: {
    current: () => string | undefined
    list: () => string[]
    set: (value: string | undefined) => void
    cycle: () => void
  }
}

const models = createRoot(() => createModelsController(() => state.models))
const [selectionState, setSelectionState] = createSignal(createModelSelectionState(readSessionModelSelections()))
const timers = new Map<string, ReturnType<typeof setTimeout>>()
function dispatch(event: ModelSelectionEvent) {
  const previous = selectionState()
  const next = transitionModelSelection(previous, event)
  if (next === previous) return
  setSelectionState(next)
  const before = previous.entries[event.key]
  const after = next.entries[event.key]
  if (before?.choice !== after?.choice) {
    writeSessionModelSelections(
      Object.fromEntries(Object.entries(next.entries).map(([key, entry]) => [key, entry?.choice])),
    )
  }
  if (after?.status === "awaiting-ack" && before?.status === "awaiting-ack" && after.attempt === before.attempt) return
  clearTimeout(timers.get(event.key))
  timers.delete(event.key)
  if (after?.status === "awaiting-ack")
    timers.set(
      event.key,
      setTimeout(() => {
        dispatch({ type: "cancelled", key: event.key, attempt: after.attempt })
      }, COMMIT_ACK_TIMEOUT_MS),
    )
}

function scope() {
  const directory = currentDirectory()
  if (!directory) return
  return JSON.stringify([state.server?.url ?? "", directory, state.session?.id ?? "", currentLocalAgent()])
}

function writeChoice(key: string, value: SessionModelSelection | undefined) {
  // Whole values avoid mutating snapshots retained by an in-flight submission.
  dispatch({ type: "edited", key, choice: value && { model: { ...value.model }, variant: value.variant } })
}

function durable() {
  const session = state.session
  if (session?.agent && session.agent !== currentLocalAgent()) return
  const model = session?.model
  if (!model) return
  return { model: { providerID: model.providerID, modelID: model.id }, variant: model.variant ?? null }
}

// Retire only the acknowledged submission; newer draft choices remain local.
export function reconcileModelSelection() {
  const key = scope()
  if (key && state.session?.agent === currentLocalAgent()) dispatch({ type: "reconciled", key, durable: durable() })
}

export function syncModelSelection(catalog: ProviderListResponse, options?: { preservePreferences?: boolean }) {
  const available = modelOptions(catalog)
  const current = options?.preservePreferences ? findModel(available, state.selectedModel) : undefined
  const selected = resolveSelectedModel(
    available,
    catalog.default,
    current ?? readModelSelection(),
    DEFAULT_MODEL_CONFIG.defaultSelection ?? undefined,
  )
  batch(() => {
    setState("models", available)
    setState("selectedModel", selected)
    if (!options?.preservePreferences) models.compact()
  })
  if (!options?.preservePreferences) {
    if (selected) writeModelSelection(selected)
    reconcileModelSelection()
  }
}

// Shared local choices outlive individual composers. The adapter owns preference writes and acknowledgements.
export const localModelSelection = {
  models,
  draft: {
    current() {
      const key = scope()
      return key ? selectionState().entries[key]?.choice : undefined
    },
    set(value: SessionModelSelection | undefined) {
      const key = scope()
      if (key) writeChoice(key, value)
    },
  },
  durable,
  fallback: {
    current: () => state.selectedModel,
    set(model: ModelKey | undefined) {
      setState("selectedModel", model)
      writeModelSelection(model)
    },
  },
  trackSessionCommit(value: SessionModelSelection) {
    const key = scope()
    if (!key) return () => {}
    const expected = { model: { ...value.model }, variant: value.variant }
    dispatch({ type: "tracked", key, expected })
    const attempt = selectionState().attempt
    reconcileModelSelection()
    return () => {
      dispatch({ type: "cancelled", key, attempt })
    }
  },
}
