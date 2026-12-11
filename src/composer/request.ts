import type { SessionPromptInput } from "@opencode/client/promise"
import { getFilename } from "@opencode/util/path"
import { parseSessionMention, serializeSessionMention } from "@opencode/util/session-mention"
import { textWithCards } from "./comment-note"
import type { PromptAttachment, PromptCard, PromptReference } from "./schema"

type PromptRequest = Pick<SessionPromptInput, "text" | "files" | "agents" | "skills" | "metadata">
type PromptRequestFile = NonNullable<PromptRequest["files"]>[number]

function serializeSessionReferences(prompt: string, references: readonly PromptReference[]) {
  if (!references.some((reference) => reference.type === "session")) return { text: prompt, references }

  const ordered = references
    .map((reference, index) => ({ reference, index }))
    .filter(
      ({ reference: { start, end } }) =>
        Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end <= prompt.length && start < end,
    )
    .sort((a, b) => a.reference.start - b.reference.start)
  const adjusted = [...references]
  let text = ""
  let position = 0
  let claimedEnd = 0
  for (const [order, { reference, index }] of ordered.entries()) {
    const { start, end } = reference
    const overlaps = start < claimedEnd || end > (ordered[order + 1]?.reference.start ?? prompt.length)
    claimedEnd = Math.max(claimedEnd, end)
    if (reference.type !== "session") {
      const shift = text.length - position
      if (shift) adjusted[index] = { ...reference, start: start + shift, end: end + shift }
      continue
    }

    // Leave conflicting ranges alone so rewriting a label cannot change another reference's target.
    if (overlaps || prompt.slice(start, end) !== reference.content) continue
    const session = parseSessionMention(reference.id)
    if (session?.id !== reference.id) continue
    const token = serializeSessionMention(session)
    if (token === reference.content) continue
    text += prompt.slice(position, start) + token
    position = end
  }
  return { text: text + prompt.slice(position), references: adjusted }
}

export function buildPromptRequest(input: {
  prompt: string
  attachments: readonly PromptAttachment[]
  references?: readonly PromptReference[]
  cards?: PromptCard[]
  command?: string
}) {
  const { text: wire, references } = serializeSessionReferences(input.prompt, input.references ?? [])
  const trimmed = wire.trimStart()
  const prefix = input.command ? trimmed.slice(`/${input.command}`.length) : trimmed
  const text = prefix.trim()
  const offset = wire.length - prefix.trimStart().length
  const mention = (reference: PromptReference) => ({
    text: reference.content,
    start: reference.start - offset,
    end: reference.end - offset,
  })
  // Selected files carry absolute server URIs; restored queue mentions may carry inline file data.
  const mentions: PromptRequestFile[] = references.flatMap((reference) =>
    reference.type !== "file" || reference.url === undefined
      ? []
      : [
          {
            uri: reference.url,
            name: getFilename(reference.path),
            mention: mention(reference),
          },
        ],
  )
  const files: PromptRequestFile[] = input.attachments.map((attachment) => ({
    uri: attachment.url,
    name: attachment.sourcePath ?? attachment.filename,
  }))
  const skills = references.flatMap((reference) =>
    reference.type === "skill" ? [{ id: reference.id, mention: mention(reference) }] : [],
  )
  const agents = references.flatMap((reference) =>
    reference.type === "agent" ? [{ name: reference.name, mention: mention(reference) }] : [],
  )
  const cards = !input.command && input.cards?.length ? input.cards : undefined
  return {
    text: cards ? textWithCards(text, cards) : text,
    ...(cards && { metadata: { displayText: text, comments: cards } }),
    files: [...mentions, ...files],
    ...(skills.length ? { skills } : {}),
    ...(agents.length ? { agents } : {}),
  } satisfies PromptRequest
}
