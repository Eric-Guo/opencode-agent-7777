import { resolveOpenInAppPath } from "@/session/files/open-in-app-path"
import { fileUrl, pathToFileUrl } from "@/workspaces/files/path"
import type { ComposerFilePart } from "./types"

export function fileReference(directory: string, path: string, source: "tree" | "search"): ComposerFilePart {
  // The tree resolves native paths (including drive-rooted paths). Search returns workspace paths.
  const url = source === "tree" ? pathToFileUrl(resolveOpenInAppPath(directory, path)) : fileUrl(directory, path)
  return { type: "file", path, url, content: `@${path}`, start: 0, end: 0 }
}
