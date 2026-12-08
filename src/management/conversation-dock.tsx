import { Button } from "@opencode/ui/button"
import { Tabs } from "@opencode/ui/tabs"
import { createEffect, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js"
import type { BeforeClose, ConversationDock, DockParams } from "./dock"
import type { ModuleHost } from "./modules"
import { useLanguage } from "@/runtime/i18n/language"

export type BuiltinDockTool = {
  key: string
  title: string | ((params: DockParams) => string)
  listed?(): boolean
  render(params: DockParams): JSX.Element
}

function caption(value: BuiltinDockTool["title"] | undefined, params: DockParams, fallback: string) {
  try {
    return (typeof value === "function" ? value(params) : value) || fallback
  } catch {
    return fallback
  }
}

export function ConversationDockPanel(props: {
  dock: ConversationDock
  host: ModuleHost
  tools: BuiltinDockTool[]
  values(): Record<string, unknown>
  inactive: boolean
  restoreFocus(): void
}) {
  const dock = props.dock
  const language = useLanguage()
  const extensions = () => props.host.entries("dock.tab").filter((entry) => !entry.legacyDock)
  const builtin = (key: string) => props.tools.find((entry) => entry.key === key)
  const extension = (key: string) => extensions().find((entry) => entry.id === key)
  const [chooser, setChooser] = createSignal(false)
  const [error, setError] = createSignal("")
  const [actions, setActions] = createSignal(new Map<string, HTMLElement>())
  const actionID = (scope: string, tab: string) => JSON.stringify([scope, tab])
  function mountActions(id: string, element: HTMLElement) {
    setActions((current) => new Map(current).set(id, element))
    return () =>
      setActions((current) => {
        if (current.get(id) !== element) return current
        const next = new Map(current)
        next.delete(id)
        return next
      })
  }

  let panel!: HTMLElement

  createEffect(() => {
    const scope = props.host.catalogScope()
    if (scope)
      dock.prune(scope, new Set([...props.tools.map((tool) => tool.key), ...extensions().map((row) => row.id)]))
  })
  createEffect(() => {
    if (!dock.visible() || props.inactive) return
    panel.focus({ preventScroll: true })
  })

  createEffect(() => {
    if (!dock.visible() || props.inactive || !dock.active()) return
    panel.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" })
  })

  createEffect(() => {
    dock.address()
    setError("")
  })

  function hide() {
    dock.hide()
    props.restoreFocus()
  }

  async function close(id: string) {
    const scope = dock.address()
    setError("")
    try {
      await dock.close(id)
      if (dock.visible() && !props.inactive && !panel.contains(document.activeElement)) panel.focus()
    } catch (error) {
      if (dock.address() === scope) setError(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <aside
      ref={panel}
      id="nexus-conversation-dock"
      class="nexus-conversation-dock"
      aria-label={language.t("dock.title")}
      tabIndex={-1}
      hidden={!dock.visible() || props.inactive || !dock.address()}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || !matchMedia("(max-width: 720px)").matches) return
        if (
          event.target instanceof HTMLElement &&
          event.target.closest("select, input[type=date], input[type=time], input[type=datetime-local], .xterm")
        )
          return
        event.preventDefault()
        hide()
      }}
    >
      <div class="nexus-dock-actions">
        <Button onClick={() => setChooser(!chooser())} aria-expanded={chooser() || !dock.tabs().length}>
          {language.t("dock.tools")}
        </Button>
        <Button onClick={hide}>{language.t("dock.hide")}</Button>
      </div>
      <Show when={error() && dock.visible() && !props.inactive}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={chooser() || !dock.tabs().length}>
        <div class="nexus-dock-chooser" aria-label={language.t("dock.available")}>
          <For each={props.tools.filter((tool) => tool.listed?.())}>
            {(tool) => (
              <Button
                onClick={() => {
                  dock.open(tool.key)
                  setChooser(false)
                }}
              >
                {caption(tool.title, {}, tool.key)}
              </Button>
            )}
          </For>
          <For each={extensions()}>
            {(entry) => {
              const description = () => caption(entry.description, {}, "")
              return (
                <div class="nexus-dock-option">
                  <Button
                    aria-description={description() || undefined}
                    onClick={() => {
                      dock.open(entry.id)
                      setChooser(false)
                    }}
                  >
                    {caption(entry.title, {}, entry.label)}
                  </Button>
                  <Show when={description()}>{(detail) => <small>{detail()}</small>}</Show>
                </div>
              )
            }}
          </For>
        </div>
      </Show>
      <Show when={props.inactive ? undefined : dock.address()} keyed>
        {(scope) => (
          <Show when={dock.tabs().length}>
            <Tabs
              variant="line"
              activationMode="manual"
              class="nexus-dock-tabs"
              value={encodeURIComponent(dock.active())}
              onChange={(key) => {
                // The shared collection can propose its first tab while a new trigger registers.
                // An actual keyboard selection has moved focus to the target trigger.
                const focus = document.activeElement
                if (panel.contains(focus) && focus?.getAttribute("data-value") === key)
                  dock.select(decodeURIComponent(key))
              }}
            >
              <Tabs.List aria-label={language.t("dock.tabs")}>
                <For each={dock.tabs()}>
                  {(tab) => {
                    const name = () => {
                      const ext = extension(tab.key)
                      return caption(builtin(tab.key)?.title ?? ext?.title, tab.params, ext?.label ?? tab.key)
                    }
                    return (
                      <Tabs.Trigger
                        value={encodeURIComponent(tab.id)}
                        onPointerDown={(event) => {
                          if (event.pointerType === "mouse") event.preventDefault()
                        }}
                        onClick={(event) => {
                          event.currentTarget.focus({ preventScroll: true })
                          dock.select(tab.id)
                        }}
                        closeButton={
                          <span class="nexus-dock-tab-controls" onMouseDown={(event) => event.stopPropagation()}>
                            {actions().get(actionID(scope, tab.id))}
                            <Tabs.CloseButton
                              disabled={tab.closing}
                              aria-label={language.t("dock.closeTab", { title: name() })}
                              onPointerDown={(event) => event.preventDefault()}
                              onClick={() => void close(tab.id)}
                            />
                          </span>
                        }
                      >
                        {name()}
                      </Tabs.Trigger>
                    )
                  }}
                </For>
              </Tabs.List>
              <For each={dock.tabs()}>
                {(tab) => (
                  <Tabs.Content value={encodeURIComponent(tab.id)} forceMount hidden={dock.active() !== tab.id}>
                    <Show
                      when={builtin(tab.key)}
                      fallback={
                        <Show when={extension(tab.key)} keyed>
                          {(entry) => (
                            <ExtensionTab
                              entry={entry}
                              mountActions={(element) => mountActions(actionID(scope, tab.id), element)}
                              values={() => ({
                                ...props.values(),
                                params: tab.params,
                                visible: dock.visible() && dock.active() === tab.id,
                              })}
                              beforeClose={(handler) => dock.beforeClose(scope, tab.id, handler)}
                              updateParams={(params) => {
                                if (dock.address() === scope) dock.updateParams(tab.id, params)
                              }}
                              close={() => {
                                if (dock.address() === scope) return close(tab.id)
                              }}
                            />
                          )}
                        </Show>
                      }
                    >
                      {(tool) => tool().render(tab.params)}
                    </Show>
                  </Tabs.Content>
                )}
              </For>
            </Tabs>
          </Show>
        )}
      </Show>
    </aside>
  )
}

type Entry = ReturnType<ModuleHost["entries"]>[number]

function ExtensionTab(props: {
  entry: Entry
  mountActions(element: HTMLElement): () => void
  values(): Record<string, unknown>
  beforeClose(handler: BeforeClose): () => void
  updateParams(params: DockParams): void
  close(): void | Promise<void>
}) {
  let container!: HTMLDivElement
  const actions = document.createElement("span")
  actions.className = "nexus-dock-tab-actions"
  let removeActions: (() => void) | undefined
  let cleanup: (() => void) | undefined
  let disposed = false
  const [error, setError] = createSignal("")
  const [mounted, setMounted] = createSignal<ReturnType<Entry["component"]>>()
  const values = () => ({
    ...props.values(),
    actions,
    close() {
      if (!disposed) return props.close()
    },
    updateParams(params: DockParams) {
      if (!disposed) props.updateParams(params)
    },
    beforeClose(handler: BeforeClose) {
      if (disposed) return
      cleanup?.()
      cleanup = props.beforeClose(handler)
    },
  })
  const fail = (error: unknown) => setError(error instanceof Error ? error.message : String(error))
  onMount(() => {
    try {
      const contribution = props.entry.component(values())
      container.append(contribution.element)
      removeActions = props.mountActions(actions)
      setMounted(contribution)
    } catch (error) {
      cleanup?.()
      fail(error)
    }
  })
  createEffect(() => {
    try {
      mounted()?.update?.(values())
    } catch (error) {
      fail(error)
    }
  })
  onCleanup(() => {
    disposed = true
    removeActions?.()
    cleanup?.()
    try {
      mounted()?.dispose?.()
    } catch (error) {
      console.error(error)
    }
  })
  return (
    <>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <div ref={container} data-module={props.entry.owner} />
    </>
  )
}
