import { Schema } from "effect"
import { SessionMessage } from "@opencode/schema/session-message"
import { Skill } from "@opencode/schema/skill"
import { Persistence } from "@/runtime/persistence/schema"
import { SESSION_ID } from "./session-match"

const PartBase = {
  content: Schema.String,
  start: Schema.Number,
  end: Schema.Number,
}

export const TextPart = Persistence.struct({ type: Schema.Literal("text"), ...PartBase })
export type TextPart = typeof TextPart.Type

// Keep the existing single-draft storage format, including legacy attachments without a blob ID.
export const PromptAttachment = Persistence.struct({
  id: Schema.String,
  filename: Schema.String,
  mime: Schema.String,
  url: Schema.String,
  sourcePath: Persistence.optional(Schema.NonEmptyString),
  blobID: Persistence.optional(Schema.NonEmptyString),
})
export type PromptAttachment = typeof PromptAttachment.Type

// File mentions persist as overlay ranges; url retains inline data or an absolute server file URI.
const PromptFileReference = Persistence.struct({
  type: Schema.Literal("file"),
  path: Schema.String,
  ...PartBase,
  url: Persistence.optional(Schema.String),
})
export type PromptFileReference = typeof PromptFileReference.Type

export const SkillPart = Persistence.struct({
  type: Schema.Literal("skill"),
  id: Skill.ID,
  name: Skill.Name,
  ...PartBase,
})
export type SkillPart = typeof SkillPart.Type
export const PromptSkillReference = SkillPart

export const AgentPart = Persistence.struct({
  type: Schema.Literal("agent"),
  name: Schema.String,
  ...PartBase,
})
export type AgentPart = typeof AgentPart.Type

export const SessionPart = Persistence.struct({
  type: Schema.Literal("session"),
  id: Schema.String.check(Schema.isPattern(SESSION_ID)),
  ...PartBase,
})
export type SessionPart = typeof SessionPart.Type

export const PromptReference = Schema.Union([PromptFileReference, SkillPart, AgentPart, SessionPart])
export type PromptReference = typeof PromptReference.Type

const RetryModel = Persistence.struct({
  providerID: Schema.String,
  modelID: Schema.String,
  variant: Persistence.optional(Schema.String),
})
export const ComposerRetry = Persistence.struct({
  id: SessionMessage.ID,
  fingerprint: Schema.NonEmptyString,
  model: Persistence.optional(RetryModel),
})
export type ComposerRetry = typeof ComposerRetry.Type

const ReviewSide = Schema.Literals(["additions", "deletions"])
const QuoteCard = Persistence.struct({
  type: Schema.Literal("quote"),
  text: Schema.NonEmptyString,
  comment: Persistence.optional(Schema.String),
  source: Persistence.optional(Persistence.struct({ label: Schema.String, icon: Schema.String })),
})
const ReviewCard = Persistence.struct({
  type: Schema.Literal("file"),
  path: Schema.NonEmptyString,
  comment: Schema.NonEmptyString,
  selection: Persistence.optional(
    Persistence.struct({
      startLine: Schema.Number,
      startChar: Schema.Number,
      endLine: Schema.Number,
      endChar: Schema.Number,
    }),
  ),
  side: Persistence.optional(ReviewSide),
  endSide: Persistence.optional(ReviewSide),
  origin: Persistence.optional(Schema.Literals(["review", "file"])),
  preview: Persistence.optional(Schema.String),
  nexus: Persistence.optional(
    Persistence.struct({
      runner: Schema.String,
      root: Schema.String,
      base: Schema.String,
      run: Schema.String,
      turn: Schema.String,
      variant: Schema.String,
    }),
  ),
})
export const PromptCard = Schema.Union([QuoteCard, ReviewCard])
export type PromptCard = typeof PromptCard.Type

export const PromptDraft = Persistence.struct({
  prompt: Persistence.fallback(Schema.String, () => ""),
  attachments: Persistence.array(PromptAttachment),
  references: Persistence.optional(Schema.mutable(Schema.Array(PromptReference))),
  retry: Persistence.optional(ComposerRetry),
})
export type PromptDraft = typeof PromptDraft.Type
export const samePromptDraft = Schema.toEquivalence(PromptDraft)

export const ImageAttachmentPart = Persistence.struct({
  type: Schema.Literal("image"),
  id: Schema.String,
  filename: Schema.String,
  sourcePath: Persistence.optional(Schema.String),
  mime: Schema.String,
  blob: Persistence.struct({ id: Schema.String, url: Schema.String.check(Schema.isPattern(/^data:/)) }),
})
export type ImageAttachmentPart = typeof ImageAttachmentPart.Type

// History retains text, selected mentions, and inline attachments.
export const PromptHistoryEntry = Persistence.struct({
  cards: Persistence.optional(Schema.mutable(Schema.Array(PromptCard))),
  prompt: Schema.mutable(Schema.Array(Schema.Union([PromptReference, TextPart, ImageAttachmentPart]))),
})
export type PromptHistoryEntry = typeof PromptHistoryEntry.Type

export const PromptHistoryState = Persistence.struct({ entries: Persistence.array(PromptHistoryEntry) })
