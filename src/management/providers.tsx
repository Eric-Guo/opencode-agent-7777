import { createMemo, For, Show, onMount } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Collapsible } from "@opencode/ui/collapsible"
import { Icon } from "@opencode/ui/icon"
import { TextInput } from "@opencode/ui/text-input"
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
  let panel!: HTMLElement
  let detail!: HTMLElement
  let idInput!: HTMLInputElement
  let searchInput!: HTMLInputElement
  let opener: HTMLButtonElement | undefined

  const [s, set] = createStore({
    rows: null as ModelProvider[] | null,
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
    return s.rows?.filter((row) => [row.id, row.display_name].some((name) => name?.toLowerCase().includes(query))) ?? []
  })
  const editing = () => s.adding || !!s.configuration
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
      c.platform<ModelProvider[]>({ action: "provider.list" }).then((rows) => set("rows", reconcile(rows))),
      refreshModels(),
    ])
  }
  const configurationFor = (id: string) =>
    c.platform<PlatformModelProviderConfiguration>({ action: "provider.configuration", id })
  const reviewed = () => ({ id: s.selected, expected_lock_version: s.configuration!.provider.lock_version })
  const model = () => ({ ...reviewed(), model: s.model })

  const focusEditor = (button: HTMLButtonElement) => {
    if (!panel.isConnected) return
    opener = button
    panel.closest("[data-scrollable]")?.scrollTo(0, 0)
    if (s.adding) idInput.focus({ preventScroll: true })
    else detail.focus({ preventScroll: true })
  }

  const closeEditor = () => {
    set({ adding: false, configuration: null, selected: "" })
    if (opener?.isConnected && !opener.disabled) opener.focus()
    else searchInput.focus()
  }

  const select = async (id: string, button: HTMLButtonElement) => {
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
    focusEditor(button)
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
    <section ref={panel}>
      <div hidden={editing()}>
        <div class="nexus-provider-catalog-header">
          <SettingsPanelHeader title="Providers" description="Managing Nexus providers requires administrator access.">
            <div class="nexus-actions">
              <Button variant="ghost-muted" disabled={c.state.busy} onClick={() => void c.perform(refresh)}>
                Refresh providers
              </Button>
              <Button
                icon="plus"
                disabled={c.state.busy}
                onClick={(event: MouseEvent & { currentTarget: HTMLButtonElement }) => {
                  set({ adding: true, newId: "", newDefinition: {} })
                  focusEditor(event.currentTarget)
                }}
              >
                Add provider
              </Button>
            </div>
          </SettingsPanelHeader>
          <TextInput
            ref={searchInput}
            class="nexus-provider-search"
            type="search"
            leadingIcon={<Icon name="magnifying-glass" />}
            aria-label="Search providers"
            placeholder="Search providers"
            value={s.search}
            onInput={(event) => set("search", event.currentTarget.value)}
            showClearButton={!!s.search}
            clearLabel="Clear provider search"
            onClearClick={() => {
              set("search", "")
              searchInput.focus()
            }}
          />
        </div>
        <div class="nexus-provider-catalog">
          <SettingsList variant="catalog">
            <For each={providers()}>
              {(row) => (
                <SettingsRow
                  title={
                    <div class="nexus-provider-name">
                      <h3>
                        <ProviderModelIcon provider={row} class="shrink-0" />
                        {row.display_name || row.id}
                      </h3>
                      <Badge variant={row.enabled ? "neutral" : "subtle"}>{row.enabled ? "Enabled" : "Disabled"}</Badge>
                    </div>
                  }
                  description={
                    <p>
                      {row.reauthorization_required
                        ? "Reauthorization required"
                        : row.configured
                          ? "Configured"
                          : "Setup required"}
                      {row.credentials === "api_key" && " · API key"}
                      {row.credentials === "oauth_tokens" && " · OAuth"}
                      {` · ${row.models} ${row.models === 1 ? "model" : "models"}`}
                    </p>
                  }
                >
                  <Button
                    variant="ghost-muted"
                    disabled={c.state.busy}
                    onClick={(event: MouseEvent & { currentTarget: HTMLButtonElement }) => {
                      const button = event.currentTarget
                      void c.perform(() => select(row.id, button))
                    }}
                  >
                    Configure provider
                  </Button>
                </SettingsRow>
              )}
            </For>
          </SettingsList>
          <Show when={!providers().length && !c.state.error}>
            <p class="nexus-settings-empty" role="status">
              {s.rows === null
                ? "Loading providers…"
                : s.rows.length
                  ? "No providers match your search."
                  : "No providers have been added."}
            </p>
          </Show>
        </div>
      </div>
      <Show when={editing()}>
        <section
          ref={detail}
          class="nexus-provider-detail"
          tabIndex={-1}
          aria-label={s.adding ? "Add provider" : "Provider configuration"}
        >
          <div>
            <Button icon="arrow-left" flush="start" variant="ghost-muted" disabled={c.state.busy} onClick={closeEditor}>
              Back to providers
            </Button>
            <SettingsPanelHeader
              title={
                s.configuration ? (
                  <span class="nexus-provider-name">
                    <ProviderModelIcon provider={s.configuration.provider} class="shrink-0" />
                    {s.configuration.provider.display_name || s.selected}
                  </span>
                ) : (
                  "Add provider"
                )
              }
            />
          </div>
          <Show when={s.adding}>
            <form
              class="nexus-card"
              onSubmit={async (event) => {
                event.preventDefault()
                const id = s.newId.trim()
                if (!id || c.state.busy) return

                await c.perform(async () => {
                  await c.platform({
                    action: "provider.definition.set",
                    id,
                    definition: s.newDefinition,
                    expected_lock_version: null,
                  })
                  set("adding", false)
                  await refresh()
                })
                if (!s.adding) closeEditor()
              }}
            >
              <FieldRow label="Provider ID">
                <input
                  ref={idInput}
                  required
                  value={s.newId}
                  onInput={(event) => set("newId", event.currentTarget.value)}
                />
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
                <Button type="button" variant="ghost-muted" disabled={c.state.busy} onClick={closeEditor}>
                  Cancel
                </Button>
              </div>
            </form>
          </Show>
          <Show when={s.configuration}>
            {(configuration) => (
              <>
                <div class="nexus-card">
                  <SettingsRow
                    title="Provider status"
                    description={configuration().provider.enabled ? "Enabled" : "Disabled"}
                  >
                    <Button
                      disabled={c.state.busy}
                      onClick={() =>
                        void c.perform(() =>
                          mutate({
                            action: "provider.lane",
                            ...reviewed(),
                            enabled: !configuration().provider.enabled,
                          }),
                        )
                      }
                    >
                      {configuration().provider.enabled ? "Disable provider" : "Enable provider"}
                    </Button>
                  </SettingsRow>
                  <Show when={s.selected} keyed>
                    {(_id) => (
                      <ProviderConnectionForm
                        client={c}
                        provider={configuration().provider}
                        refresh={refreshConfiguration}
                      />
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
                </div>
                <div class="nexus-card">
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
                </div>
                <div class="nexus-card">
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
              </>
            )}
          </Show>
        </section>
      </Show>
    </section>
  )
}
