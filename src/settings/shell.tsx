import { Button } from "@opencode/ui/button"
import { createEffect, createMemo, For, on, onMount, Show, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { ModuleHost } from "@/management/modules"
import modelConfig from "@/providers/models/default-config.json"
import { SettingsPanelHeader } from "./section"
import "./shell.css"
import "./panels.css"

export function SettingsScreen(props: {
  page: string
  connected: boolean
  windowDrag: boolean
  host: ModuleHost
  select: (page: string) => void
  close: () => void
  personalDesk: () => void
  children: JSX.Element
}) {
  const language = useLanguage()
  const item = (page: string, icon: string, label = page) => ({ page, icon, label })
  const groups = createMemo(() =>
    [
      {
        label: language.t("settings.title"),
        items: [
          item("Preferences", "sliders", language.t("settings.general.title")),
          item("Settings", "settings-gear", language.t("settings.account")),
        ],
      },
      ...(props.connected
        ? [
            {
              label: language.t("settings.workspace"),
              items: [
                item("Inbox", "notifications"),
                item("Routines", "checklist"),
                item("Knowledge", "brain"),
                item("Workspaces", "outline-worktree"),
                item("Bots", "models"),
                item("Presets", "sliders"),
                item("Schedules", "calendar"),
                item("Personal Desk", "prompt"),
              ],
            },
            {
              label: language.t("settings.system"),
              items: [
                item("Plugins", "extensions"),
                item("Integrations", "globe"),
                item("Channels", "speech-bubble"),
                item("Terminals", "terminal"),
                ...(modelConfig.manageModels ? [item("Providers", "providers")] : []),
                item("Updates", "outline-list-changelog"),
              ],
            },
            {
              label: language.t("settings.extensions"),
              items: props.host.entries("sidebar.panellist").map((entry) => item(entry.id, "extensions", entry.label)),
            },
          ]
        : []),
    ].filter((group) => group.items.length),
  )
  const label = () =>
    groups()
      .flatMap((group) => group.items)
      .find((item) => item.page === props.page)?.label ?? props.page
  const select = (page: string) => (page === "Personal Desk" ? props.personalDesk() : props.select(page))
  let root!: HTMLDivElement
  let body!: HTMLDivElement
  onMount(() => root.focus({ preventScroll: true }))
  createEffect(
    on(
      () => props.page,
      () => body.scrollTo(0, 0),
      { defer: true },
    ),
  )

  return (
    <div
      ref={root}
      class="nexus-management"
      role="dialog"
      aria-modal="true"
      aria-label={label()}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return
        event.preventDefault()
        props.close()
      }}
    >
      <div class="nexus-settings-layout">
        <header class="nexus-settings-top" data-tauri-drag-region={props.windowDrag ? "" : undefined}>
          <Button icon="arrow-left" variant="ghost-muted" onClick={props.close}>
            {language.t("settings.back")}
          </Button>
          <select
            aria-label={language.t("settings.sections")}
            value={props.page}
            onChange={(event) => {
              const target = event.currentTarget
              select(target.value)
              target.value = props.page
            }}
          >
            <For each={groups()}>
              {(group) => (
                <optgroup label={group.label}>
                  <For each={group.items}>
                    {(item) => (
                      <option value={item.page} selected={props.page === item.page}>
                        {item.label}
                      </option>
                    )}
                  </For>
                </optgroup>
              )}
            </For>
          </select>
        </header>
        <nav class="nexus-settings-nav" aria-label={language.t("settings.sections")}>
          <For each={groups()}>
            {(group) => (
              <div>
                <h2>{group.label}</h2>
                <For each={group.items}>
                  {(item) => (
                    <Button
                      variant="ghost-muted"
                      icon={item.icon}
                      aria-current={props.page === item.page ? "page" : undefined}
                      onClick={() => select(item.page)}
                    >
                      {item.label}
                    </Button>
                  )}
                </For>
              </div>
            )}
          </For>
        </nav>
        <div ref={body} class="nexus-management-body">
          <div class="nexus-settings-content">
            <Show
              when={
                ["Plugins", "Settings"].includes(props.page) ||
                props.host.entries("main").some((entry) => entry.id === props.page)
              }
            >
              <SettingsPanelHeader title={label()} />
            </Show>
            {props.children}
          </div>
        </div>
      </div>
    </div>
  )
}
