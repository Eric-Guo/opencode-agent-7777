import { getFilename } from "@opencode/util/path"
import { uuid } from "@opencode/util/uuid"
import type { DirectorySdk } from "@/runtime/server/directory-client-compact"

export type AttachmentDestination = {
  upload: (file: File, signal: AbortSignal) => Promise<string>
}

// Audio is consumed by the agent's tools through a server path, rather than inline model media.
export function createAttachmentDestination({
  client,
  directory,
}: Pick<DirectorySdk, "client" | "directory">): AttachmentDestination {
  return {
    async upload(file, signal) {
      const info = await client.server.info({ signal })
      signal.throwIfAborted()
      const result = await client.experimental.file.write(
        {
          location: { directory },
          path: `${info.paths.tmp}/uploads/${uuid()}/${getFilename(file.name)}`,
          payload: file,
        },
        { signal },
      )
      return result.data.path
    },
  }
}
