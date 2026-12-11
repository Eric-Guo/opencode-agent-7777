import { For, Show, onMount, onCleanup, createEffect, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import type { NamedAgent, Conversation, WorkspaceSummary, Turn, TurnPage } from "@cybros/agent"
import { NexusBot } from "@opencode/schema/nexus-bot"
import { NexusPreset } from "@opencode/schema/nexus-preset"
import type { ManagementClient } from "./client"
import type { ModuleHost } from "./modules"
import { SlotView } from "./slot"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { SettingsPanelHeader, SettingsSection } from "@/settings/section"
import { FieldRow, TextField } from "./fields"

type Bot = NamedAgent & {
  settings: NexusBot.Settings
  current: { public_id: string; workspace_public_id: string } | null
}

export function Bots(props: {
  client: ManagementClient
  host: ModuleHost
  selected?: string
  select?(id: string): void
  open(workspace: string, conversation: string): void
}) {
  const c = props.client
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const [s, set] = createStore({
    rows: [] as Bot[],
    presets: [] as NexusPreset.Entry[],
    workspaces: [] as WorkspaceSummary[],
    id: "",
    duplicateSource: "",
    name: "",
    display: "",
    description: "",
    audience: "owner" as "owner" | "external",
    preset: "",
    defaultPreset: "",
    home: "",
    subagent: true,
    welcome: "default",
    message: "",
    key: crypto.randomUUID(),
    history: [] as Conversation[],
    historyNext: null as string | null,
    historyVisible: false,
    historyFilter: "all",
    fork: null as Conversation | null,
    turns: [] as Turn[],
    before: null as number | null,
  })

  const refresh = async () => set("rows", await c.command<Bot[]>({ action: "bot.list" }))

  const history = async (after?: string) => {
    const page = await c.command<{ items: Conversation[]; next_after: string | null }>({
      action: "bot.history",
      id: s.id,
      archived: s.historyFilter === "all" ? undefined : s.historyFilter === "archived",
      after,
    })

    set({
      history: after ? [...s.history, ...page.items] : page.items,
      historyNext: page.next_after,
      historyVisible: true,
    })
  }

  const turns = async (row: Conversation, before = 2147483647) => {
    const page = await c.command<TurnPage>({
      action: "application.operation",
      workspace: row.workspace_public_id,
      operation: { action: "turns", conversation: row.public_id, before_position: before, limit: 36 },
    })

    set({ fork: row, turns: page.items, before: page.items.length ? page.before_position : null })
  }

  const refreshCatalogs = async () => {
    await Promise.all([
      c.command<NexusPreset.Catalog>({ action: "preset.list" }).then((catalog) => {
        set({
          presets: [...catalog.presets],
          ...(!s.id && !s.preset ? { preset: catalog.default_bot_preset_public_id } : {}),
          defaultPreset: catalog.default_bot_preset_public_id,
        })
      }),
      c
        .command<{ items: WorkspaceSummary[] }>({ action: "workspace.list" })
        .then((page) => set("workspaces", page.items)),
    ])
  }

  onMount(() => void c.perform(() => Promise.all([refresh(), refreshCatalogs()])))

  const validPreset = () => s.presets.some((preset) => preset.public_id === s.preset)

  const edit = (bot: Bot) => {
    set({
      id: bot.public_id,
      duplicateSource: "",
      name: bot.name.replace(/^bot-/, ""),
      display: bot.display_name ?? "",
      description: bot.description,
      audience: bot.settings.audience,
      preset: bot.settings.preset_public_id,
      home: bot.settings.home_workspace_public_id ?? "",
      subagent: bot.settings.subagent,
      welcome: bot.settings.welcome_message === null ? "default" : bot.settings.welcome_message ? "custom" : "none",
      message: bot.settings.welcome_message ?? "",
      history: [],
      historyVisible: false,
      fork: null,
      key: crypto.randomUUID(),
    })
    props.select?.(bot.public_id)
  }

  const fresh = (navigate = true) => {
    set({
      id: "",
      duplicateSource: "",
      name: "",
      display: "",
      description: "",
      home: "",
      subagent: true,
      audience: "owner",
      welcome: "default",
      message: "",
      preset: s.defaultPreset,
      history: [],
      historyVisible: false,
      fork: null,
      turns: [],
      before: null,
      key: crypto.randomUUID(),
    })

    if (navigate) props.select?.("new")
  }

  let nameInput!: HTMLInputElement

  const duplicate = (bot: Bot) => {
    const base = bot.name.replace(/^bot-/, "")
    const names = new Set(s.rows.map((row) => row.name))
    let name = base.slice(0, 23) + "-copy"

    for (let copy = 2; names.has("bot-" + name); copy++) {
      const suffix = `-copy-${copy}`
      name = base.slice(0, 28 - suffix.length) + suffix
    }

    set({
      id: "",
      duplicateSource: bot.public_id,
      name,
      display: bot.display_name ?? "",
      audience: bot.settings.audience,
      historyVisible: false,
      fork: null,
    })
    nameInput.focus()
  }

  const selection = { id: undefined as string | undefined }
  createEffect(() => {
    const id = props.selected ?? ""
    const bot = s.rows.find((row) => row.public_id === id)

    if (id === selection.id || (id && id !== "new" && !bot)) return
    selection.id = id
    untrack(() => (bot ? edit(bot) : fresh(false)))
  })

  return (
    <section>
      <SettingsPanelHeader title="Bots">
        <div class="nexus-actions">
          <Button
            variant="ghost-muted"
            onClick={() => void c.perform(() => Promise.all([refresh(), refreshCatalogs()]))}
          >
            Refresh
          </Button>
          <Button icon="plus" onClick={() => fresh()}>
            New Bot
          </Button>
        </div>
      </SettingsPanelHeader>
      <SettingsList variant="catalog">
        <For each={s.rows}>
          {(bot) => (
            <SettingsRow
              title={<h3>{bot.display_name || bot.name}</h3>}
              description={
                <>
                  <p>{bot.description}</p>
                  <small>
                    {s.presets.find((preset) => preset.public_id === bot.settings.preset_public_id)?.name ??
                      (bot.settings.preset_public_id ? bot.settings.preset_public_id + " (unavailable)" : "")}
                  </small>
                </>
              }
            >
              <div class="nexus-actions">
                <Button variant="ghost-muted" onClick={() => edit(bot)}>
                  Edit
                </Button>
                <Show when={bot.current}>
                  <Button onClick={() => props.open(bot.current!.workspace_public_id, bot.current!.public_id)}>
                    Open current conversation
                  </Button>
                </Show>
                <Button
                  disabled={
                    c.state.busy || !s.workspaces.some((row) => row.public_id === bot.settings.home_workspace_public_id)
                  }
                  onClick={() =>
                    void c.perform(async () => {
                      const result = await c.command<{ selected: { public_id: string; workspace_public_id: string } }>({
                        action: "bot.new",
                        id: bot.public_id,
                        key: s.key,
                      })

                      set("key", crypto.randomUUID())
                      await refresh()
                      props.open(result.selected.workspace_public_id, result.selected.public_id)
                    })
                  }
                >
                  New conversation
                </Button>
                <Button
                  onClick={() =>
                    void c.perform(async () => {
                      edit(bot)
                      await history()
                    })
                  }
                >
                  History
                </Button>
                <Button disabled={c.state.busy} onClick={() => duplicate(bot)}>
                  Duplicate Bot
                </Button>
              </div>
            </SettingsRow>
          )}
        </For>
      </SettingsList>
      <Show when={s.historyVisible}>
        <SettingsSection title="Conversation history">
          <FieldRow label="Conversation history filter">
            <select
              disabled={c.state.busy}
              value={s.historyFilter}
              onChange={(event) => {
                set("historyFilter", event.currentTarget.value)
                void c.perform(() => history())
              }}
            >
              <option value="all">All conversations</option>
              <option value="active">Active only</option>
              <option value="archived">Archived only</option>
            </select>
          </FieldRow>
          <For each={s.history}>
            {(row) => (
              <div class="nexus-actions">
                <span>
                  {row.title || row.public_id}
                  <Show when={row.archived_at}>
                    {" "}
                    <Badge>Archived</Badge>
                  </Show>
                </span>
                <Button onClick={() => props.open(row.workspace_public_id, row.public_id)}>Open</Button>
                <Button
                  disabled={row.workspace_public_id !== c.workspace()}
                  onClick={() => void c.perform(() => turns(row))}
                >
                  Choose reply to fork
                </Button>
                <Button
                  onClick={() =>
                    void c.perform(async () => {
                      const result = await c.command<{ selected: { public_id: string; workspace_public_id: string } }>({
                        action: "bot.resume",
                        id: s.id,
                        workspace: row.workspace_public_id,
                        conversation: row.public_id,
                        key: s.key,
                      })

                      set("key", crypto.randomUUID())
                      await refresh()
                      props.open(result.selected.workspace_public_id, result.selected.public_id)
                    })
                  }
                >
                  Resume
                </Button>
              </div>
            )}
          </For>
          <Show when={s.historyNext}>
            <Button onClick={() => void c.perform(() => history(s.historyNext!))}>Load older conversations</Button>
          </Show>
        </SettingsSection>
      </Show>
      <Show when={s.fork}>
        {(row) => (
          <SettingsSection title="Fork from a reply">
            <For each={s.turns.filter((turn) => turn.active_variant && turn.role === "assistant" && !turn.reference)}>
              {(turn) => (
                <div class="nexus-actions">
                  <span>
                    {turn.position}:{" "}
                    {turn.active_variant?.content_preview ||
                      turn.active_variant?.content?.slice(0, 160) ||
                      turn.public_id}
                  </span>
                  <Button
                    disabled={c.state.busy}
                    onClick={() =>
                      void c.perform(async () => {
                        const result = await c.command<{
                          selected: { workspace_public_id: string; public_id: string }
                        }>({
                          action: "bot.fork",
                          id: s.id,
                          key: s.key,
                          workspace: row().workspace_public_id,
                          conversation: row().public_id,
                          turn: turn.public_id,
                          variant: turn.active_variant!.public_id,
                        })

                        set("key", crypto.randomUUID())
                        props.open(result.selected.workspace_public_id, result.selected.public_id)
                      })
                    }
                  >
                    Fork this reply
                  </Button>
                </div>
              )}
            </For>
            <Show when={s.before}>
              <Button onClick={() => void c.perform(() => turns(row(), s.before!))}>Earlier replies</Button>
            </Show>
          </SettingsSection>
        )}
      </Show>
      <SettingsSection title={s.duplicateSource ? "Duplicate Bot" : s.id ? "Edit Bot" : "Create Bot"}>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (c.state.busy) return

            if (s.duplicateSource) {
              const source = s.duplicateSource
              const name = s.name.trim()
              if (!/^[a-z0-9][a-z0-9_-]{0,27}$/.test(name)) return

              void c.perform(async () => {
                const row = await c.command<Omit<Bot, "current">>({
                  action: "bot.duplicate",
                  id: source,
                  name,
                  display_name: s.display.trim() || null,
                  audience: s.audience,
                })

                if (disposed) return
                if (s.duplicateSource === source) edit({ ...row, current: null })
                await refresh()
              })
              return
            }

            if (!validPreset()) return
            void c.perform(async () => {
              const settings = {
                audience: s.audience,
                preset_public_id: s.preset,
                home_workspace_public_id: s.home || null,
                subagent: s.subagent,
                welcome_message: s.welcome === "default" ? null : s.welcome === "none" ? "" : s.message,
              }

              const row = await c.command<Bot>(
                s.id
                  ? { action: "bot.configure", id: s.id, display_name: s.display, description: s.description, settings }
                  : {
                      action: "bot.create",
                      name: s.name,
                      display_name: s.display,
                      description: s.description,
                      settings,
                    },
              )

              await refresh()
              const saved = s.rows.find((item) => item.public_id === row.public_id)

              if (saved) edit(saved)
            })
          }}
        >
          <fieldset
            disabled={
              c.state.busy ||
              !!(props.selected && props.selected !== "new" && !s.rows.some((row) => row.public_id === props.selected))
            }
          >
            <TextField
              label="Stable name"
              ref={nameInput}
              required
              disabled={!!s.id}
              value={s.name}
              pattern="[a-z0-9][a-z0-9_\-]{0,27}"
              maxLength={28}
              onInput={(e) => set("name", e.currentTarget.value)}
            />
            <TextField label="Display name" value={s.display} onInput={(e) => set("display", e.currentTarget.value)} />
            <Show when={!s.duplicateSource}>
              <FieldRow label="Description">
                <textarea required value={s.description} onInput={(e) => set("description", e.currentTarget.value)} />
              </FieldRow>
            </Show>
            <FieldRow label="Audience">
              <select
                disabled={s.rows.find((row) => row.public_id === s.id)?.settings.audience === "external"}
                value={s.audience}
                onChange={(e) => set("audience", e.currentTarget.value as typeof s.audience)}
              >
                <option value="owner">Personal</option>
                <option value="external">External</option>
              </select>
            </FieldRow>
            <Show when={!s.duplicateSource}>
              <FieldRow label="Preset">
                <select value={s.preset} onChange={(e) => set("preset", e.currentTarget.value)}>
                  <Show when={!s.preset}>
                    <option value="" disabled selected>
                      Choose a Preset
                    </option>
                  </Show>
                  <Show when={s.preset && !validPreset()}>
                    <option value={s.preset} disabled selected>
                      {s.preset} (unavailable)
                    </option>
                  </Show>
                  <For each={s.presets}>
                    {(preset) => (
                      <option value={preset.public_id} selected={s.preset === preset.public_id}>
                        {preset.name}
                      </option>
                    )}
                  </For>
                </select>
              </FieldRow>
              <FieldRow label="Home Workspace">
                <select value={s.home} onChange={(e) => set("home", e.currentTarget.value)}>
                  <option value="">No home; disable new conversations</option>
                  <Show when={s.home && !s.workspaces.some((row) => row.public_id === s.home)}>
                    <option value={s.home} selected>
                      {s.home} (unavailable)
                    </option>
                  </Show>
                  <For each={s.workspaces}>
                    {(space) => (
                      <option value={space.public_id} selected={s.home === space.public_id}>
                        {space.name}
                      </option>
                    )}
                  </For>
                </select>
              </FieldRow>
              <FieldRow label="Subagent">
                <input
                  type="checkbox"
                  checked={s.subagent}
                  onChange={(e) => set("subagent", e.currentTarget.checked)}
                />
              </FieldRow>
              <FieldRow label="Introduction">
                <select value={s.welcome} onChange={(e) => set("welcome", e.currentTarget.value)}>
                  <option value="default">Default introduction</option>
                  <option value="custom">Custom introduction</option>
                  <option value="none">No introduction</option>
                </select>
              </FieldRow>
              <Show when={s.welcome === "custom"}>
                <textarea
                  aria-label="Welcome message"
                  value={s.message}
                  onInput={(e) => set("message", e.currentTarget.value)}
                />
              </Show>
              <Button type="submit" disabled={!validPreset()}>
                Save Bot
              </Button>
            </Show>
            <Show when={s.duplicateSource}>
              <div class="nexus-actions">
                <Button type="submit">Create duplicate</Button>
                <Button
                  type="button"
                  onClick={() => {
                    const selected = s.rows.find((row) => row.public_id === props.selected)

                    if (selected) edit(selected)
                    else fresh(false)
                  }}
                >
                  Cancel
                </Button>
              </div>
            </Show>
          </fieldset>
        </form>
      </SettingsSection>
      <Show when={s.id}>
        <SlotView
          host={props.host}
          slot="bots.item.config"
          values={{ bot: s.rows.find((row) => row.public_id === s.id), refresh }}
        />
        <details class="nexus-card">
          <summary>Remove Bot</summary>
          <p>This removes the Bot identity separately from its Preset.</p>
          <Button
            disabled={c.state.busy}
            onClick={() =>
              void c.perform(async () => {
                await c.command({ action: "bot.remove", id: s.id })
                set("id", "")
                await refresh()
              })
            }
          >
            Confirm removal
          </Button>
        </details>
      </Show>
    </section>
  )
}
