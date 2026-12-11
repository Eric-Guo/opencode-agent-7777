import { Button } from "@opencode/ui/button"
import { Icon, type IconProps } from "@opencode/ui/icon"
import { Menu } from "@opencode/ui/menu"
import { MenuScroll } from "@opencode/ui/menu-scroll"
import { Tabs } from "@opencode/ui/tabs"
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
  const item = (page: string, icon: IconProps["name"], label = page) => ({ page, icon, label })
  const settings = createMemo(() => ({
    label: language.t("settings.title"),
    items: [
      item("Preferences", "sliders", language.t("settings.general.title")),
      item("Settings", "settings-gear", language.t("settings.account")),
    ],
  }))
  const workspace = createMemo(() => ({
    label: language.t("settings.workspace"),
    items: [
      item("Inbox", "notifications"),
      item("Routines", "checklist"),
      item("Knowledge", "brain"),
      item("Workspaces", "outline-worktree"),
      item("Bots", "models"),
      item("Presets", "outline-brain"),
      item("Schedules", "calendar"),
      item("Personal Desk", "prompt"),
    ],
  }))
  const system = createMemo(() => ({
    label: language.t("settings.system"),
    items: [
      item("Plugins", "extensions"),
      item("Integrations", "globe"),
      item("Channels", "speech-bubble"),
      item("Terminals", "terminal"),
      ...(modelConfig.manageModels ? [item("Providers", "providers")] : []),
      item("Updates", "outline-list-changelog"),
    ],
  }))
  const extensions = createMemo(() => ({
    label: language.t("settings.extensions"),
    items: props.host.entries("sidebar.panellist").map((entry) => item(entry.id, "extensions", entry.label)),
  }))
  // Keep the built-in triggers mounted when the extension registry changes.
  const groups = createMemo(() =>
    props.connected
      ? [settings(), workspace(), system(), extensions()].filter((group) => group.items.length)
      : [settings()],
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
      data-focus-scope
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
      <Tabs
        class="nexus-settings-layout"
        orientation="vertical"
        variant="settings"
        activationMode="manual"
        value={props.page}
      >
        <header class="nexus-settings-top" data-tauri-drag-region={props.windowDrag ? "" : undefined}>
          <Button icon="arrow-left" variant="ghost-muted" class="nexus-settings-back" onClick={props.close}>
            {language.t("settings.back")}
          </Button>
          <div class="nexus-settings-compact">
            <Menu placement="bottom-end" gutter={8}>
              <Menu.Trigger as={Button} variant="outline" aria-label={language.t("settings.sections")}>
                <span>{label()}</span>
                <Icon name="chevron-down" />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Content class="nexus-settings-menu" onEscapeKeyDown={(event) => event.stopPropagation()}>
                  <MenuScroll viewportClass="nexus-settings-menu-viewport">
                    <Menu.RadioGroup value={props.page}>
                      <For each={groups()}>
                        {(group, index) => (
                          <>
                            <Show when={index() > 0}>
                              <Menu.Separator />
                            </Show>
                            <For each={group.items}>
                              {(item) => (
                                <Menu.RadioItem value={item.page} closeOnSelect onSelect={() => select(item.page)}>
                                  <Icon name={item.icon} />
                                  {item.label}
                                </Menu.RadioItem>
                              )}
                            </For>
                          </>
                        )}
                      </For>
                    </Menu.RadioGroup>
                  </MenuScroll>
                </Menu.Content>
              </Menu.Portal>
            </Menu>
          </div>
        </header>
        <aside class="nexus-settings-nav" data-scrollable>
          <Tabs.List aria-label={language.t("settings.sections")}>
            <For each={groups()}>
              {(group) => (
                <div class="nexus-settings-nav-group">
                  <div class="nexus-settings-nav-label">{group.label}</div>
                  <For each={group.items}>
                    {(item) => (
                      <Tabs.Trigger
                        value={item.page}
                        onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })}
                        onClick={() => select(item.page)}
                      >
                        <Icon name={item.icon} />
                        {item.label}
                      </Tabs.Trigger>
                    )}
                  </For>
                </div>
              )}
            </For>
          </Tabs.List>
        </aside>
        <Tabs.Content
          ref={body}
          class="nexus-management-body"
          value={props.page}
          aria-label={label()}
          data-scrollable
          tabIndex={-1}
        >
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
        </Tabs.Content>
      </Tabs>
    </div>
  )
}
