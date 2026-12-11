import type { DataProvider } from "@opencode/session-ui/context"
import type { ComponentProps } from "solid-js"
import type { ChatTurn } from "@/nexus/chat"

type TimelineProviderCatalog = NonNullable<ComponentProps<typeof DataProvider>["data"]["provider"]>

export function timelineProviderCatalog(turns: readonly ChatTurn[]): TimelineProviderCatalog {
  const all: TimelineProviderCatalog["all"] = new Map()
  for (const { model } of turns) {
    if (!model?.providerID || !model.id) continue
    const { providerID, id } = model
    let provider = all.get(providerID)
    if (!provider) {
      provider = { models: Object.create(null) }
      all.set(providerID, provider)
    }
    // The Nexus member catalog only lists available routes. Recorded turns can still name older routes.
    provider.models[id] ??= { name: `${providerID}/${id}` }
  }
  return { all, default: {}, connected: [] }
}
