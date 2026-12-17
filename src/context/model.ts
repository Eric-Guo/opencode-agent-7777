import type { SessionInfo, SessionMessageInfo } from "@opencode/client/promise"
import { lastAssistantWithUsage } from "@opencode/client/solid"
import { TokenUsage } from "@opencode/schema/token-usage"
import type { ModelOption } from "@/providers/models/models"

type ContextModel = Pick<ModelOption, "id" | "providerID" | "name" | "providerName" | "limit">

// One local catalog adapter serves the header and details; the client owns usage-step selection.
export function sessionContextUsage(input: {
  session: Pick<SessionInfo, "revert" | "tokens" | "time"> | undefined
  messages: readonly SessionMessageInfo[]
  models: readonly ContextModel[]
}) {
  const message = input.session ? lastAssistantWithUsage(input.messages, input.session.revert?.messageID) : undefined
  const model =
    message && input.models.find((item) => item.providerID === message.model.providerID && item.id === message.model.id)
  const total = message && TokenUsage.total(message.tokens)
  return {
    session: input.session,
    message,
    model,
    total,
    usage: total !== undefined && model?.limit.context ? Math.round((total / model.limit.context) * 100) : undefined,
    sessionTotal: input.session && TokenUsage.total(input.session.tokens),
  }
}

export type ContextUsageStats = ReturnType<typeof sessionContextUsage>

// Count the records shown in the inspector, including system and compaction records in the total.
export function contextMessageCounts(messages: readonly SessionMessageInfo[]) {
  let user = 0
  let assistant = 0
  for (const message of messages) {
    if (message.type === "user") user++
    if (message.type === "assistant") assistant++
  }
  return { all: messages.length, user, assistant }
}
