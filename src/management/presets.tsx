import { For, Show, onMount } from "solid-js"
import { createStore, reconcile, unwrap } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import { NexusPreset } from "@opencode/schema/nexus-preset"
import type { ManagementClient } from "./client"
import { PresetTools } from "./preset-tools"
import { FieldRow, JsonInput } from "./fields"
import { SettingsList } from "@/settings/list"
import { SettingsPanelHeader, SettingsSection } from "@/settings/section"
import { Schema } from "effect"

export function Presets(props: { client: ManagementClient }) {
  const c = props.client

  const [s, set] = createStore({
    catalog: null as NexusPreset.Catalog | null,
    choices: null as NexusPreset.ToolChoices | null,
    discoveryError: "",
    id: "",
    name: "",
    description: "",
    config: {} as NexusPreset.Configuration,
    role: "",
    roleDescription: "",
    importText: "",
    filename: "",
    importName: "",
    project: null as NexusPreset.ProjectImport | null,
    fallbackMode: "inherit",
    fallbackDraft: "",
    format: "md" as "md" | "json",
    exported: "",
  })

  const refresh = async () => {
    await Promise.all([
      c.command<NexusPreset.Catalog>({ action: "preset.list" }).then((catalog) => set("catalog", catalog)),
      c.command<NexusPreset.ToolChoices>({ action: "preset.tools" }).then(
        (choices) => set({ choices, discoveryError: "" }),
        (error: Error) => set("discoveryError", error.message),
      ),
    ])
  }
  onMount(() => void c.perform(refresh))

  const loadConfiguration = (config: NexusPreset.Configuration) => {
    set("config", reconcile(structuredClone(unwrap(config))))
    set({
      fallbackMode: config.fallback_models == null ? "inherit" : config.fallback_models.length ? "custom" : "none",
      fallbackDraft: config.fallback_models?.join("\n") ?? "",
    })
  }
  const edit = (entry: NexusPreset.Entry) => {
    loadConfiguration(entry.configuration)
    set({
      id: entry.public_id,
      name: entry.name,
      description: entry.description,
      role: entry.role?.name ?? "",
      roleDescription: entry.role?.description ?? "",
    })
  }

  const models = () => c.chat.s.choices?.models ?? []

  const update = (patch: Partial<NexusPreset.Configuration>) => set("config", reconcile({ ...s.config, ...patch }))

  const list = (value: string) =>
    value
      .split(/\n|,/)
      .map((item) => item.trim())
      .filter(Boolean)

  return (
    <section>
      <SettingsPanelHeader title="Agent Presets and roles">
        <div class="nexus-actions">
          <Button onClick={() => void c.perform(refresh)}>Refresh</Button>
          <Button
            onClick={() => {
              set({ id: "", name: "", description: "" })
              loadConfiguration({})
            }}
          >
            New Preset
          </Button>
          <Button
            disabled={c.state.busy}
            onClick={() =>
              void c.perform(async () => {
                set("project", await c.command<NexusPreset.ProjectImport>({ action: "preset.import-project" }))
                await refresh()
              })
            }
          >
            Import project Presets
          </Button>
        </div>
      </SettingsPanelHeader>
      <Show when={s.project}>
        {(project) => (
          <div role="status">
            <p>{project().imported.length} Presets imported</p>
            <For each={project().skipped}>
              {(file) => (
                <p>
                  {file.path} — {file.reason}
                </p>
              )}
            </For>
          </div>
        )}
      </Show>
      <SettingsList>
        <For each={s.catalog?.presets}>
          {(entry) => (
            <div class="nexus-card">
              <h3>{entry.name}</h3>
              <p>{entry.description}</p>
              <small>
                {entry.role ? "Role: " + entry.role.name : ""}
                {s.catalog?.main_preset_public_id === entry.public_id ? " · Main Agent" : ""}
                {s.catalog?.default_bot_preset_public_id === entry.public_id ? " · New Bots" : ""}
              </small>
              <div class="nexus-actions">
                <Button onClick={() => edit(entry)}>Edit</Button>
                <For each={["select-main", "select-default-bot", "duplicate", "remove", "unpublish"] as const}>
                  {(action) => (
                    <Button
                      disabled={c.state.busy}
                      onClick={() =>
                        void c.perform(async () => {
                          await c.command(
                            action === "duplicate"
                              ? { action: "preset.duplicate", id: entry.public_id, name: entry.name + " copy" }
                              : { action: `preset.${action}`, id: entry.public_id },
                          )
                          await Promise.all([
                            refresh(),
                            action === "select-main" || action === "remove" ? c.chat.refreshChoices() : undefined,
                          ])
                        })
                      }
                    >
                      {
                        {
                          "select-main": "Use for Main",
                          "select-default-bot": "Default for new Bots",
                          duplicate: "Duplicate",
                          remove: "Remove",
                          unpublish: "Unpublish role",
                        }[action]
                      }
                    </Button>
                  )}
                </For>
                <For each={["md", "json"] as const}>
                  {(format) => (
                    <Button
                      onClick={() =>
                        void c.perform(async () => {
                          const result = await c.command<{ content: string } | string>({
                            action: "preset.export-document",
                            id: entry.public_id,
                            format,
                          })

                          const content = typeof result === "string" ? result : result.content
                          set("exported", content)
                          const url = URL.createObjectURL(
                            new Blob([content], {
                              type: format === "md" ? "text/markdown;charset=utf-8" : "application/json",
                            }),
                          )
                          const link = document.createElement("a")
                          link.href = url
                          link.download = entry.name + "." + format
                          link.click()
                          setTimeout(() => URL.revokeObjectURL(url), 1000)
                        })
                      }
                    >
                      Export {format.toUpperCase()}
                    </Button>
                  )}
                </For>
              </div>
            </div>
          )}
        </For>
      </SettingsList>
      <SettingsSection title={s.id ? "Edit Preset" : "New Preset"}>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void c.perform(async () => {
              const value = { name: s.name, description: s.description, configuration: s.config }

              const entry = await c.command<NexusPreset.Entry>(
                s.id ? { action: "preset.replace", id: s.id, value } : { action: "preset.create", value },
              )

              edit(entry)
              await Promise.all([
                refresh(),
                entry.public_id === s.catalog?.main_preset_public_id ? c.chat.refreshChoices() : undefined,
              ])
            })
          }}
        >
          <fieldset disabled={c.state.busy}>
            <FieldRow label="Name">
              <input required value={s.name} onInput={(e) => set("name", e.currentTarget.value)} />
            </FieldRow>
            <FieldRow label="Description">
              <input required value={s.description} onInput={(e) => set("description", e.currentTarget.value)} />
            </FieldRow>
            <FieldRow label="System instructions">
              <textarea
                rows={8}
                value={s.config.system_prompt ?? ""}
                onInput={(e) => update({ system_prompt: e.currentTarget.value })}
              />
            </FieldRow>
            <FieldRow label="Model choice">
              <select
                value={s.config.model_mode ?? "default"}
                onChange={(e) => update({ model_mode: e.currentTarget.value as "default" | "follow" })}
              >
                <option value="default">Preset or installation default</option>
                <option value="follow">Follow current model</option>
              </select>
            </FieldRow>
            <FieldRow label="Default model">
              <select value={s.config.model ?? ""} onChange={(e) => update({ model: e.currentTarget.value || null })}>
                <option value="" selected={!s.config.model}>
                  Inherit
                </option>
                <Show when={s.config.model && !models().includes(s.config.model) ? s.config.model : undefined}>
                  {(model) => (
                    <option value={model()} disabled selected>
                      {model()} (unavailable)
                    </option>
                  )}
                </Show>
                <For each={models()}>
                  {(model) => (
                    <option value={model} selected={s.config.model === model}>
                      {model}
                    </option>
                  )}
                </For>
              </select>
            </FieldRow>
            <FieldRow label="Fallback policy">
              <select
                value={s.fallbackMode}
                onChange={(e) => {
                  const mode = e.currentTarget.value
                  set("fallbackMode", mode)
                  update({ fallback_models: mode === "inherit" ? null : mode === "none" ? [] : list(s.fallbackDraft) })
                }}
              >
                <option value="inherit">Inherit global list</option>
                <option value="none">No fallback</option>
                <option value="custom">Custom ordered list</option>
              </select>
            </FieldRow>
            <Show when={s.fallbackMode === "custom"}>
              <FieldRow label="Fallback models, in order">
                <textarea
                  value={s.fallbackDraft}
                  onInput={(e) => {
                    set("fallbackDraft", e.currentTarget.value)
                    update({ fallback_models: list(s.fallbackDraft) })
                  }}
                />
              </FieldRow>
            </Show>
            <Show when={s.discoveryError}>
              <p role="alert">{s.discoveryError}. Your selections are kept.</p>
            </Show>
            <PresetTools configuration={s.config} choices={s.choices} update={update} />
            <JsonInput
              label="Advanced configuration, including MCP selections"
              value={s.config}
              change={(value) => loadConfiguration(Schema.decodeUnknownSync(NexusPreset.Configuration)(value))}
            />
            <div class="nexus-actions">
              <Button type="submit">Save Preset</Button>
            </div>
          </fieldset>
        </form>
      </SettingsSection>
      <Show when={s.id}>
        <SettingsSection title="Publish subagent role">
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void c.perform(async () => {
                await c.command({
                  action: "preset.publish",
                  id: s.id,
                  role: { name: s.role, description: s.roleDescription },
                })
                await refresh()
              })
            }}
          >
            <FieldRow label="Role name">
              <input required value={s.role} onInput={(e) => set("role", e.currentTarget.value)} />
            </FieldRow>
            <FieldRow label="When to choose this role">
              <textarea
                required
                value={s.roleDescription}
                onInput={(e) => set("roleDescription", e.currentTarget.value)}
              />
            </FieldRow>
            <div class="nexus-actions">
              <Button type="submit" disabled={c.state.busy}>
                Publish role
              </Button>
            </div>
          </form>
        </SettingsSection>
      </Show>
      <SettingsSection title="Import definition">
        <form
          onSubmit={(event) => {
            event.preventDefault()
            const form = event.currentTarget
            void c.perform(async () => {
              const entry = await c.command<NexusPreset.Entry>({
                action: "preset.import-document",
                content: s.importText,
                format: s.format,
                ...(s.filename && { filename: s.filename }),
                ...(s.importName.trim() && { name: s.importName.trim() }),
              })
              form.reset()
              set({ importText: "", filename: "", importName: "", format: "md" })
              edit(entry)
              await refresh()
            })
          }}
        >
          <input
            type="file"
            aria-label="Preset file"
            accept=".md,.json"
            disabled={c.state.busy}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0]

              if (file)
                void c.perform(async () => {
                  const content = await file.text()
                  set({
                    importText: content,
                    filename: file.name,
                    format: file.name.toLowerCase().endsWith(".json") ? "json" : "md",
                  })
                })
            }}
          />
          <FieldRow label="Import name override">
            <input value={s.importName} onInput={(e) => set("importName", e.currentTarget.value)} />
          </FieldRow>
          <FieldRow label="Format">
            <select value={s.format} onChange={(e) => set("format", e.currentTarget.value as "md" | "json")}>
              <option value="md">Markdown</option>
              <option value="json">JSON</option>
            </select>
          </FieldRow>
          <textarea
            aria-label="Definition"
            rows={6}
            value={s.importText}
            onInput={(e) => set("importText", e.currentTarget.value)}
          />
          <div class="nexus-actions">
            <Button type="submit" disabled={c.state.busy}>
              Import Preset
            </Button>
          </div>
        </form>
      </SettingsSection>
      <Show when={s.exported}>
        <SettingsSection title="Exported definition">
          <textarea aria-label="Exported definition" rows={10} readOnly value={s.exported} />
          <Button onClick={() => void navigator.clipboard.writeText(s.exported)}>Copy</Button>
        </SettingsSection>
      </Show>
    </section>
  )
}
