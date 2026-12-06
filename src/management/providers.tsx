import { For, Show, onMount } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import { Collapsible } from "@opencode/ui/collapsible"
import { Schema } from "effect"
import type {
  ModelProvider,
  PlatformModelProviderConfiguration,
  PlatformAuthorizationSession,
  PlatformDiscoveredModel,
} from "@cybros/agent"
import type { NexusPlatformOperation } from "@opencode/protocol/nexus-platform"
import type { ManagementClient } from "./client"
import { FieldRow, JsonInput } from "./fields"

const Definition = Schema.Record(Schema.String, Schema.Json)

export function Providers(props: { client: ManagementClient }) {
  const c = props.client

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
    key: "",
    authorization: null as PlatformAuthorizationSession | null,
    discovered: [] as PlatformDiscoveredModel[],
    output: "",
  })

  const refresh = async () => set("rows", await c.platform<ModelProvider[]>({ action: "provider.list" }))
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
      key: "",
      authorization: null,
      discovered: [],
      output: "",
    })
  }

  const mutate = async (operation: typeof NexusPlatformOperation.Type) => {
    const result = await c.platform(operation)

    set("output", JSON.stringify(result, null, 2))
    set("configuration", await configurationFor(s.selected))
    await refresh()
  }

  onMount(() => void c.perform(refresh))

  return (
    <section>
      <h2>Nexus model providers</h2>
      <p>Provider administration requires a Nexus Human account with administrator access.</p>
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
      <div class="nexus-columns">
        <For each={s.rows}>
          {(row) => (
            <div class="nexus-card">
              <h3>{row.display_name || row.id}</h3>
              <p>
                {row.enabled ? "Enabled" : "Disabled"} · {row.configured ? "Configured" : "Setup required"} ·{" "}
                {row.models} models
              </p>
              <p>{row.reauthorization_required ? "Reauthorization required" : row.credentials}</p>
              <Button disabled={c.state.busy} onClick={() => void c.perform(() => select(row.id))}>
                Configure provider
              </Button>
            </div>
          )}
        </For>
      </div>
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
            <h3>{configuration().provider.display_name || s.selected}</h3>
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
            <form
              onSubmit={(event) => {
                event.preventDefault()
                const key = s.key.trim()
                if (!key || c.state.busy) return

                void c.perform(async () => {
                  await c.platform({ action: "provider.key.install", id: s.selected, api_key: key })
                  set("key", "")
                  await refresh()
                  set("configuration", await configurationFor(s.selected))
                })
              }}
            >
              <FieldRow label="API key">
                <input
                  required
                  type="password"
                  autocomplete="new-password"
                  value={s.key}
                  onInput={(e) => set("key", e.currentTarget.value)}
                />
              </FieldRow>
              <div class="nexus-actions">
                <Button type="submit" disabled={c.state.busy || !s.key.trim()}>
                  Save API key
                </Button>
                <Button
                  disabled={c.state.busy}
                  onClick={() =>
                    void c.perform(async () => {
                      await c.platform({ action: "provider.key.remove", id: s.selected })
                      await refresh()
                      set("configuration", await configurationFor(s.selected))
                    })
                  }
                >
                  Remove API key
                </Button>
              </div>
            </form>
            <div class="nexus-actions">
              <Button
                disabled={c.state.busy}
                onClick={() =>
                  void c.perform(async () =>
                    set(
                      "authorization",
                      await c.platform<PlatformAuthorizationSession>({
                        action: "provider.authorization.start",
                        id: s.selected,
                      }),
                    ),
                  )
                }
              >
                Start provider authorization
              </Button>
              <Button
                disabled={c.state.busy}
                onClick={() =>
                  void c.perform(async () => {
                    await c.platform({ action: "provider.authorization.clear", id: s.selected })
                    set("authorization", null)
                    await refresh()
                  })
                }
              >
                Clear authorization
              </Button>
            </div>
            <Show when={s.authorization}>
              {(authorization) => (
                <div>
                  <p>
                    {authorization().progress} · {authorization().state}
                  </p>
                  <Show when={authorization().verification_uri}>
                    <a target="_blank" rel="noreferrer" href={authorization().verification_uri!}>
                      Authorize provider
                    </a>{" "}
                    <strong>{authorization().user_code}</strong>
                  </Show>
                  <Button
                    onClick={() =>
                      void c.perform(async () => {
                        set(
                          "authorization",
                          await c.platform<PlatformAuthorizationSession>({
                            action: "provider.authorization.session",
                            id: s.selected,
                            session: authorization().public_id,
                          }),
                        )
                        await refresh()
                      })
                    }
                  >
                    Check authorization
                  </Button>
                </div>
              )}
            </Show>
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
              <Button type="submit" disabled={c.state.busy}>
                Save model definition
              </Button>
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
