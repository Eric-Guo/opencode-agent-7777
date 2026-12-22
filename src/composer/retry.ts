import { isConflictError, type SessionPromptInput } from "@opencode/client/promise"
import { SessionMessage } from "@opencode/schema/session-message"
import { checksum } from "@opencode/util/encode"
import type { ComposerRetry } from "./schema"

type AdmissionPayload = Omit<SessionPromptInput, "id" | "metadata"> & {
  metadata: { agent: string; model?: ComposerRetry["model"] }
}

// buildPromptRequest supplies deterministic wire fields, including ordered mentions and inline bytes.
function fingerprint(server: string, payload: AdmissionPayload) {
  const raw = JSON.stringify([server, payload])
  return `${raw.length}:${checksum(raw)}`
}

export function createPromptAdmission(
  server: string | undefined,
  payload: AdmissionPayload,
  saved?: ComposerRetry,
  options: { catalogUnavailable?: boolean; idleSend?: boolean } = {},
) {
  // Before the model catalog hydrates, an unchanged draft can temporarily have no resolved model.
  // Use the saved selection only if it reconstructs the entire original request.
  const candidate =
    options.catalogUnavailable && !payload.metadata.model && saved?.model
      ? { ...payload, metadata: { ...payload.metadata, model: saved.model } }
      : payload
  // Idle Send no longer offers Queue. Try the original delivery without
  // relaxing the fingerprint or changing existing persisted receipts.
  const candidates = [candidate]
  if (options.idleSend && saved && candidate.delivery === "steer") candidates.push({ ...candidate, delivery: "queue" })
  const original =
    server && saved ? candidates.find((input) => saved.fingerprint === fingerprint(server, input)) : undefined
  const id = original && saved ? saved.id : SessionMessage.ID.create()
  const outgoing = original ?? payload
  return {
    input: { ...outgoing, id },
    replay: !!original,
    // First sends need the fingerprint only if admission fails and the draft is restored.
    retry: (error?: unknown): ComposerRetry | undefined =>
      server && !(isConflictError(error) && error.resource === id)
        ? {
            id,
            fingerprint: fingerprint(server, outgoing),
            ...(outgoing.metadata.model && { model: { ...outgoing.metadata.model } }),
          }
        : undefined,
  }
}
