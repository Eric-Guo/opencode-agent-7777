import { afterEach, beforeEach, expect, jest, test } from "bun:test"
import type { ModelInfo, OpenCodeEvent, ProviderInfo, SessionInfo } from "@opencode/client/promise"
import { createSignal } from "solid-js"
import { createPromptModelSelection } from "@/composer/selection"
import { DEFAULT_MODEL_CONFIG } from "@/providers/models/default-config"
import { readModelConfig, readModelSelection } from "@/runtime/server/persistence"
import { browserSuite } from "@/runtime/server/runtime.test-fixture"
import { setSessionClient, setSessionDraft, setState, state } from "@/runtime/server/session-store-compact"
import type { OpencodeClient } from "@/runtime/server/client-compact"
import { captureConnectionOwner, refreshModels } from "./loader-compact"

const directory = "/repo"
const location = { directory }
const original = Object.freeze({ providerID: "existing", modelID: "old" })
const consoleModel = Object.freeze({ providerID: "console-workspace-a", modelID: "shared" })
const consoleOther = Object.freeze({ providerID: "console-workspace-a", modelID: "other" })

function provider(id: string, fields?: Partial<ProviderInfo>): ProviderInfo {
  return { id, name: id, package: "fixture", activation: "enabled", ...fields }
}

function model(providerID: string, id: string, fields?: Partial<ModelInfo>): ModelInfo {
  return {
    id,
    modelID: `api-${id}`,
    providerID,
    name: id,
    variants: [{ id: "high" }],
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    limit: { context: 20_000, output: 10_000 },
    time: { released: 1 },
    cost: [],
    status: "active",
    enabled: true,
    ...fields,
  }
}

const session = (id: string): SessionInfo => ({
  id,
  agent: "fixture-agent",
  projectID: "project",
  location,
  title: id,
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
})

function fixture(id: string | undefined) {
  const active = id ? session(id) : undefined
  const source = {
    providers: [provider("existing")],
    models: [model("existing", "old")],
    wait: Promise.resolve(),
    fail: false,
  }
  const calls: string[] = []
  const listeners = new Set<(event: OpenCodeEvent) => void>()
  const read = (route: string, data: unknown) => {
    calls.push(route)
    return { location, data }
  }
  const client = {
    session: {},
    model: {
      default: async () => read("default", source.models[0] ?? null),
      list: async () => {
        const result = read("models", source.models)
        await source.wait
        if (source.fail) throw new Error("Catalog unavailable")
        return result
      },
    },
    provider: { list: async () => read("providers", source.providers) },
    integration: { list: async () => read("integrations", []) },
    agent: { list: async () => read("agents", []) },
  } as unknown as OpencodeClient
  const attach = (record = active) => (record ? setSessionClient(client, record) : setSessionDraft(client, directory))
  attach()
  const selection = createPromptModelSelection()
  const [composer, setComposer] = createSignal({})
  const capture = () =>
    captureConnectionOwner({
      composer,
      selection: () => selection,
      events: {
        listen(handler) {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
    })!
  return {
    attach,
    capture,
    selection,
    source,
    setComposer,
    calls,
    listeners,
    load: () => refreshModels(client, active),
    emit: (type: OpenCodeEvent["type"], directory?: string) =>
      listeners.forEach((handler) =>
        handler({ type, data: {}, location: directory && { directory } } as OpenCodeEvent),
      ),
  }
}

const flush = async () => {
  for (let index = 0; index < 150; index++) await Promise.resolve()
}

browserSuite(import.meta.path, () => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  beforeEach(() => {
    const values = new Map<string, string>()
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
      },
    })
    setState({ models: [], selectedModel: undefined, agentModels: {}, modelStatus: "loading", error: "" })
  })
  afterEach(() => {
    jest.useRealTimers()
    setSessionClient(undefined)
    setState({ session: undefined, server: undefined, models: [], selectedModel: undefined, modelStatus: "loading" })
    if (storage) Object.defineProperty(globalThis, "localStorage", storage)
    else delete (globalThis as { localStorage?: Storage }).localStorage
  })

  test.each(["session", undefined])("refreshes cached catalogs and selects explicitly in activation %s", async (id) => {
    const f = fixture(id)
    await f.load()
    const owner = f.capture()
    await owner.data.location.integration.sync(location)
    f.selection.set(original)
    f.selection.variant.set("high")
    const defaults = JSON.stringify(DEFAULT_MODEL_CONFIG)
    const config = structuredClone(readModelConfig())
    f.source.providers = [
      ...f.source.providers,
      provider(consoleModel.providerID, { integrationID: "opencode" }),
      provider("console-workspace-b", { integrationID: "opencode" }),
      provider("opencode"),
      provider("disabled-provider", { activation: "disabled", integrationID: "opencode" }),
      provider("unrelated"),
    ]
    f.source.models = [
      ...f.source.models,
      model(consoleModel.providerID, consoleModel.modelID),
      model(consoleOther.providerID, consoleOther.modelID),
      model("console-workspace-b", "shared", { enabled: false }),
      model("console-workspace-b", "deprecated", { status: "deprecated" }),
      model("opencode", "direct"),
      model("disabled-provider", "shared"),
      model("unrelated", "shared"),
    ]
    const results = await Promise.all([owner.refresh(), owner.refresh(), owner.refresh()])
    expect(results).toEqual(["ready", "ready", "ready"])
    expect(f.calls.filter((route) => route === "models")).toHaveLength(2)
    expect(f.calls.filter((route) => route === "providers")).toHaveLength(2)
    expect(f.calls.filter((route) => route === "integrations")).toHaveLength(2)
    expect(owner.candidates("opencode").map(({ providerID, modelID }) => [providerID, modelID])).toEqual([
      ["console-workspace-a", "other"],
      ["console-workspace-a", "shared"],
      ["opencode", "direct"],
    ])
    expect(readModelConfig()).toEqual(config)
    expect(f.selection.current()?.id).toBe("old")
    expect(f.selection.variant.current()).toBe("high")
    expect(readModelSelection()).toEqual({ providerID: "existing", modelID: "old" })
    f.selection.setProviderVisibility(consoleModel.providerID, false)
    const hidden = structuredClone(readModelConfig())
    expect(f.selection.visible(consoleModel)).toBe(false)
    expect(await owner.refresh()).toBe("ready")
    expect(readModelConfig()).toEqual(hidden)
    expect(owner.select("opencode", { providerID: "console-workspace-b", modelID: "shared" })).toBe(false)
    expect(owner.select("opencode", { providerID: consoleModel.providerID, modelID: "api-shared" })).toBe(false)
    expect(owner.select("opencode", consoleModel)).toBe(true)
    expect(f.selection.current()?.id).toBe("shared")
    expect(f.selection.visible(consoleOther)).toBe(false)
    expect(f.selection.visible(consoleModel)).toBe(true)
    expect(f.selection.recent()[0]).toMatchObject({ providerID: "console-workspace-a", modelID: "shared" })
    expect(JSON.stringify(DEFAULT_MODEL_CONFIG)).toBe(defaults)
    expect(original).toEqual({ providerID: "existing", modelID: "old" })
  })

  test("ignores results and model choices after A → B → A, even with the same client and composer", async () => {
    const f = fixture("A")
    await f.load()
    const owner = f.capture()
    owner.observe()
    const held = Promise.withResolvers<void>()
    f.source.wait = held.promise
    const late = owner.refresh()
    await flush()
    f.attach(session("B"))
    f.attach(session("A"))
    f.source.wait = Promise.resolve()
    f.source.providers = [provider("returned")]
    f.source.models = [model("returned", "new")]
    await f.load()
    held.resolve()
    expect(await late).toBe("retired")
    expect(owner.select("existing", original)).toBe(false)
    expect(owner.current()).toBe(false)
    expect(owner.signal.aborted).toBe(true)
    expect(f.listeners.size).toBe(0)
    expect(state.models.map((item) => item.providerID)).toEqual(["returned"])
  })

  test("keeps a ready picker on read failure, then retries and notices delayed catalog events", async () => {
    jest.useFakeTimers()
    const f = fixture("session-events")
    await f.load()
    const owner = f.capture()
    const stop = owner.observe()
    f.source.fail = true
    expect(await owner.refresh()).toBe("failed")
    expect(state.modelStatus).toBe("ready")
    expect(state.models.map((item) => item.providerID)).toEqual(["existing"])
    expect(state.error).toBe("")
    f.source.fail = false
    expect(await owner.refresh()).toBe("ready")
    expect(owner.candidates("opencode")).toEqual([])
    const before = f.calls.length
    f.emit("provider.updated", "/elsewhere")
    jest.advanceTimersByTime(60)
    await flush()
    expect(f.calls).toHaveLength(before)
    f.source.providers = [...f.source.providers, provider("opencode")]
    f.source.models = [...f.source.models, model("opencode", "delayed")]
    f.emit("provider.updated", "/repo/")
    f.emit("model.updated", directory)
    f.emit("server.connected")
    jest.advanceTimersByTime(60)
    await flush()
    expect(f.calls.slice(before).toSorted()).toEqual(["default", "integrations", "models", "providers"])
    expect(owner.candidates("opencode")[0]).toMatchObject({ providerID: "opencode", modelID: "delayed" })
    stop()
    expect(f.listeners.size).toBe(0)
  })

  test("coalesces changes during an in-flight read into one follow-up", async () => {
    const f = fixture(undefined)
    await f.load()
    const owner = f.capture()
    const held = Promise.withResolvers<void>()
    f.source.wait = held.promise
    const previous = owner.refresh()
    await flush()
    f.source.providers = [...f.source.providers, provider("opencode")]
    f.source.models = [...f.source.models, model("opencode", "new")]
    const next = [owner.refresh(), owner.refresh()]
    held.resolve()
    expect(await Promise.all([previous, ...next])).toEqual(["ready", "ready", "ready"])
    expect(f.calls.filter((route) => route === "models")).toHaveLength(3)
    expect(owner.candidates("opencode")[0]).toMatchObject({ providerID: "opencode", modelID: "new" })
  })

  test("hydrates an empty picker without persisting a fallback and falls back after model removal", async () => {
    const f = fixture(undefined)
    f.source.models = []
    await f.load()
    expect(state.modelStatus).toBe("ready")
    expect(state.models).toEqual([])
    const owner = f.capture()
    f.source.providers = [...f.source.providers, provider("opencode")]
    f.source.models = [model("existing", "old"), model("opencode", "new")]
    expect(await owner.refresh()).toBe("ready")
    expect(f.selection.current()?.id).toBe("old")
    expect(readModelSelection()).toBeUndefined()
    expect(owner.select("opencode", { providerID: "opencode", modelID: "new" })).toBe(true)
    f.source.models = [model("existing", "old")]
    expect(await owner.refresh()).toBe("ready")
    expect(f.selection.current()?.id).toBe("old")
    expect(readModelSelection()).toEqual({ providerID: "opencode", modelID: "new" })
  })

  test("a late save refreshes the live draft after its composer owner retires", async () => {
    const f = fixture(undefined)
    await f.load()
    const owner = f.capture()
    f.setComposer({})
    f.source.providers = [...f.source.providers, provider("opencode")]
    f.source.models = [...f.source.models, model("opencode", "new")]
    expect(owner.current()).toBe(false)
    expect(await owner.refresh()).toBe("retired")
    expect(owner.candidates("opencode")).toEqual([])
    expect(f.capture().candidates("opencode")[0]).toMatchObject({ providerID: "opencode", modelID: "new" })
  })

  test("changing the active agent retires selection while the session stays attached", async () => {
    const f = fixture("agent-change")
    await f.load()
    const owner = f.capture()
    expect(owner.candidates("existing")).toHaveLength(1)
    setState("server", { url: "http://fixture.test", localAgent: "next", welcomeText: "", suggestedQuestions: [] })
    expect(owner.signal.aborted).toBe(false)
    expect(owner.select("existing", original)).toBe(false)
    setState("server", "localAgent", "fixture-agent")
    expect(owner.current()).toBe(false)
    expect(f.selection.recent()).toEqual([])
  })
})
