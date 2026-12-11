import type { CommentCardTarget } from "@opencode/session-ui/comment-card"
import type {
  AgentPart,
  ComposerRetry,
  ImageAttachmentPart,
  PromptCard,
  PromptFileReference,
  SessionPart,
  SkillPart,
  TextPart,
} from "./schema"

export type { AgentPart, ImageAttachmentPart, SessionPart, SkillPart, TextPart } from "./schema"

// Share the rendered file-line contract, retaining the compact editor's character offsets.
export type FileSelection = NonNullable<Extract<CommentCardTarget, { type: "file" }>["selection"]> & {
  startChar: number
  endChar: number
}

type FilePartSourceText = { value: string; start: number; end: number }
export type FilePartSource =
  | { text: FilePartSourceText; type: "file"; path: string }
  | {
      text: FilePartSourceText
      type: "symbol"
      path: string
      range: { start: { line: number; character: number }; end: { line: number; character: number } }
      name: string
      kind: number
    }
  | { text: FilePartSourceText; type: "resource"; clientName: string; uri: string }

// Editor-only metadata extends the persisted reference without changing its storage format.
export interface FileAttachmentPart extends PromptFileReference {
  selection?: FileSelection
  mime?: string
  filename?: string
  source?: FilePartSource
}

export type ContentPart = TextPart | FileAttachmentPart | AgentPart | SkillPart | SessionPart | ImageAttachmentPart
export type Prompt = ContentPart[]

export type PromptModel = {
  providerID: string
  modelID: string
  variant?: string | null
}

type FileCard = Extract<PromptCard, { type: "file" }>
export type FileContextItem = Omit<FileCard, "comment"> & {
  comment?: string
  commentID?: string
  commentOrigin?: "review" | "file"
}
export type ContextItem = FileContextItem | Extract<PromptCard, { type: "quote" }>
export type ComposerCardTarget = {
  add: (card: PromptCard) => boolean
  focus: VoidFunction
}
export type PromptScope = { draftID: string } | { dir: string; id?: string }

export type ComposerStore = {
  prompt: Prompt
  cursor?: number
  model?: PromptModel
  mode?: "normal" | "shell"
  retry?: ComposerRetry
  context: {
    items: (ContextItem & { key: string })[]
  }
}

export type ComposerFilePart = FileAttachmentPart
export type ComposerAgentPart = AgentPart
export type ComposerSkillPart = SkillPart
export type ComposerAttachment = ImageAttachmentPart
export type ComposerPrompt = Prompt
export type ComposerComment = ComposerStore["context"]["items"][number]
export type ComposerPersistedState = ComposerStore

export type ComposerHistoryEntry = {
  prompt: ComposerPrompt
  metadata?: unknown
}

export type ComposerHistory = {
  entries: (mode: "normal" | "shell") => ComposerHistoryEntry[]
  hasEntries?: (mode: "normal" | "shell") => boolean
  add: (prompt: ComposerPrompt, mode: "normal" | "shell", cards?: PromptCard[]) => void
  capture?: () => unknown
  restore?: (metadata: unknown) => void
}

export type ComposerCapabilities = {
  commands?: boolean
  context?: boolean
  shell?: boolean
}

export type ComposerOption = {
  id: string
  label: string
  providerID?: string
}

type ComposerSuggestionFields = {
  id: string
  label: string
  title?: string
  trigger?: string
  description?: string
  path?: string
  keybind?: string[]
  recent?: boolean
  mention?: ComposerFilePart | ComposerAgentPart | ComposerSkillPart | SessionPart
}

export type ComposerHistorySuggestion = ComposerSuggestionFields & { kind: "history"; history: ComposerHistoryEntry }

export type ComposerSuggestion =
  | (ComposerSuggestionFields & { kind: "agent" | "command" | "file" | "reference" | "resource" | "session" | "skill" })
  | ComposerHistorySuggestion
