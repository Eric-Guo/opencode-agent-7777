import type { OpenCodeEvent, SessionInfo as Session } from "@opencode/client/promise"
import { sameDirectory } from "@opencode/util/path"
import { batch } from "solid-js"
import { reconcile } from "solid-js/store"
import type { ConnectionOwner } from "@/providers/connect/owner"
import type { OpenCodeEventStream } from "@/runtime/server/client-compact"
import type { OpencodeClient } from "@/runtime/server/directory-client-compact"
import { sessionDirectory } from "@/session/directory"
import { sameModel } from "@/providers/models/models"
import { syncModelSelection, type ModelSelectorState } from "@/providers/models/selection"
import {
  currentDirectory,
  currentDraft,
  currentLocalAgent,
  currentRuntime,
  setState,
  state,
} from "@/runtime/server/session-store-compact"
import { bounded } from "@/runtime/server/operation"
import { abort } from "@opencode/util/abort"
import { createLoadState, transitionLoad } from "@/runtime/server/load-machine"
import { clearReadError, reportReadError } from "@/runtime/server/read-errors"
import { connectedModelOptions, loadProviderCatalog } from "./providers"

// Active-session refresh admission and model selection stay local to the embedded app.

let machine = createLoadState()
let observation: AbortController | undefined
let releaseOwner: (() => void) | undefined
const errorOwner = {}
const activation = () => currentRuntime() ?? currentDraft()
type Activation = NonNullable<ReturnType<typeof activation>>
type RefreshResult = Awaited<ReturnType<ConnectionOwner["refresh"]>>

function loadActiveCatalog(runtime: Activation, directory: string, signal: AbortSignal) {
  const location = { directory }
  return Promise.all([
    bounded((signal) => loadProviderCatalog(runtime.api, runtime.data, directory, signal), { signal }),
    // Agent defaults are optional; an unavailable agent catalog must not disable the model picker.
    bounded(() => runtime.data.location.agent.sync(location).then(() => runtime.data.location.agent.list(location)), {
      signal,
    }).catch(() => undefined),
  ])
}

function applyCatalog([catalog, agents]: Awaited<ReturnType<typeof loadActiveCatalog>>, preservePreferences = false) {
  batch(() => {
    setState(
      "agentModels",
      reconcile(
        Object.fromEntries(
          (agents ?? []).flatMap((agent) =>
            agent.model
              ? [
                  [
                    agent.id,
                    { providerID: agent.model.providerID, modelID: agent.model.id, variant: agent.model.variant },
                  ],
                ]
              : [],
          ),
        ),
      ),
    )
    syncModelSelection(catalog, { preservePreferences })
  })
}

export function refreshModels(activeClient: OpencodeClient | undefined, session: Session | undefined) {
  const runtime = activation()
  const directory = session ? sessionDirectory(session) : currentDirectory()
  if (!activeClient || !directory || !runtime || runtime.api !== activeClient) return Promise.resolve()
  machine = transitionLoad(machine, { type: "started" })
  const attempt = machine.attempt
  abort(observation)
  const controller = new AbortController()
  observation = controller
  const signal = AbortSignal.any([runtime.signal, controller.signal])
  const retire = () => {
    if (machine.attempt !== attempt) return
    machine = transitionLoad(machine, { type: "disposed" })
    clearReadError(errorOwner)
  }
  releaseOwner?.()
  runtime.signal.addEventListener("abort", retire, { once: true })
  releaseOwner = () => runtime.signal.removeEventListener("abort", retire)
  clearReadError(errorOwner)
  const current = () =>
    machine.status === "loading" &&
    machine.attempt === attempt &&
    activation() === runtime &&
    state.session?.id === session?.id
  setState("modelStatus", "loading")
  return loadActiveCatalog(runtime, directory, signal)
    .then((catalog) => {
      if (!current()) return
      batch(() => {
        applyCatalog(catalog)
        machine = transitionLoad(machine, { type: "succeeded", attempt })
        setState("modelStatus", "ready")
      })
    })
    .catch((error) => {
      if (!current()) return
      machine = transitionLoad(machine, { type: "failed", attempt, error })
      setState("modelStatus", "failed")
      reportReadError(errorOwner, error, () => {
        void refreshModels(activeClient, session)
      })
    })
}

const connectionReads = new WeakMap<
  Activation,
  { directory: string; running: boolean; pending: boolean; result: Promise<RefreshResult> }
>()

function refreshConnectionCatalog(runtime: Activation, directory: string, applicable: () => boolean) {
  if (!applicable()) return Promise.resolve<RefreshResult>("retired")
  const active = connectionReads.get(runtime)
  if (active?.directory === directory) {
    // A credential write or event during a read can invalidate its snapshot.
    // Run one follow-up for everything received during the current round.
    active.pending ||= active.running
    return active.result
  }
  const read = {
    directory,
    running: false,
    pending: false,
    result: Promise.resolve()
      .then(async (): Promise<RefreshResult> => {
        const location = { directory }
        const { integration, provider, model } = runtime.data.location
        let outcome: RefreshResult = "retired"
        while (applicable()) {
          read.running = true
          read.pending = false
          integration.invalidate(location)
          provider.invalidate(location)
          model.invalidate(location)
          const [catalog, integrations] = await Promise.allSettled([
            loadActiveCatalog(runtime, directory, runtime.signal),
            bounded(() => integration.sync(location), { signal: runtime.signal }),
          ])
          if (!applicable()) return "retired"
          if (catalog.status === "fulfilled") applyCatalog(catalog.value, true)
          outcome = catalog.status === "fulfilled" && integrations.status === "fulfilled" ? "ready" : "failed"
          if (!read.pending) break
        }
        return outcome
      })
      .finally(() => {
        if (connectionReads.get(runtime) === read) connectionReads.delete(runtime)
      }),
  }
  connectionReads.set(runtime, read)
  return read.result
}

export function refreshMissingModels(event: OpenCodeEvent) {
  if (state.models.length || state.modelStatus !== "ready") return
  const owner = activation()
  const directory = currentDirectory()
  if (!owner || !directory || !refreshesConnectionCatalog(event, directory)) return
  void refreshConnectionCatalog(owner, directory, () => !owner.signal.aborted && activation() === owner)
}

function refreshesConnectionCatalog(event: OpenCodeEvent, directory: string) {
  if ("location" in event && event.location?.directory && !sameDirectory(event.location.directory, directory))
    return false
  switch (event.type) {
    case "provider.updated":
    case "model.updated":
    case "integration.updated":
    case "integration.connection.switched":
    case "credential.updated":
    case "credential.switched":
    case "server.connected":
      return true
    default:
      return false
  }
}

export function captureConnectionOwner(input: {
  composer: () => unknown
  selection: () => ModelSelectorState
  events: OpenCodeEventStream
}): ConnectionOwner | undefined {
  const runtime = activation()
  const directory = currentDirectory()
  if (!runtime || !directory || runtime.signal.aborted) return
  const composer = input.composer()
  const selection = input.selection()
  const agent = currentLocalAgent()
  const applicable = () => !runtime.signal.aborted && activation() === runtime && currentDirectory() === directory
  let retired = false
  const current = () => {
    retired ||=
      !applicable() || input.composer() !== composer || input.selection() !== selection || currentLocalAgent() !== agent
    return !retired
  }
  const refresh = async () => {
    // A write may have committed during dismissal or an agent change. Keep the
    // live catalog fresh while withholding dialog results from the retired owner.
    const result = await refreshConnectionCatalog(runtime, directory, applicable)
    return current() ? result : "retired"
  }
  const candidates = (integrationID: string) =>
    current() ? connectedModelOptions(runtime.data, directory, integrationID, selection.list()) : []
  return {
    api: runtime.api,
    data: runtime.data,
    directory,
    signal: runtime.signal,
    current,
    refresh,
    candidates,
    select(integrationID, key) {
      const item = candidates(integrationID).find((option) => sameModel(option, key))
      if (!item) return false
      selection.set({ providerID: item.providerID, modelID: item.modelID }, { recent: true })
      return true
    },
    observe() {
      if (!current()) return () => {}
      let timer: ReturnType<typeof setTimeout> | undefined
      const unlisten = input.events.listen((event) => {
        if (!current() || !refreshesConnectionCatalog(event, directory) || timer !== undefined) return
        timer = setTimeout(() => {
          timer = undefined
          if (current()) void refresh()
        }, 40)
      })
      const stop = () => {
        clearTimeout(timer)
        unlisten()
        runtime.signal.removeEventListener("abort", stop)
      }
      runtime.signal.addEventListener("abort", stop, { once: true })
      return stop
    },
  }
}
