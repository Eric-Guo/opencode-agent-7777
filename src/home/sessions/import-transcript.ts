import type { ImportedTurn } from "@cybros/agent"
import { isRecord } from "@opencode/util/record"

function importedTurn(value: unknown, invalid: () => never): ImportedTurn {
  if (!isRecord(value)) return invalid()
  const { role, visibility, kind, created_at } = value
  const variant = value.active_variant ?? value.running_variant
  if (
    (role !== "user" && role !== "assistant" && role !== "system" && role !== "tool") ||
    (visibility !== "visible" && visibility !== "hidden" && visibility !== "excluded_from_context") ||
    (kind !== "direct_reply" && kind !== "message" && kind !== "compaction_summary") ||
    typeof created_at !== "string" ||
    !Number.isFinite(Date.parse(created_at)) ||
    (variant != null && !isRecord(variant))
  )
    return invalid()
  const content = variant?.content ?? variant?.content_preview ?? ""
  const prompt = kind === "direct_reply" ? (variant?.prompt_text ?? "") : undefined
  const status = variant?.status ?? value.status
  if (
    typeof content !== "string" ||
    (prompt !== undefined && (role !== "assistant" || typeof prompt !== "string")) ||
    (status !== "completed" &&
      status !== "failed" &&
      status !== "canceled" &&
      status !== "timed_out" &&
      status !== "pending" &&
      status !== "running")
  )
    return invalid()
  return {
    role,
    content,
    prompt,
    created_at,
    visibility: kind === "compaction_summary" && visibility === "visible" ? "excluded_from_context" : visibility,
    status: status === "pending" || status === "running" ? "canceled" : status,
  }
}

export function readTranscript(text: string, invalidMessage: string) {
  function invalid(): never {
    throw new Error(invalidMessage)
  }
  let records: unknown
  try {
    records = JSON.parse(text)
  } catch {
    return invalid()
  }
  if (!Array.isArray(records)) return invalid()
  const header = records[0]
  const end = records.at(-1)
  if (
    !isRecord(header) ||
    header.type !== "export" ||
    header.format !== "nexus.conversation.diagnostic" ||
    header.version !== 1 ||
    typeof header.conversation_public_id !== "string" ||
    !header.conversation_public_id ||
    !isRecord(end) ||
    end.type !== "end" ||
    !isRecord(end.counts)
  )
    return invalid()

  const counts = new Map<string, number>()
  const turns = new Map<number, ImportedTurn>()
  let title: string | undefined
  for (const record of records) {
    if (
      !isRecord(record) ||
      record.conversation_public_id !== header.conversation_public_id ||
      typeof record.type !== "string"
    )
      return invalid()
    counts.set(record.type, (counts.get(record.type) ?? 0) + 1)
    if (record.type === "conversation") {
      const info = record.conversation
      if (
        !isRecord(info) ||
        info.public_id !== header.conversation_public_id ||
        (info.title != null && typeof info.title !== "string")
      )
        return invalid()
      title = info.title ?? ""
    }
    if (record.type === "turn") {
      const turn = record.turn
      if (
        !isRecord(turn) ||
        typeof turn.position !== "number" ||
        !Number.isSafeInteger(turn.position) ||
        turn.position < 0 ||
        turns.has(turn.position)
      )
        return invalid()
      turns.set(turn.position, importedTurn(turn, invalid))
    }
  }
  if (
    title === undefined ||
    counts.get("conversation") !== 1 ||
    counts.get("end") !== 1 ||
    counts.get("export") !== 1 ||
    Object.keys(end.counts).length !== counts.size
  )
    return invalid()
  for (const [type, count] of counts) if (end.counts[type] !== count) return invalid()
  return { title, history: [...turns].sort(([a], [b]) => a - b).map(([, turn]) => turn) }
}
