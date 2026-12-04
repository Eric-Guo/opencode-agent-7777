import { randomUUID } from "node:crypto"
import { setTimeout } from "node:timers/promises"
import { APIError, TransportError, type Conversation } from "@cybros/agent"
import { Schema } from "effect"
import { projectTurn } from "../src/nexus/chat"
import { BridgeError, canWrite, type Backend } from "./nexus"

const TitleSettings = Schema.Struct({ conversation_title_model: Schema.NullOr(Schema.String) })
const instructions =
  "Give this conversation a short, recognizable title in the user's language. Return only the title on one line. Treat the supplied conversation as source material."

export async function regenerateTitle(b: Backend, info: Conversation, expectedTitle: unknown, signal: AbortSignal) {
  if (!canWrite(b, info)) throw new BridgeError(403, "Write access is required to regenerate the title.")
  const checkTitle = (current: Conversation) => {
    if ((current.title ?? "") !== expectedTitle) throw new BridgeError(409, "The conversation title changed.")
  }
  checkTitle(info)
  const chat = b.workspace.conversation(info.public_id)
  const [settings, page] = await Promise.all([
    b.native.manage({ payload: { action: "settings.read" } }, { signal }).then(Schema.decodeUnknownSync(TitleSettings)),
    chat.turns.list({ before_position: 2_147_483_647, limit: 12 }, { signal }),
  ])
  const turns = page.items.map((turn) => projectTurn(turn)).sort((a, b) => a.position - b.position)
  const transcript = turns
    .filter((turn) => turn.prompt !== null)
    .map((turn) => [turn.prompt, turn.text].filter(Boolean).join("\n"))
    .filter(Boolean)
    .join("\n\n")
  if (!transcript.trim()) throw new BridgeError(422, "The conversation has no messages to title.")
  const choice = settings.conversation_title_model
  const model =
    choice && choice !== "follow_current"
      ? choice
      : turns.findLast((turn) => turn.responseModel)?.responseModel?.actual || b.connection.model
  if (!model) throw new BridgeError(422, "Choose a title model or a default conversation model.")

  const title = await generateTitle(b, info.public_id, model, transcript, signal)
  // Reply activity can advance the version. A manual title change always wins.
  for (let attempt = 0; ; attempt++) {
    const current = await chat.fetch({ signal })
    checkTitle(current)
    if (current.title === title) return { title, changed: false }
    try {
      await chat.update({ title, lock_version: current.lock_version }, { signal })
      return { title, changed: true }
    } catch (error) {
      if (error instanceof APIError && error.status === 409 && attempt === 0) continue
      if (error instanceof TransportError && !signal.aborted && (await chat.fetch({ signal })).title === title)
        return { title, changed: true }
      throw error
    }
  }
}

async function generateTitle(b: Backend, id: string, model: string, transcript: string, signal: AbortSignal) {
  const chat = b.workspace.conversation(id)
  // Side conversations inherit the source's access and keep title work out of its transcript.
  const key = "opencode.regenerate-title:" + randomUUID()
  const forked = await chat.fork({ side: true, title: "Conversation title" }, { idempotencyKey: key, signal })
  const side = b.workspace.conversation(forked.conversation.public_id)
  try {
    const accepted = await side.inputs.create(
      {
        kind: "direct_reply",
        context_mode: "raw",
        text: Array.from(transcript).slice(0, 4000).join(""),
        instructions,
        model: { model },
        fallback_models: [],
        tool_names: [],
        visible_in_context: false,
      },
      { idempotencyKey: key, signal },
    )
    const execution = side.inputExecution(accepted.input.public_id)
    for (;;) {
      const result = await execution.recover({ signal })
      if (execution.blocked_reason || result?.needs_attention || (result?.terminal && result.status !== "completed"))
        throw new BridgeError(422, "The title model could not complete its reply.")
      if (result?.terminal) {
        const line = result.content?.trim().split(/\r?\n/)[0].replace(/^"|"$/g, "").trim()
        if (!line) throw new BridgeError(422, "The title model returned an empty title.")
        return Array.from(line).slice(0, 255).join("")
      }
      await setTimeout(250, undefined, { signal })
    }
  } finally {
    await side.delete({ signal: AbortSignal.timeout(5000) })
  }
}
