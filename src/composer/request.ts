import type { SessionPromptInput } from "@opencode/client/promise"
import { getFilename } from "@opencode/util/path"
import { textWithCards } from "./comment-note"
import type { PromptAttachment, PromptCard, PromptReference } from "./schema"

type PromptRequest = Pick<SessionPromptInput, "text" | "files" | "agents" | "skills" | "metadata">
type PromptRequestFile = NonNullable<PromptRequest["files"]>[number]

export function buildPromptRequest(input: {
  prompt: string
  attachments: readonly PromptAttachment[]
  references?: readonly PromptReference[]
  cards?: PromptCard[]
  command?: string
}) {
  const trimmed = input.prompt.trimStart()
  const prefix = input.command ? trimmed.slice(`/${input.command}`.length) : trimmed
  const text = prefix.trim()
  const offset = input.prompt.length - prefix.trimStart().length
  const mention = (reference: PromptReference) => ({
    text: reference.content,
    start: reference.start - offset,
    end: reference.end - offset,
  })
  // Selected files carry absolute server URIs; restored queue mentions may carry inline file data.
  const mentions: PromptRequestFile[] = (input.references ?? []).flatMap((reference) =>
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
  const skills = (input.references ?? []).flatMap((reference) =>
    reference.type === "skill" ? [{ id: reference.id, mention: mention(reference) }] : [],
  )
  const agents = (input.references ?? []).flatMap((reference) =>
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
