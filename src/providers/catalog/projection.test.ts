import { describe, expect, test } from "bun:test"
import type { ModelInfo, ProviderInfo } from "@opencode/client/promise"
import { createStore } from "solid-js/store"
import { indexProviderCatalog, modelOptions, timelineProviderCatalog } from "./providers"

const provider = (id: string, activation: ProviderInfo["activation"] = "auto"): ProviderInfo => ({
  id,
  name: id,
  package: `package:${id}`,
  activation,
})

function model(input: Partial<ModelInfo> = {}): ModelInfo {
  return {
    id: "configured-model",
    modelID: "api-model",
    providerID: "provider",
    name: "Model",
    capabilities: { tools: true, input: ["text", "image", "pdf"], output: ["text"] },
    variants: [{ id: "high", settings: { effort: "high" } }],
    time: { released: Date.parse("2026-01-02") },
    cost: [],
    status: "active",
    enabled: true,
    limit: { context: 1000, output: 100 },
    ...input,
  }
}

describe("provider catalog projections", () => {
  test("keeps catalog IDs separate from API IDs and preserves display metadata for each consumer", () => {
    const providers = [{ ...provider("provider"), canonical: "openai", integrationID: "opencode" }]
    const models = [
      model({
        name: "Model (latest)",
        cost: [
          { input: 9, output: 12, cache: { read: 3, write: 4 }, tier: { type: "context", size: 100 } },
          { input: 1, output: 2, cache: { read: 0.1, write: 0.2 } },
        ],
      }),
    ]
    const original = structuredClone({ providers, models })
    const catalog = indexProviderCatalog(providers, models)
    const [option] = modelOptions(catalog)
    const timeline = timelineProviderCatalog(catalog)

    expect(timeline.connected).toEqual(["provider"])
    expect(timeline.default).toEqual({ provider: "configured-model" })
    expect(timeline.all.get("provider")?.models["configured-model"]).toEqual({ name: "Model (latest)" })
    expect(option).toMatchObject({
      id: "configured-model",
      modelID: "configured-model",
      api: { id: "api-model" },
      name: "Model",
      latest: true,
      provider: { canonical: "openai", integrationID: "opencode" },
      capabilities: {
        tools: true,
        input: ["text", "image", "pdf"],
        output: ["text"],
      },
      cost: { input: 1, output: 2, cache: { read: 0.1, write: 0.2 } },
      variants: { high: { effort: "high" } },
    })
    expect(option.capabilities).not.toHaveProperty("reasoning")
    expect({ providers, models }).toEqual(original)

    // UI stores must not mutate metadata owned by the shared client resource.
    const [state, setState] = createStore({ model: option })
    setState("model", "capabilities", "input", 0, "audio")
    setState("model", "capabilities", "output", 0, "image")
    setState("model", "limit", "context", 1)
    setState("model", "variants", "high", "effort", "low")
    expect(state.model.capabilities.input).toEqual(["audio", "image", "pdf"])
    expect(state.model.capabilities.output).toEqual(["image"])
    expect({ providers, models }).toEqual(original)
    expect(modelOptions(catalog)[0]).toMatchObject({
      capabilities: original.models[0].capabilities,
      limit: original.models[0].limit,
      variants: { high: { effort: "high" } },
    })
  })

  test("keeps disabled providers' labels available to the timeline and out of the picker", () => {
    const catalog = indexProviderCatalog(
      [provider("empty"), provider("provider"), provider("disabled", "disabled"), provider("deprecated")],
      [
        model(),
        model({ providerID: "disabled", name: "Disabled model" }),
        model({ providerID: "deprecated", status: "deprecated" }),
        model({ providerID: "missing" }),
      ],
    )

    const timeline = timelineProviderCatalog(catalog)
    expect([...timeline.all.keys()]).toEqual(["empty", "provider", "disabled", "deprecated"])
    expect(timeline.connected).toEqual(["provider"])
    expect(timeline.all.get("empty")?.models).toEqual({})
    expect(timeline.all.get("deprecated")?.models).toEqual({})
    expect(timeline.all.get("disabled")?.models["configured-model"]).toEqual({ name: "Disabled model" })
    expect(modelOptions(catalog).map(({ providerID }) => providerID)).toEqual(["provider"])
  })

  test("keeps two configured models that use the same provider API model", () => {
    const catalog = indexProviderCatalog([provider("provider")], [model(), model({ id: "second" })])
    expect(modelOptions(catalog).map(({ id }) => id)).toEqual(["configured-model", "second"])
  })

  test("reuses unchanged catalog lists and invalidates when either list is replaced", () => {
    const providers = [provider("provider")]
    const models = [model()]
    const [state, setState] = createStore({ providers, models })
    const first = indexProviderCatalog(providers, models)
    expect(indexProviderCatalog(state.providers, state.models)).toBe(first)

    setState("models", [model({ name: "Updated" })])
    const updated = indexProviderCatalog(state.providers, state.models)
    expect(updated).not.toBe(first)
    expect(modelOptions(updated)[0].name).toBe("Updated")
    expect(modelOptions(first)[0].name).toBe("Model")

    setState("providers", [provider("provider", "disabled")])
    expect(modelOptions(indexProviderCatalog(state.providers, state.models))).toEqual([])
  })
})
