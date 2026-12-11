import { NexusPreset } from "@opencode/schema/nexus-preset"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Menu } from "@opencode/ui/menu"
import { Schema } from "effect"
import { createUniqueId, For, Show, onMount } from "solid-js"
import { createStore, reconcile, unwrap } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { SettingsPanelHeader, SettingsSection } from "@/settings/section"
import type { ManagementClient } from "./client"
import { FieldRow, JsonInput, TextField } from "./fields"
import { PresetTools } from "./preset-tools"

const PRESET_ACTIONS = [
  { action: "select-main", label: "settings.presets.useForMain" },
  { action: "select-default-bot", label: "settings.presets.useForBots" },
  { action: "duplicate", label: "settings.presets.duplicate" },
  { action: "remove", label: "settings.presets.remove" },
  { action: "unpublish", label: "settings.presets.unpublish" },
] as const

type PresetEditorTarget = { type: "new" } | { type: "edit"; id: string }

export function Presets(props: { client: ManagementClient }) {
  const c = props.client
  const language = useLanguage()
  let nameInput: HTMLInputElement | undefined
  let newButton!: HTMLButtonElement

  const [s, set] = createStore({
    catalog: null as NexusPreset.Catalog | null,
    choices: null as NexusPreset.ToolChoices | null,
    discoveryError: "",
    editor: null as PresetEditorTarget | null,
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
      c
        .command<NexusPreset.Catalog>({ action: "preset.list" })
        .then((catalog) => set("catalog", reconcile(catalog, { key: "public_id" }))),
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
      editor: { type: "edit", id: entry.public_id },
      name: entry.name,
      description: entry.description,
      role: entry.role?.name ?? "",
      roleDescription: entry.role?.description ?? "",
    })
  }

  const editId = () => (s.editor?.type === "edit" ? s.editor.id : undefined)
  const showTopEditor = () =>
    !!s.editor && (s.editor.type === "new" || !s.catalog?.presets.some((entry) => entry.public_id === editId()))
  const focusEditor = () => queueMicrotask(() => nameInput?.focus())
  const closeEditor = (opener: HTMLButtonElement) => {
    set("editor", null)
    queueMicrotask(() => opener.focus())
  }
  const newPreset = () => {
    if (s.editor?.type === "new") return closeEditor(newButton)
    set({ editor: { type: "new" }, name: "", description: "", role: "", roleDescription: "" })
    loadConfiguration({})
    focusEditor()
  }

  const models = () => c.chat.s.choices?.models ?? []

  const update = (patch: Partial<NexusPreset.Configuration>) => set("config", reconcile({ ...s.config, ...patch }))

  const list = (value: string) =>
    value
      .split(/\n|,/)
      .map((item) => item.trim())
      .filter(Boolean)

  const presetDetails = (entry: NexusPreset.Entry) =>
    [
      entry.role && language.t("settings.presets.role", { role: entry.role.name }),
      s.catalog?.main_preset_public_id === entry.public_id && language.t("settings.presets.mainAgent"),
      s.catalog?.default_bot_preset_public_id === entry.public_id && language.t("settings.presets.newBots"),
    ]
      .filter(Boolean)
      .join(" · ")

  const runAction = (entry: NexusPreset.Entry, action: (typeof PRESET_ACTIONS)[number]["action"]) =>
    void c.perform(async () => {
      await c.command(
        action === "duplicate"
          ? { action: "preset.duplicate", id: entry.public_id, name: entry.name + " copy" }
          : { action: `preset.${action}`, id: entry.public_id },
      )
      if (action === "remove" && editId() === entry.public_id) set("editor", null)
      await refresh()
    })

  const exportDocument = (entry: NexusPreset.Entry, format: "md" | "json") =>
    void c.perform(async () => {
      const result = await c.command<{ content: string } | string>({
        action: "preset.export-document",
        id: entry.public_id,
        format,
      })
      const content = typeof result === "string" ? result : result.content
      set("exported", content)
      const url = URL.createObjectURL(
        new Blob([content], { type: format === "md" ? "text/markdown;charset=utf-8" : "application/json" }),
      )
      const link = document.createElement("a")
      link.href = url
      link.download = entry.name + "." + format
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    })

  const PresetEditor = (editor: { id?: string; onCancel: () => void }) => (
    <div id={editor.id} class="nexus-preset-editor" data-inline={editor.id ? "" : undefined}>
      <SettingsSection title={language.t(editId() ? "settings.presets.editTitle" : "settings.presets.new")}>
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            const id = editId()
            const saved = await c.perform(async () => {
              const value = { name: s.name, description: s.description, configuration: s.config }
              const entry = await c.command<NexusPreset.Entry>(
                id ? { action: "preset.replace", id, value } : { action: "preset.create", value },
              )

              edit(entry)
              await refresh()
            })

            if (saved && !id) focusEditor()
          }}
        >
          <fieldset disabled={c.state.busy}>
            <TextField
              label="Name"
              ref={nameInput}
              required
              value={s.name}
              onInput={(e) => set("name", e.currentTarget.value)}
            />
            <TextField
              label="Description"
              required
              value={s.description}
              onInput={(e) => set("description", e.currentTarget.value)}
            />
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
              <Button variant="ghost-muted" onClick={editor.onCancel}>
                {language.t("ui.common.cancel")}
              </Button>
              <Button type="submit">Save Preset</Button>
            </div>
          </fieldset>
        </form>
      </SettingsSection>
      <Show when={editId()}>
        {(id) => (
          <SettingsSection title="Publish subagent role">
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void c.perform(async () => {
                  await c.command({
                    action: "preset.publish",
                    id: id(),
                    role: { name: s.role, description: s.roleDescription },
                  })
                  await refresh()
                })
              }}
            >
              <TextField
                label="Role name"
                required
                value={s.role}
                onInput={(e) => set("role", e.currentTarget.value)}
              />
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
        )}
      </Show>
    </div>
  )

  return (
    <section class="nexus-presets">
      <SettingsPanelHeader title={language.t("settings.presets.title")}>
        <div class="nexus-actions">
          <Button variant="ghost-muted" onClick={() => void c.perform(refresh)}>
            {language.t("settings.presets.refresh")}
          </Button>
          <Button
            variant="outline"
            disabled={c.state.busy}
            onClick={() =>
              void c.perform(async () => {
                set("project", await c.command<NexusPreset.ProjectImport>({ action: "preset.import-project" }))
                await refresh()
              })
            }
          >
            {language.t("settings.presets.importProject")}
          </Button>
          <Button
            ref={newButton}
            icon="plus"
            aria-expanded={s.editor?.type === "new"}
            disabled={c.state.busy}
            onClick={newPreset}
          >
            {language.t("settings.presets.new")}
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
      <Show when={showTopEditor()}>
        <PresetEditor onCancel={() => closeEditor(newButton)} />
      </Show>
      <SettingsList variant="catalog">
        <For each={s.catalog?.presets}>
          {(entry) => {
            const titleId = createUniqueId()
            const editorId = createUniqueId()
            const editing = () => editId() === entry.public_id
            let editButton!: HTMLButtonElement

            return (
              <div class="nexus-preset-entry" role="group" aria-labelledby={titleId}>
                <SettingsRow
                  title={<h3 id={titleId}>{entry.name}</h3>}
                  description={
                    <>
                      <p>{entry.description}</p>
                      <Show when={presetDetails(entry)}>
                        {(details) => <p class="nexus-preset-status">{details()}</p>}
                      </Show>
                    </>
                  }
                >
                  <Button
                    ref={editButton}
                    variant="ghost-muted"
                    aria-expanded={editing()}
                    aria-controls={editing() ? editorId : undefined}
                    disabled={c.state.busy}
                    onClick={() => {
                      if (editing()) return closeEditor(editButton)
                      edit(entry)
                      focusEditor()
                    }}
                  >
                    {language.t("settings.presets.edit")}
                  </Button>
                  <Menu gutter={4} placement="bottom-end">
                    <Menu.Trigger
                      as={IconButton}
                      variant="ghost-muted"
                      icon={<Icon name="outline-dots" />}
                      aria-label={language.t("settings.presets.actions", { name: entry.name })}
                    />
                    <Menu.Portal>
                      <Menu.Content onEscapeKeyDown={(event) => event.stopPropagation()}>
                        <For each={PRESET_ACTIONS}>
                          {({ action, label }) => (
                            <Menu.Item
                              data-variant={action === "remove" ? "critical" : undefined}
                              disabled={c.state.busy}
                              onSelect={() => runAction(entry, action)}
                            >
                              {language.t(label)}
                            </Menu.Item>
                          )}
                        </For>
                        <Menu.Separator />
                        <For each={["md", "json"] as const}>
                          {(format) => (
                            <Menu.Item onSelect={() => exportDocument(entry, format)}>
                              {language.t("settings.presets.export", { format: format.toUpperCase() })}
                            </Menu.Item>
                          )}
                        </For>
                      </Menu.Content>
                    </Menu.Portal>
                  </Menu>
                </SettingsRow>
                <Show when={editing()}>
                  <PresetEditor id={editorId} onCancel={() => closeEditor(editButton)} />
                </Show>
              </div>
            )
          }}
        </For>
      </SettingsList>
      <SettingsSection title="Import definition">
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            const form = event.currentTarget
            const imported = await c.perform(async () => {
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

            if (imported) focusEditor()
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
          <TextField
            label="Import name override"
            value={s.importName}
            onInput={(e) => set("importName", e.currentTarget.value)}
          />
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
