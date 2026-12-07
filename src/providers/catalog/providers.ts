import type { Data } from "@opencode/client/solid"
import type { OpencodeClient } from "@/runtime/server/directory-client-compact"
import { normalizeProviderList } from "@/runtime/server/global-sync/utils"
import type { ModelOption } from "@/providers/models/models"

export { popularProviders } from "./order"

// Reads the current directory snapshot without starting a sync. The picker and the transcript
// share the normalized catalog even when they observe it at different times.
export function readProviderCatalog(data: Data, directory: string) {
  const location = { directory }
  return normalizeProviderList(data.location.provider.list(location) ?? [], data.location.model.list(location) ?? [])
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
    ...readProviderCatalog(data, directory),
    // Keep the server's configured default ahead of the first available model.
    default: defaultModel.data ? { [defaultModel.data.providerID]: defaultModel.data.id } : {},
  }
}
