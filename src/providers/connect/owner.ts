import type { Data } from "@opencode/client/solid"
import type { OpencodeClient } from "@/runtime/server/client-compact"
import type { ModelKey, ModelOption } from "@/providers/models/models"

/** Captured by the composer so a connection cannot change a later activation's model. */
export type ConnectionOwner = {
  api: OpencodeClient
  data: Data
  directory: string
  signal: AbortSignal
  current(): boolean
  refresh(): Promise<"ready" | "failed" | "retired">
  candidates(integrationID: string): ModelOption[]
  select(integrationID: string, key: ModelKey): boolean
  observe(): () => void
}
