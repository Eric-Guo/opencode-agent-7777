import type { FileNode } from "@/runtime/server/types"

type Directory = {
  expanded: boolean
  loading?: boolean
  error?: string
  entries?: ReadonlyMap<string, FileNode>
}

type FileTree = ReadonlyMap<string, Directory>

export type FileTreeEvent =
  | { type: "dir.expanded" | "dir.collapsed" | "list.started"; dir: string }
  | { type: "list.failed"; dir: string; message: string }
  | { type: "list.loaded"; dir: string; nodes: readonly FileNode[] }

export function createFileTreeState(): FileTree {
  return new Map([["", { expanded: true }]])
}

export function transitionFileTree(tree: FileTree, event: FileTreeEvent): FileTree {
  const { dir } = event
  const previous = tree.get(dir)
  const entry = previous ?? { expanded: false }
  const next = new Map(tree)
  switch (event.type) {
    case "dir.expanded":
    case "dir.collapsed": {
      const expanded = event.type === "dir.expanded"
      return previous?.expanded === expanded ? tree : next.set(dir, { ...entry, expanded })
    }
    case "list.started":
      return next.set(dir, { ...entry, loading: true, error: undefined })
    case "list.failed":
      return next.set(dir, { ...entry, loading: false, error: event.message })
    case "list.loaded": {
      const entries = new Map(event.nodes.map((node) => [node.path, node]))
      // Each listing owns its direct children. Prune only previously listed folders, since a
      // filtered tree can also contain synthesized paths that were never part of this listing.
      const removed = new Set<string>()
      for (const node of entry.entries?.values() ?? []) {
        if (node.type === "directory" && entries.get(node.path)?.type !== "directory") removed.add(node.path)
      }
      if (removed.size) {
        const prefix = dir ? dir + "/" : ""
        for (const path of tree.keys()) {
          if (path === dir || !path.startsWith(prefix)) continue
          const separator = path.indexOf("/", prefix.length)
          const child = separator < 0 ? path : path.slice(0, separator)
          if (removed.has(child)) next.delete(path)
        }
      }
      return next.set(dir, { expanded: entry.expanded, loading: false, entries })
    }
  }
}

export function selectTreeNode(tree: FileTree, path: string) {
  const parent = path.substring(0, path.lastIndexOf("/"))
  return tree.get(parent)?.entries?.get(path)
}
