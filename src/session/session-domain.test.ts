import { expect, test } from "bun:test"
import type { SessionMessageAssistant, SessionMessageInfo, SessionMessageUser } from "@opencode/client/promise"
import { selectDeliveredPrompts, selectSessionUserMessages } from "./session-domain"

const user = (id: string): SessionMessageUser => ({ id, type: "user", text: id, time: { created: 0 } })
const assistant = {
  id: "msg_2",
  type: "assistant",
  time: { created: 0 },
  agent: "build",
  model: { id: "model", providerID: "provider" },
  content: [],
} as SessionMessageAssistant

test("selects user messages for Undo and Redo", () => {
  const messages: SessionMessageInfo[] = [user("msg_a"), assistant, user("msg_b"), user("msg_c")]
  const users = selectSessionUserMessages(messages)

  expect(users.map((message) => message.id)).toEqual(["msg_a", "msg_b", "msg_c"])
})

test("selects delivered prompts in window order and leaves pending rows and hidden messages out", () => {
  const visible = [user("first"), assistant, user("pending"), user("last")]
  const delivered = new Map(["hidden", "last", "first"].map((id) => [id, user(id)]))
  const prompts = selectDeliveredPrompts(visible, { deliveredPrompt: (id) => delivered.get(id) })

  expect(prompts.map((prompt) => prompt.id)).toEqual(["first", "last"])
})
