import { encodeFilePath } from "@opencode/util/path"

export function pathToFileUrl(path: string) {
  return `file://${encodeFilePath(path)}`
}

export function fileUrl(directory: string, path: string) {
  const absolute = path.startsWith("/") || path.startsWith("\\\\") || /^[A-Za-z]:([\\/]|$)/.test(path)
  return pathToFileUrl(absolute ? path : `${directory.replace(/[\\/]+$/, "")}/${path}`)
}

// Markdown supplies decoded paths. Encode before URL normalization so #, ? and % stay in the filename.
export function resolveFilePath(directory: string, path: string) {
  return decodeURIComponent(new URL(fileUrl(directory, path)).pathname).replace(/^\/([a-z]:\/)/i, "$1")
}

// Watcher paths are raw filesystem paths, so preserve characters such as #, ? and %.
export function normalizeWorkspacePath(directory: string, input: string): string | undefined {
  const root = directory.replaceAll("\\", "/").replace(/\/+$/, "")
  let path = input.replaceAll("\\", "/").replace(/\/+$/, "")
  const windows = /^[A-Za-z]:/.test(root) || root.startsWith("//")
  const compare = (value: string) => (windows ? value.toLowerCase() : value)
  if (path.startsWith("/") || /^[A-Za-z]:\//.test(path)) {
    if (compare(path) === compare(root)) return ""
    if (!compare(path).startsWith(compare(root) + "/")) return
    path = path.slice(root.length + 1)
  }
  path = path.replace(/^\.\//, "")
  if (path.split("/").includes("..")) return
  return path
}
