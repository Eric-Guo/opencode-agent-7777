import type { ModelInfo, ProviderInfo } from "@opencode/client/promise"
import type { Data } from "@opencode/client/solid"
import type { DataProvider } from "@opencode/session-ui/context"
import type { ComponentProps } from "solid-js"
import { unwrap } from "solid-js/store"
import type { OpencodeClient } from "@/runtime/server/directory-client-compact"
import type { ModelOption } from "@/providers/models/models"

export { popularProviders } from "./order"

type CatalogIndex = ReadonlyMap<
  string,
  {
    readonly provider: Readonly<ProviderInfo>
    readonly models: Readonly<Record<string, Readonly<ModelInfo>>>
    readonly firstModelID?: string
  }
>
type TimelineProviderCatalog = NonNullable<ComponentProps<typeof DataProvider>["data"]["provider"]>

const emptyProviders: readonly ProviderInfo[] = []
const emptyModels: readonly ModelInfo[] = []
const catalogs = new WeakMap<readonly ProviderInfo[], WeakMap<readonly ModelInfo[], CatalogIndex>>()

export function indexProviderCatalog(providers: readonly ProviderInfo[], models: readonly ModelInfo[]): CatalogIndex {
  // Shared location resources replace whole lists. Track the reads at the caller and
  // keep the index independent of Solid's store proxies.
  const providerList = unwrap(providers)
  const modelList = unwrap(models)
  const cached = catalogs.get(providerList) ?? new WeakMap<readonly ModelInfo[], CatalogIndex>()
  const previous = cached.get(modelList)
  if (previous) return previous

  const index = new Map(
    providerList.map((provider) => {
      const byID: Record<string, ModelInfo> = Object.create(null)
      return [provider.id, { provider, models: byID, firstModelID: undefined as string | undefined }]
    }),
  )
  for (const model of modelList) {
    const entry = index.get(model.providerID)
    if (!entry || model.status === "deprecated") continue
    entry.firstModelID ??= model.id
    entry.models[model.id] = model
  }
  cached.set(modelList, index)
  catalogs.set(providerList, cached)
  return index
}

export function readProviderCatalog(data: Data, directory: string) {
  const location = { directory }
  return indexProviderCatalog(
    data.location.provider.list(location) ?? emptyProviders,
    data.location.model.list(location) ?? emptyModels,
  )
}

export function modelOptions(catalog: CatalogIndex): ModelOption[] {
  return [...catalog.values()]
    .filter(({ provider }) => provider.activation !== "disabled")
    .flatMap(({ provider: { id, canonical, integrationID, name: providerName }, models }) =>
      Object.values(models).map((model): ModelOption => {
        const name = model.name.replace("(latest)", "").trim()
        const cost = model.cost.find((item) => item.tier === undefined) ?? model.cost[0]
        return {
          id: model.id,
          providerID: id,
          modelID: model.id,
          api: { id: model.modelID },
          name,
          provider: { id, canonical, integrationID, name: providerName },
          providerName,
          latest: model.name.includes("(latest)"),
          capabilities: structuredClone(model.capabilities),
          limit: { ...model.limit },
          cost: {
            input: cost?.input ?? 0,
            output: cost?.output ?? 0,
            cache: { read: cost?.cache.read ?? 0, write: cost?.cache.write ?? 0 },
          },
          variants: structuredClone(
            Object.fromEntries(model.variants.map((variant) => [variant.id, variant.settings ?? {}])),
          ),
        }
      }),
    )
    .sort((a, b) => a.providerName.localeCompare(b.providerName) || a.name.localeCompare(b.name))
}

export function timelineProviderCatalog(catalog: CatalogIndex): TimelineProviderCatalog {
  const all: TimelineProviderCatalog["all"] = new Map()
  const defaults: Array<[string, string]> = []
  const connected: string[] = []
  for (const [id, { provider, models, firstModelID }] of catalog) {
    all.set(id, { models: Object.fromEntries(Object.values(models).map(({ id, name }) => [id, { name }])) })
    if (firstModelID === undefined) continue
    defaults.push([id, firstModelID])
    if (provider.activation !== "disabled") connected.push(id)
  }
  return { all, default: Object.fromEntries(defaults), connected }
}

// The compact catalog omits the raw enabled flag. Check both catalogs using
// the provider and catalog model IDs, including Console workspace providers.
export function connectedModelOptions(data: Data, directory: string, integrationID: string, options: ModelOption[]) {
  const location = { directory }
  const providers = new Set(
    data.location.provider
      .list(location)
      ?.flatMap((provider) =>
        provider.activation !== "disabled" &&
        (provider.id === integrationID || provider.integrationID === integrationID)
          ? [provider.id]
          : [],
      ),
  )
  const models = new Map<string, Set<string>>()
  for (const model of data.location.model.list(location) ?? []) {
    if (!providers.has(model.providerID) || !model.enabled || model.status === "deprecated") continue
    const entries = models.get(model.providerID) ?? new Set<string>()
    entries.add(model.id)
    models.set(model.providerID, entries)
  }
  return options.filter((option) => models.get(option.providerID)?.has(option.modelID))
}

// Directory catalog reads do not own active-session state or model selection.
export async function loadProviderCatalog(
  client: Pick<OpencodeClient, "model">,
  data: Data,
  directory: string,
  signal?: AbortSignal,
) {
  const location = { directory }
  const defaultModel = await client.model.default({ location }, { signal })
  signal?.throwIfAborted()
  await Promise.all([data.location.provider.sync(location), data.location.model.sync(location)])
  return {
    options: modelOptions(readProviderCatalog(data, directory)),
    // Keep the server's configured default ahead of the first available model.
    default: defaultModel.data ? { [defaultModel.data.providerID]: defaultModel.data.id } : {},
  }
}
