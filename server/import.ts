import { APIError } from "@cybros/agent"
import { Schema } from "effect"
import { BridgeError, type Backend } from "./nexus"

const transcript = Schema.Struct({
  title: Schema.String,
  key: Schema.String,
  history: Schema.Array(
    Schema.Struct({
      role: Schema.Literals(["user", "assistant", "system", "tool"]),
      content: Schema.String,
      prompt: Schema.optional(Schema.String),
      visibility: Schema.optional(Schema.Literals(["visible", "hidden", "excluded_from_context"])),
      status: Schema.optional(Schema.Literals(["completed", "failed", "canceled", "timed_out"])),
      created_at: Schema.optional(Schema.String),
    }),
  ),
})

export async function importConversation(backend: Backend, payload: unknown) {
  const input = Schema.decodeUnknownOption(transcript)(payload)
  if (input._tag === "None" || !/^[a-f0-9]{64}$/.test(input.value.key))
    throw new BridgeError(400, "Invalid conversation history.")
  const { title, key, history } = input.value
  if (history.length > 1000) throw new BridgeError(413, "History exceeds 1,000 turns.")
  const conversations = backend.workspace.conversations
  if (typeof conversations.importHistory !== "function")
    throw new BridgeError(503, "The running bridge needs the Nexus SDK with history import.")
  try {
    const receipt = await conversations.importHistory(
      {
        conversation: {
          title,
          answering_user_public_id: backend.agentID,
          default_runner_executor_public_id: backend.connection.runner,
        },
        history: [...history],
      },
      { idempotencyKey: key },
    )
    return { id: receipt.conversation.public_id }
  } catch (error) {
    if (error instanceof APIError && error.status === 404)
      throw new BridgeError(404, "Nexus could not find the workspace or its history-import endpoint.")
    throw error
  }
}
