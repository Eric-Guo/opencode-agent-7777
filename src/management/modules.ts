import { createSignal } from "solid-js"
import type { Nexus } from "@opencode/schema/nexus"
import type { Schema } from "effect"
import type { ManagementClient } from "./client"
import type { DockOptions, DockParams } from "./dock"

export type Slot =
  | "main"
  | "sidebar.panellist"
  | "settings.section"
  | "bots.item.config"
  | "plugins.item.config"
  | "dock.tab"
  | "task.detail"
  | "conversation.header.utilities"

export type Contribution = { element: HTMLElement; update?(props: Record<string, unknown>): void; dispose?(): void }

type SlotOptions = ({ id: string; key?: never } | { key: string; id?: never }) & {
  label?: string
  order?: number
  priority?: number
  title?: string | ((params: DockParams) => string)
  description?: string | (() => string)
}

export type UIHandle = {
  id: string
  signal: AbortSignal
  slots: {
    register(slot: Slot, options: SlotOptions, component: (props: Record<string, unknown>) => Contribution): () => void
  }
  command<T>(name: string, input?: Schema.Json): Promise<T>
  navigate(key: string): void
  refresh(): Promise<void>
  dock: { open(key: string, options?: DockOptions): void }
}

type Entry = {
  owner: string
  scope: string
  slot: Slot
  id: string
  label: string
  order: number
  title?: SlotOptions["title"]
  description?: SlotOptions["description"]
  legacyDock: boolean
  priority: number
  component: (props: Record<string, unknown>) => Contribution
}

export function createModuleHost(
  client: ManagementClient,
  navigate: (key: string) => void,
  load = (url: string): Promise<{ register(ui: UIHandle): Promise<void> | void }> => import(/* @vite-ignore */ url),
  openDock: UIHandle["dock"]["open"] = () => {},
) {
  const [entries, setEntries] = createSignal<Entry[]>([])
  const [errors, setErrors] = createSignal<Record<string, string>>({})
  const [catalogScope, setCatalogScope] = createSignal<string>()
  let catalogRevision = 0
  let inventoryRead = 0
  const modules = new Map<string, { version: string; abort: AbortController; pending?: Promise<void> }>()

  const dispose = (id: string) => {
    modules.get(id)?.abort.abort()
    modules.delete(id)
    setEntries((rows) => rows.filter((row) => row.owner !== id))
    setErrors((errors) => Object.fromEntries(Object.entries(errors).filter(([owner]) => owner !== id)))
  }

  const refresh = async (waitForRegistration = true) => {
    const scope = client.scope()
    const read = ++inventoryRead
    const inventory = await client.command<Nexus.Extension[]>({ action: "extension.list" })

    if (scope === client.scope() && read === inventoryRead) await sync(inventory, waitForRegistration)
  }

  async function sync(inventory: Nexus.Extension[], waitForRegistration = true) {
    const currentScope = client.scope()
    if (!currentScope) return
    const scope = currentScope
    inventoryRead++
    const revision = ++catalogRevision
    setCatalogScope(undefined)
    const live = inventory.filter((row) => row.active && row.webui)

    for (const [id, state] of modules)
      if (!live.some((row) => row.id === id && row.webui?.version === state.version)) dispose(id)
    const settled = Promise.all(
      live.map((row) => {
        const existing = modules.get(row.id)
        if (existing) return existing.pending
        const abort = new AbortController()
        const version = row.webui!.version
        const url = `/api/7777/modules/${encodeURIComponent(scope)}/${encodeURIComponent(row.id)}/${version}/${row.webui!.entry}`
        const pending = Promise.resolve()
          .then(register)
          .finally(() => {
            const current = modules.get(row.id)
            if (current?.pending === pending) delete current.pending
          })
        modules.set(row.id, { version, abort, pending })
        return pending

        async function register() {
          let registering = true
          try {
            if (abort.signal.aborted) return
            const module = await load(url)

            if (abort.signal.aborted || scope !== client.scope()) return
            setErrors((errors) => Object.fromEntries(Object.entries(errors).filter(([id]) => id !== row.id)))
            await module.register({
              id: row.id,
              signal: abort.signal,
              command: client.extension,
              navigate,
              // A registration may refresh the inventory before it finishes. Apply
              // that inventory without waiting on any registrations it could depend on.
              refresh: () => refresh(!registering),
              dock: {
                open(key, options) {
                  if (!abort.signal.aborted && scope === client.scope()) openDock(key, options)
                },
              },
              slots: {
                register(slot, options, component) {
                  if (abort.signal.aborted || scope !== client.scope())
                    throw new Error("This UI module has been disposed.")

                  const id = options.id ?? options.key
                  if (!id) throw new Error("A UI contribution requires an id or key.")
                  const entry: Entry = {
                    owner: row.id,
                    scope,
                    slot,
                    id,
                    label: options.label ?? id,
                    title: options.title,
                    description: options.description,
                    legacyDock: slot === "dock.tab" && !options.key && !options.title,
                    order: options.order ?? 0,
                    priority: options.priority ?? 0,
                    component,
                  }

                  if (
                    entries().some(
                      (item) => item.slot === slot && item.id === entry.id && item.priority === entry.priority,
                    )
                  )
                    throw new Error("Duplicate UI slot: " + slot + "/" + entry.id)
                  setEntries((rows) => [...rows, entry])

                  return () => setEntries((rows) => rows.filter((item) => item !== entry))
                },
              },
            })
          } catch (error) {
            if (modules.get(row.id)?.abort !== abort) return
            dispose(row.id)
            // Retain the failed version so refreshing inventory cannot repeat partial registration effects.
            modules.set(row.id, { version, abort })
            setErrors((errors) => ({ ...errors, [row.id]: error instanceof Error ? error.message : String(error) }))
          } finally {
            registering = false
          }
        }
      }),
    ).then(() => {
      if (scope === client.scope() && revision === catalogRevision) setCatalogScope(scope)
    })
    if (waitForRegistration) await settled
  }

  return {
    sync,
    catalogScope: () => (catalogScope() === client.scope() ? catalogScope() : undefined),
    refresh,
    errors,
    entries: (slot: Slot) =>
      [
        ...new Map(
          entries()
            .filter((row) => row.slot === slot && row.scope === client.scope())
            .sort((a, b) => b.priority - a.priority)
            .map((row) => [row.id, row]),
        ).values(),
      ].sort((a, b) => a.order - b.order),
    close: () => {
      inventoryRead++
      catalogRevision++
      setCatalogScope(undefined)
      for (const id of modules.keys()) dispose(id)
    },
  }
}

export type ModuleHost = ReturnType<typeof createModuleHost>
