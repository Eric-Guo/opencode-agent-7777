import { Option, Schema } from "effect"
import { createSignal } from "solid-js"
import { storageGet, storageRemove, storageSet } from "@/runtime/persistence/storage"
import { PromptDraft } from "./schema"

const Records = Schema.Array(Schema.Struct({ id: Schema.String, draft: Schema.optional(PromptDraft) }))
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Records))
const [revision, changed] = createSignal(0)

// Rune already partitions storage by account, origin, agent, directory and window.
// Keep unresolved submissions separate from the editable draft and normal history.
export function stopRecords(session: string) {
  revision()
  const raw = storageGet("sigma.stop:" + session)
  return raw ? Option.getOrElse(decode(raw), () => []) : []
}

export function saveStop(session: string, id: string, draft?: PromptDraft) {
  const records = stopRecords(session)
  const previous = records.find((record) => record.id === id)
  storageSet(
    "sigma.stop:" + session,
    JSON.stringify([...records.filter((record) => record.id !== id), { id, draft: draft ?? previous?.draft }]),
  )
  changed((value) => value + 1)
}

export function clearStop(session: string, id: string) {
  const records = stopRecords(session)
  const next = records.filter((record) => record.id !== id)
  if (next.length === records.length) return
  if (next.length) storageSet("sigma.stop:" + session, JSON.stringify(next))
  else storageRemove("sigma.stop:" + session)
  changed((value) => value + 1)
}
