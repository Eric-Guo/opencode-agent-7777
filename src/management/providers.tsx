import { createMemo, For, Show, onMount } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import { Collapsible } from "@opencode/ui/collapsible"
import { Schema } from "effect"
import type { ModelProvider, PlatformModelProviderConfiguration, PlatformDiscoveredModel } from "@cybros/agent"
import type { NexusPlatformOperation } from "@opencode/protocol/nexus-platform"
import type { ManagementClient } from "./client"
import { ProviderConnectionForm } from "../providers/connect/form"
import { ProviderModelIcon } from "../providers/provider-icon"
import { SettingsRow } from "@/settings/row"
import { SettingsList } from "@/settings/list"
import { SettingsPanelHeader } from "@/settings/section"
import { FieldRow, JsonInput } from "./fields"

const Definition = Schema.Record(Schema.String, Schema.Json)

export function Providers(props: { client: ManagementClient; onModelSelected: () => void }) {
  const c = props.client
  const scope = c.scope()
  const target = c.chat.selectionSignal()

  const [s, set] = createStore({
    rows: [] as ModelProvider[],
    selected: "",
    adding: false,
    newId: "",
    newDefinition: {} as Schema.JsonObject,
    configuration: null as PlatformModelProviderConfiguration | null,
    definition: {} as Schema.JsonObject,
    modelDefinition: {} as Schema.JsonObject,
    model: "",
    search: "",
    modelsReady: false,
    discovered: [] as PlatformDiscoveredModel[],
    output: "",
  })

  const providers = createMemo(() => {
    const query = s.search.trim().toLowerCase()
    return s.rows.filter((row) => [row.id, row.display_name].some((name) => name?.toLowerCase().includes(query)))
  })
  const models = createMemo(() => c.chat.s.choices?.models.filter((ref) => ref.startsWith(s.selected + "/")) ?? [])
  const canSelect = () => !target.aborted && c.chat.writable() && !c.chat.s.sending && !c.chat.s.prepared
  const refreshModels = async () => {
    set("modelsReady", false)
    if (c.scope() !== scope) return
    await c.chat.refreshChoices()
    set("modelsReady", true)
  }
  const refresh = async () => {
    if (c.scope() !== scope) return
    await Promise.all([
      c.platform<ModelProvider[]>({ action: "provider.list" }).then((rows) => set("rows", rows)),
      refreshModels(),
    ])
  }
  const configurationFor = (id: string) =>
    c.platform<PlatformModelProviderConfiguration>({ action: "provider.configuration", id })
  const reviewed = () => ({ id: s.selected, expected_lock_version: s.configuration!.provider.lock_version })
  const model = () => ({ ...reviewed(), model: s.model })

  const select = async (id: string) => {
    const configuration = await configurationFor(id)

    set({
      selected: id,
      adding: false,
      configuration,
      definition: configuration.definition ?? {},
      model: "",
      modelDefinition: {},
      discovered: [],
      output: "",
    })
  }

  const refreshConfiguration = async () => {
    if (c.scope() !== scope) return
    await Promise.all([configurationFor(s.selected).then((config) => set("configuration", config)), refresh()])
  }

  const mutate = async (operation: typeof NexusPlatformOperation.Type) => {
    const result = await c.platform(operation)

    set("output", JSON.stringify(result, null, 2))
    await refreshConfiguration()
  }

  onMount(() => void c.perform(refresh))

  return (
    <section>
      <SettingsPanelHeader
        title="Nexus model providers"
        description="Provider administration requires a Nexus Human account with administrator access."
      >
        <div class="nexus-actions">
          <Button disabled={c.state.busy} onClick={() => void c.perform(refresh)}>
            Refresh providers
          </Button>
          <Button
            disabled={c.state.busy || s.adding}
            onClick={() => set({ adding: true, configuration: null, newId: "", newDefinition: {} })}
          >
            Add provider
          </Button>
        </div>
      </SettingsPanelHeader>
      <FieldRow label="Search providers">
        <input type="search" value={s.search} onInput={(event) => set("search", event.currentTarget.value)} />
      </FieldRow>
      <SettingsList>
        <For each={providers()}>
          {(row) => (
            <SettingsRow
              title={
                <h3 class="flex items-center gap-2">
                  <ProviderModelIcon provider={row} />
                  {row.display_name || row.id}
                </h3>
              }
              description={
                <>
                  <p>
                    {row.enabled ? "Enabled" : "Disabled"} · {row.configured ? "Configured" : "Setup required"} ·{" "}
                    {row.models} models
                  </p>
                  <p>{row.reauthorization_required ? "Reauthorization required" : row.credentials}</p>
                </>
              }
            >
              <Button disabled={c.state.busy} onClick={() => void c.perform(() => select(row.id))}>
                Configure provider
              </Button>
            </SettingsRow>
          )}
        </For>
      </SettingsList>
      <Show when={s.adding}>
        <form
          class="nexus-card"
          onSubmit={(event) => {
            event.preventDefault()
            const id = s.newId.trim()
            if (!id || c.state.busy) return

            void c.perform(async () => {
              await c.platform({
                action: "provider.definition.set",
                id,
                definition: s.newDefinition,
                expected_lock_version: null,
              })
              set("adding", false)
              await refresh()
            })
          }}
        >
          <FieldRow label="Provider ID">
            <input required value={s.newId} onInput={(event) => set("newId", event.currentTarget.value)} />
          </FieldRow>
          <JsonInput
            label="Provider definition"
            value={s.newDefinition}
            change={(value) => set("newDefinition", reconcile(Schema.decodeUnknownSync(Definition)(value)))}
          />
          <div class="nexus-actions">
            <Button type="submit" disabled={c.state.busy || !s.newId.trim()}>
              Save definition
            </Button>
            <Button type="button" disabled={c.state.busy} onClick={() => set("adding", false)}>
              Cancel
            </Button>
          </div>
        </form>
      </Show>
      <Show when={s.configuration}>
        {(configuration) => (
          <div class="nexus-card">
            <h3 class="flex items-center gap-2">
              <ProviderModelIcon provider={configuration().provider} />
              {configuration().provider.display_name || s.selected}
            </h3>
            <Button
              disabled={c.state.busy}
              onClick={() =>
                void c.perform(() =>
                  mutate({ action: "provider.lane", ...reviewed(), enabled: !configuration().provider.enabled }),
                )
              }
            >
              {configuration().provider.enabled ? "Disable provider" : "Enable provider"}
            </Button>
            <Show when={s.selected} keyed>
              {(_id) => (
                <ProviderConnectionForm client={c} provider={configuration().provider} refresh={refreshConfiguration} />
              )}
            </Show>
            <FieldRow label="Use model in conversation">
              <select
                value=""
                disabled={c.state.busy || !s.modelsReady || !models().length || !canSelect()}
                onChange={(event) => {
                  const ref = event.currentTarget.value
                  if (!canSelect() || !s.modelsReady || !models().includes(ref)) return
                  c.chat.configure({ model: ref })
                  props.onModelSelected()
                }}
              >
                <option value="">
                  {s.modelsReady && !models().length ? "No available chat models" : "Select a model"}
                </option>
                <For each={models()}>{(ref) => <option value={ref}>{ref}</option>}</For>
              </select>
            </FieldRow>
            <Button disabled={c.state.busy} onClick={() => void c.perform(refreshModels)}>
              Refresh models
            </Button>
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void c.perform(() =>
                  mutate({ action: "provider.definition.set", ...reviewed(), definition: s.definition }),
                )
              }}
            >
              <JsonInput
                label="Provider definition"
                value={s.definition}
                change={(value) => set("definition", reconcile(Schema.decodeUnknownSync(Definition)(value)))}
              />
              <div class="nexus-actions">
                <Button type="submit" disabled={c.state.busy}>
                  Save definition
                </Button>
                <Button
                  disabled={c.state.busy}
                  onClick={() =>
                    void c.perform(async () => {
                      await mutate({ action: "provider.definition.reset", ...reviewed() })
                      set("definition", s.configuration?.definition ?? {})
                    })
                  }
                >
                  Restore built-in definition
                </Button>
              </div>
            </form>
            <Collapsible defaultOpen>
              <h3>
                <Collapsible.Trigger>
                  Models <Collapsible.Arrow />
                </Collapsible.Trigger>
              </h3>
              <Collapsible.Content>
                <Button
                  disabled={c.state.busy}
                  onClick={() =>
                    void c.perform(async () =>
                      set(
                        "discovered",
                        await c.platform<PlatformDiscoveredModel[]>({
                          action: "provider.models.discover",
                          ...reviewed(),
                        }),
                      ),
                    )
                  }
                >
                  Discover models
                </Button>
                <For each={s.discovered}>
                  {(row) => (
                    <div class="nexus-actions">
                      <span>{row.display_name || row.id}</span>
                      <Button onClick={() => set({ model: row.id, modelDefinition: {} })}>Add definition</Button>
                    </div>
                  )}
                </For>
                <For each={configuration().models}>
                  {(row) => (
                    <div class="nexus-actions">
                      <span>
                        {row.model} · {row.source}
                        {row.removed ? " · removed" : ""}
                      </span>
                      <Button onClick={() => set({ model: row.model, modelDefinition: row.definition ?? {} })}>
                        Edit
                      </Button>
                    </div>
                  )}
                </For>
              </Collapsible.Content>
            </Collapsible>
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void c.perform(() =>
                  mutate({ action: "provider.model.set", ...model(), definition: s.modelDefinition }),
                )
              }}
            >
              <FieldRow label="Model ID">
                <input required value={s.model} onInput={(e) => set("model", e.currentTarget.value)} />
              </FieldRow>
              <JsonInput
                label="Model definition"
                value={s.modelDefinition}
                change={(value) => set("modelDefinition", Schema.decodeUnknownSync(Definition)(value))}
              />
              <div class="nexus-actions">
                <Button type="submit" disabled={c.state.busy}>
                  Save model definition
                </Button>
              </div>
            </form>
            <Show when={s.model}>
              <div class="nexus-actions">
                <For
                  each={
                    [
                      ["Show", { action: "provider.model.visibility", visible: true }],
                      ["Hide", { action: "provider.model.visibility", visible: false }],
                      ["Available", { action: "provider.model.availability", available: true }],
                      ["Unavailable", { action: "provider.model.availability", available: false }],
                    ] as const
                  }
                >
                  {([label, operation]) => (
                    <Button
                      disabled={c.state.busy}
                      onClick={() => void c.perform(() => mutate({ ...operation, ...model() }))}
                    >
                      {label}
                    </Button>
                  )}
                </For>
                <Button
                  disabled={c.state.busy}
                  onClick={() => void c.perform(() => mutate({ action: "provider.model.reset", ...model() }))}
                >
                  Reset model
                </Button>
                <Button
                  disabled={c.state.busy}
                  onClick={() => void c.perform(() => mutate({ action: "provider.model.remove", ...model() }))}
                >
                  Remove model
                </Button>
              </div>
              <details>
                <summary>Test selected model</summary>
                <p>
                  This sends one real request to {s.selected}/{s.model}. Provider charges may apply.
                </p>
                <Button
                  disabled={c.state.busy}
                  onClick={() => void c.perform(() => mutate({ action: "provider.model.test", ...model() }))}
                >
                  Send test request
                </Button>
              </details>
            </Show>
            <Show when={s.output}>
              <pre>{s.output}</pre>
            </Show>
          </div>
        )}
      </Show>
    </section>
  )
}
