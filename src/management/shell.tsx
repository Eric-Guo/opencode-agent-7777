import { For, Show, Switch, Match, createEffect, onCleanup, on, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import type { WorkspaceSummary } from "@cybros/agent"
import type { Navigation } from "../nexus/navigation"
import type { ChatController } from "../nexus/controller"
import { isElectronUserAgent } from "../runtime/platform/platform-bridge"
import { createManagementClient } from "./client"
import { createModuleHost } from "./modules"
import { SlotView } from "./slot"
import { Bots } from "./bots"
import { Presets } from "./presets"
import { Plugins } from "./plugins"
import { Schedules } from "./schedules"
import { Settings } from "./settings"
import { Integrations } from "./integrations"
import { Providers } from "./providers"
import { Terminals } from "./terminals"
import { Inbox } from "./inbox"
import { Routines } from "./routines"
import { Channels } from "./channels"
import { Knowledge } from "./knowledge"
import { ModuleContext } from "./context"
import { createDock } from "./dock"
import { ConversationDockPanel } from "./conversation-dock"
import { createDockTools } from "./dock-tools"
import { SettingsScreen } from "@/settings/shell"
import { SettingsGeneral } from "@/settings/general/general"
import { useLanguage } from "@/runtime/i18n/language"
import { Updates } from "./updates"
import { TextField } from "./fields"
import modelConfig from "../providers/models/default-config.json"
import { SettingsRow } from "@/settings/row"
import { SettingsList } from "@/settings/list"
import { SettingsPanelHeader } from "@/settings/section"
import "./management.css"

export function Management(props: {
  chat: ChatController
  navigation: Navigation
  focusComposer: () => void
  header: (workspacePicker: JSX.Element) => JSX.Element
  children: JSX.Element
}) {
  const language = useLanguage()
  let conversation!: HTMLDivElement
  const client = createManagementClient(props.chat)
  const windowDrag = isElectronUserAgent(navigator.userAgent)

  const [s, set] = createStore({
    workspaces: [] as WorkspaceSummary[],
    defaultWorkspace: undefined as string | undefined,
    name: "",
    key: crypto.randomUUID(),
    terminal: null as { run: string; task: string } | null,
  })

  const dock = createDock(() => {
    const scope = client.scope()
    return scope && !props.chat.s.accessDenied ? JSON.stringify([scope, props.chat.s.id]) : undefined
  })
  const host = createModuleHost(client, props.navigation.openPage, undefined, (key, options) => {
    if (host.entries("dock.tab").some((entry) => entry.id === key && !entry.legacyDock)) dock.open(key, options)
  })
  const refresh = async () => {
    const scope = client.scope()
    const workspaces = await client.command<{ items: WorkspaceSummary[]; selected?: string }>({
      action: "workspace.list",
    })

    if (scope !== client.scope()) return
    set({ workspaces: workspaces.items ?? [], defaultWorkspace: workspaces.selected })
    await host.refresh()
  }

  createEffect(
    on(client.scope, (scope) => {
      host.close()
      set({ terminal: null, workspaces: [], defaultWorkspace: undefined })

      if (scope) void client.perform(refresh)
    }),
  )
  onCleanup(host.close)

  const open = (workspace: string, conversation: string) => {
    void props.navigation.open(workspace, conversation)
  }

  const saveDefaultWorkspace = async (workspace: string) => {
    const scope = client.scope()
    await client.command({ action: "workspace.use", workspace })
    if (client.scope() !== scope) return false
    set("defaultWorkspace", workspace)

    if (workspace !== client.workspace()) {
      await props.navigation.open(workspace, "", { keepPage: true })
      if (workspace !== client.workspace()) throw new Error("Default workspace saved. Could not open it.")
    }

    client.notice("Default workspace saved.")
    return true
  }

  const tools = createDockTools(client, dock, open)

  const desk = () =>
    void client.perform(async () => {
      const result = await client.command<{ conversation: { public_id: string } }>({
        action: "application.operation",
        operation: { action: "personal_desk" },
      })
      open(client.workspace(), result.conversation.public_id)
    })

  return (
    <ModuleContext.Provider
      value={{
        host,
        dock,
        terminal: (target) => {
          props.navigation.openPage("Terminals")
          set({ terminal: target })
        },
      }}
    >
      <div class="nexus-conversation-layout">
        <div
          ref={conversation}
          class="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)_auto_auto]"
          classList={{ invisible: !!props.navigation.page() }}
          inert={!!props.navigation.page()}
        >
          {props.header(
            <Show when={props.chat.s.connection} fallback={<span>OpenCode</span>}>
              {(connection) => (
                <select
                  class="nexus-workspace-picker"
                  aria-label={language.t("settings.workspace")}
                  value={client.workspace()}
                  disabled={props.chat.s.connecting || props.chat.s.sending || !s.workspaces.length}
                  onChange={(event) => void props.navigation.open(event.currentTarget.value)}
                >
                  <Show when={!s.workspaces.some((row) => row.public_id === client.workspace())}>
                    <option value={client.workspace() ?? ""} selected>
                      {connection().workspace}
                    </option>
                  </Show>
                  <For each={s.workspaces}>
                    {(row) => (
                      <option value={row.public_id} selected={row.public_id === client.workspace()}>
                        {row.name}
                      </option>
                    )}
                  </For>
                </select>
              )}
            </Show>,
          )}
          {props.children}
        </div>
        <ConversationDockPanel
          dock={dock}
          host={host}
          inactive={!!props.navigation.page()}
          values={() => ({
            conversation: props.chat.s.id,
            workspace: client.workspace(),
            item: props.navigation.item(),
            open,
          })}
          restoreFocus={() => conversation.querySelector<HTMLButtonElement>('[data-action="open-dock"]')?.focus()}
          tools={tools}
        />
      </div>
      <Show when={props.navigation.page()}>
        <SettingsScreen
          page={props.navigation.page()}
          host={host}
          connected={!!props.chat.s.connection}
          windowDrag={windowDrag}
          select={props.navigation.openPage}
          close={() => {
            props.navigation.openPage("")
            if (props.navigation.settingsOpener() === "composer") return props.focusComposer()
            conversation
              .querySelector<HTMLButtonElement>('[data-action="open-settings"]')
              ?.focus({ preventScroll: true })
          }}
          personalDesk={desk}
        >
          <Show when={client.state.error}>
            <p class="nexus-error" role="alert">
              {client.state.error}
            </p>
          </Show>
          <Show when={client.state.notice}>
            <p role="status">{client.state.notice}</p>
          </Show>
          <Show when={client.scope() ?? "unpaired"} keyed>
            {(_scope) => (
              <Switch
                fallback={
                  <SlotView
                    host={host}
                    slot="main"
                    id={props.navigation.page()}
                    values={{
                      conversation: props.chat.s.id,
                      workspace: client.workspace(),
                      item: props.navigation.item(),
                      open,
                    }}
                  />
                }
              >
                <Match when={props.navigation.page() === "Preferences"}>
                  <SettingsGeneral>
                    <SlotView
                      host={host}
                      slot="conversation.header.utilities"
                      values={{
                        conversation: props.chat.s.id,
                        workspace: client.workspace(),
                        item: props.navigation.item(),
                        open,
                      }}
                    />
                  </SettingsGeneral>
                </Match>
                <Match when={props.navigation.page() === "Settings"}>
                  <Settings client={client} host={host} saveDefaultWorkspace={saveDefaultWorkspace} />
                </Match>
                <Match when={props.navigation.page() === "Bots"}>
                  <Bots
                    client={client}
                    host={host}
                    open={open}
                    selected={props.navigation.item()}
                    select={(id) => props.navigation.openPage("Bots", id)}
                  />
                </Match>
                <Match when={props.navigation.page() === "Presets"}>
                  <Presets client={client} />
                </Match>
                <Match when={props.navigation.page() === "Schedules"}>
                  <Schedules
                    client={client}
                    open={open}
                    selected={props.navigation.item()}
                    select={(id) => props.navigation.openPage("Schedules", id)}
                  />
                </Match>
                <Match when={props.navigation.page() === "Plugins"}>
                  <Plugins
                    client={client}
                    host={host}
                    select={props.navigation.item()}
                    navigate={(id) => props.navigation.openPage("Plugins", id)}
                  />
                </Match>
                <Match when={props.navigation.page() === "Integrations"}>
                  <Integrations client={client} />
                </Match>
                <Match when={props.navigation.page() === "Inbox"}>
                  <Inbox
                    client={client}
                    open={open}
                    reviewDrafts={() => props.navigation.openPage("Knowledge", "skills")}
                  />
                </Match>
                <Match when={props.navigation.page() === "Routines"}>
                  <Routines client={client} open={open} />
                </Match>
                <Match when={props.navigation.page() === "Channels"}>
                  <Channels
                    client={client}
                    selected={props.navigation.item()}
                    select={(id) => props.navigation.openPage("Channels", id)}
                  />
                </Match>
                <Match when={props.navigation.page() === "Knowledge"}>
                  <Knowledge
                    client={client}
                    selected={props.navigation.item()}
                    select={(id) => props.navigation.openPage("Knowledge", id)}
                  />
                </Match>
                <Match when={modelConfig.manageModels && props.navigation.page() === "Providers"}>
                  <Providers
                    client={client}
                    onModelSelected={() => {
                      props.navigation.openPage("")
                      props.focusComposer()
                    }}
                  />
                </Match>
                <Match when={props.navigation.page() === "Terminals"}>
                  <Terminals client={client} target={s.terminal ?? undefined} />
                </Match>
                <Match when={props.navigation.page() === "Updates"}>
                  <Updates client={client} />
                </Match>
                <Match when={props.navigation.page() === "Workspaces"}>
                  <section>
                    <SettingsPanelHeader
                      title="Workspaces"
                      description="The default becomes current. Existing conversations keep their workspace."
                    />
                    <SettingsList variant="catalog">
                      <For each={s.workspaces}>
                        {(row) => (
                          <SettingsRow
                            icon={<Icon name="outline-worktree" />}
                            title={
                              <div class="nexus-settings-row-heading">
                                <span>{row.name}</span>
                                <Show when={row.public_id === client.workspace()}>
                                  <Badge>Current workspace</Badge>
                                </Show>
                                <Show when={row.public_id === s.defaultWorkspace}>
                                  <Badge variant="subtle">Default workspace</Badge>
                                </Show>
                              </div>
                            }
                            description={row.dedicated ? "Dedicated to this agent" : "Shared workspace"}
                          >
                            <div class="nexus-actions">
                              <Button
                                variant="ghost-muted"
                                onClick={() => {
                                  void props.navigation.open(row.public_id)
                                }}
                              >
                                Open workspace
                              </Button>
                              <Button
                                variant="ghost-muted"
                                disabled={client.state.busy || props.chat.s.connecting || props.chat.s.sending}
                                onClick={() => void client.perform(() => saveDefaultWorkspace(row.public_id))}
                              >
                                Use as default
                              </Button>
                            </div>
                          </SettingsRow>
                        )}
                      </For>
                    </SettingsList>
                    <form
                      class="nexus-card"
                      onSubmit={(event) => {
                        event.preventDefault()
                        void client.perform(async () => {
                          const result = await client.command<{ workspace: WorkspaceSummary }>({
                            action: "workspace.create",
                            name: s.name,
                            key: s.key,
                          })

                          set({ name: "", key: crypto.randomUUID() })
                          await props.navigation.open(result.workspace.public_id)
                        })
                      }}
                    >
                      <TextField
                        label="New dedicated workspace"
                        required
                        value={s.name}
                        onInput={(event) => set({ name: event.currentTarget.value, key: crypto.randomUUID() })}
                      />
                      <div class="nexus-actions">
                        <Button type="submit" disabled={client.state.busy}>
                          Create workspace
                        </Button>
                      </div>
                    </form>
                  </section>
                </Match>
              </Switch>
            )}
          </Show>
        </SettingsScreen>
      </Show>
      <div class="nexus-module-dock" inert={!!props.navigation.page()}>
        <SlotView
          host={host}
          slot="dock.tab"
          legacyDock
          values={{ conversation: props.chat.s.id, workspace: client.workspace(), item: props.navigation.item(), open }}
        />
      </div>
    </ModuleContext.Provider>
  )
}
