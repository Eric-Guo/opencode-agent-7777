import type { SessionInboxUser, SessionPromptInput } from "@opencode/client/promise"
import { inlineDataUrl } from "@/runtime/persistence/base64"
import type { extractQueuedPromptEdit } from "./prompt"
import { buildPromptRequest } from "./request"
import type { PromptDraft } from "./schema"

type StoredFile = NonNullable<SessionInboxUser["payload"]["files"]>[number]
type RequestFile = NonNullable<SessionPromptInput["files"]>[number]

function storedUri(file: StoredFile) {
  return inlineDataUrl(file.mime, file.data)
}

function storedFile(file: StoredFile, mention = file.mention): RequestFile {
  return {
    uri: storedUri(file),
    source: file.source,
    name: file.name,
    description: file.description,
    mention,
  }
}

export function copyQueuedPrompt({ payload }: SessionInboxUser) {
  return {
    ...payload,
    files: payload.files?.map((file) => storedFile(file)),
    skills: payload.skills?.map(({ id, mention }) => ({ id, mention })),
  }
}

export function buildQueuedPromptEdit(
  item: SessionInboxUser,
  original: NonNullable<ReturnType<typeof extractQueuedPromptEdit>>,
  draft: PromptDraft,
): Pick<SessionPromptInput, "text" | "files" | "agents" | "skills" | "metadata"> {
  const request = buildPromptRequest(draft)
  const payload = item.payload
  const stored = payload.files ?? []
  const matched = new Set<StoredFile>()
  const files = request.files.map((file, index) => {
    if (file.mention) {
      const original = stored.find(
        (entry) => !matched.has(entry) && entry.mention?.text === file.mention?.text && storedUri(entry) === file.uri,
      )
      if (!original) return file
      matched.add(original)
      return storedFile(original, file.mention)
    }
    const attachment = draft.attachments[index - (request.files.length - draft.attachments.length)]
    const source = stored.find(
      (entry, index) =>
        !entry.mention && attachment?.id === `${item.id}:file:${index}` && storedUri(entry) === file.uri,
    )
    return source ? storedFile(source) : file
  })
  const { displayText, comments, ...metadata } = payload.metadata ?? {}
  const display = request.metadata?.displayText ?? request.text
  const cards = request.metadata?.comments ?? []
  const opaque = Array.isArray(original.opaqueComments) ? original.opaqueComments : []
  return {
    text: original.before + request.text + original.after,
    files: [
      ...files,
      ...stored.filter((file) => !file.mention && file.source.type === "uri").map((file) => storedFile(file)),
    ],
    agents: [...(payload.agents?.filter((agent) => !agent.mention) ?? []), ...(request.agents ?? [])],
    skills: [
      ...(payload.skills?.flatMap(({ id, mention }) => (mention ? [] : [{ id }])) ?? []),
      ...(request.skills ?? []),
    ],
    metadata: { ...metadata, displayText: display, comments: [...cards, ...opaque] },
  }
}
