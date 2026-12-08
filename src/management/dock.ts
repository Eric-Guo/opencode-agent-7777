import { createSignal } from "solid-js"
import { createStore } from "solid-js/store"

export type DockParams = Record<string, unknown>
export type DockOptions = { id?: string; params?: DockParams }
export type BeforeClose = () => boolean | void | Promise<boolean | void>
type Tab = { id: string; key: string; params: DockParams; closing?: boolean }
type TabSet = { active: string; tabs: Tab[] }

export function createDock(address: () => string | undefined) {
  const [visible, show] = createSignal(false)
  const [sets, set] = createStore<Record<string, TabSet | undefined>>({})
  const current = () => sets[address() ?? ""]
  const tabs = () => current()?.tabs ?? []
  const active = () => current()?.active ?? ""
  const handlers = new Map<string, Map<string, BeforeClose>>()

  function select(id: string) {
    const scope = address()
    if (scope && tabs().some((tab) => tab.id === id)) set(scope, "active", id)
  }

  function updateParams(id: string, params: DockParams) {
    const scope = address()
    const index = tabs().findIndex((tab) => tab.id === id)
    if (scope && index >= 0) set(scope, "tabs", index, { params })
  }

  function open(key?: string, options: DockOptions = {}) {
    const scope = address()
    if (!scope) return
    if (key) {
      const id = options.id ?? key
      const existing = tabs().findIndex((tab) => tab.id === id)
      if (existing === -1) set(scope, { tabs: [...tabs(), { id, key, params: options.params ?? {} }], active: id })
      else if (tabs()[existing].key === key) {
        if (options.params) updateParams(id, options.params)
        select(id)
      }
    }
    show(true)
  }

  function remove(scope: string, id: string) {
    const current = sets[scope]
    if (!current) return
    const index = current.tabs.findIndex((tab) => tab.id === id)
    if (index === -1) return
    const tabs = current.tabs.filter((tab) => tab.id !== id)
    const active = current.active === id ? ((tabs[index] ?? tabs[index - 1])?.id ?? "") : current.active
    set(scope, { tabs, active })
  }

  async function close(id: string) {
    const scope = address()
    if (!scope) return
    const index = tabs().findIndex((tab) => tab.id === id)
    if (index === -1 || tabs()[index].closing) return
    const handler = handlers.get(scope)?.get(id)
    if (handler) {
      set(scope, "tabs", index, "closing", true)
      const tab = tabs()[index]
      try {
        if ((await handler()) === false || !sets[scope]?.tabs.includes(tab)) return
      } finally {
        const liveIndex = sets[scope]?.tabs.findIndex((row) => row === tab) ?? -1
        if (liveIndex >= 0) set(scope, "tabs", liveIndex, "closing", false)
      }
    }
    remove(scope, id)
  }

  function beforeClose(scope: string, id: string, handler: BeforeClose) {
    if (!handlers.has(scope)) handlers.set(scope, new Map())
    const scoped = handlers.get(scope)!
    scoped.set(id, handler)
    return () => {
      if (scoped.get(id) === handler) scoped.delete(id)
      if (!scoped.size && handlers.get(scope) === scoped) handlers.delete(scope)
    }
  }

  function prune(workspaceScope: string, keys: Set<string>) {
    for (const [scope, current] of Object.entries(sets)) {
      const [owner] = JSON.parse(scope) as [string, string]
      if (owner !== workspaceScope) continue
      for (const tab of current?.tabs ?? []) if (!keys.has(tab.key)) remove(scope, tab.id)
    }
  }

  return {
    address,
    tabs,
    active,
    select,
    updateParams,
    visible,
    open,
    hide: () => show(false),
    close,
    beforeClose,
    prune,
  }
}

export type ConversationDock = ReturnType<typeof createDock>
