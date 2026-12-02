import { abort } from "@opencode/util/abort"
import { batch, createSignal, untrack } from "solid-js"
import type { FileNode } from "@/runtime/server/types"
import { createFileTreeState, selectTreeNode, transitionFileTree, type FileTreeEvent } from "./tree-machine"

type TreeStoreOptions = {
  scope: () => unknown
  normalizeDir: (input: string) => string
  list: (input: string, signal: AbortSignal) => Promise<FileNode[]>
  onError: (message: string) => void
}

type Listing = { result: PromiseWithResolvers<void>; reportError: boolean }
type ActiveListing = Listing & { controller: AbortController; next?: Listing }

type DirectoryState = {
  expanded: boolean
  loading?: boolean
  loaded?: boolean
  error?: string
  children?: string[]
}

export function createFileTreeStore(options: TreeStoreOptions) {
  const [tree, setTree] = createSignal(createFileTreeState())
  const active = new Map<string, ActiveListing>()
  const dispatch = (event: FileTreeEvent) => setTree((previous) => transitionFileTree(previous, event))

  function retire(dir: string, read: ActiveListing) {
    active.delete(dir)
    abort(read.controller)
    read.result.resolve()
    read.next?.result.resolve()
  }

  function reset() {
    active.forEach((read, dir) => retire(dir, read))
    setTree(createFileTreeState())
  }

  async function start(dir: string, listing: Listing) {
    const scope = options.scope()
    const read: ActiveListing = { ...listing, controller: new AbortController() }
    active.set(dir, read)
    dispatch({ type: "list.started", dir })
    let event: Extract<FileTreeEvent, { type: "list.loaded" | "list.failed" }>
    try {
      read.controller.signal.throwIfAborted()
      const nodes = await options.list(dir, read.controller.signal)
      event = { type: "list.loaded", dir, nodes }
    } catch (error) {
      event = { type: "list.failed", dir, message: error instanceof Error ? error.message : String(error) }
    }

    // A reset or pruned folder has already aborted the read and settled both callers.
    if (active.get(dir) !== read) return
    if (options.scope() !== scope) return retire(dir, read)
    active.delete(dir)
    batch(() => {
      const state = dispatch(event)
      if (event.type === "list.loaded") {
        active.forEach((other, path) => {
          if (!state.has(path)) retire(path, other)
        })
      }
      read.result.resolve()
      if (read.next) void start(dir, read.next)
      if (event.type === "list.failed" && read.reportError) options.onError(event.message)
    })
  }

  function listDir(input: string, opts?: { force?: boolean; reportError?: boolean }): Promise<void> {
    const dir = options.normalizeDir(input)
    const read = active.get(dir)
    if (read) {
      if (!opts?.force) return read.result.promise
      // A watcher can arrive after the server took its snapshot. All such callers share one follow-up read.
      read.next ??= { result: Promise.withResolvers<void>(), reportError: opts.reportError !== false }
      return read.next.result.promise
    }
    if (!opts?.force && untrack(tree).get(dir)?.entries) return Promise.resolve()
    const listing = { result: Promise.withResolvers<void>(), reportError: opts?.reportError !== false }
    void start(dir, listing)
    return listing.result.promise
  }

  return {
    listDir,
    expandDir(input: string, behavior?: { list?: boolean }) {
      dispatch({ type: "dir.expanded", dir: options.normalizeDir(input) })
      if (behavior?.list !== false) void listDir(input)
    },
    collapseDir(input: string) {
      dispatch({ type: "dir.collapsed", dir: options.normalizeDir(input) })
    },
    dirState(input: string): DirectoryState | undefined {
      const entry = tree().get(options.normalizeDir(input))
      if (!entry) return
      return {
        expanded: entry.expanded,
        loading: entry.loading,
        error: entry.error,
        loaded: entry.entries ? true : undefined,
        get children() {
          return entry.entries && Array.from(entry.entries.keys())
        },
      }
    },
    children: (input: string) => Array.from(tree().get(options.normalizeDir(input))?.entries?.values() ?? []),
    node: (path: string) => selectTreeNode(tree(), path),
    isLoaded: (path: string) => !!tree().get(options.normalizeDir(path))?.entries,
    reset,
  }
}
