import { isConflictError, isInvalidRequestError } from "@opencode/client/promise"
import { Schema } from "effect"
import { NexusCommand } from "@opencode/protocol/nexus-command"
import { BridgeError, canWrite, isPersonalDesk, ownership, readChat, type Backend } from "./nexus"
import type { BridgeConfig } from "./middleware"
import modelConfig from "../src/providers/models/default-config.json"

const PlatformReply = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), body: Schema.Json }),
  Schema.Struct({
    ok: Schema.Literal(false),
    status: Schema.Int,
    body: Schema.Json,
    headers: Schema.Record(Schema.String, Schema.String),
  }),
])

/** The browser exposes application controls, never the service's credential export or key import. */
export async function manage(b: Backend, config: BridgeConfig, value: unknown) {
  const command = Schema.decodeUnknownSync(NexusCommand)(value)

  if (
    [
      "connection.import",
      "extension.asset",
      "application.accepted",
      "application.prepare",
      "application.submit",
      "application.approve",
    ].includes(command.action)
  )
    throw new BridgeError(403, "Use the scoped conversation controls.")

  if (
    "workspace" in command &&
    command.workspace &&
    command.workspace !== b.workspaceID &&
    !["workspace.use", "bot.resume", "bot.fork", "bot.workspace"].includes(command.action)
  )
    throw new BridgeError(403, "Select this workspace before changing it.")

  if (command.action === "platform.request" || command.action === "platform.command") {
    if (command.principal !== b.humanID) throw new BridgeError(403, "The Nexus account changed.")

    const providers =
      command.action === "platform.command"
        ? command.operation.action.startsWith("provider.")
        : decodeURIComponent(command.path.split("?", 1)[0])
            .replace(/\/{2,}/g, "/")
            .startsWith("/api/v1/admin/model_providers")
    if (!modelConfig.manageModels && providers)
      throw new BridgeError(403, "Model administration is disabled by this host.")
  }

  if (command.action.startsWith("persona.") && (await b.native.account())?.id !== b.humanID)
    throw new BridgeError(403, "Sign in with this Human's Nexus account to edit its persona.")

  if (
    command.action === "extension.call" &&
    ["editor.auth.credential", "editor.auth.start", "application.upload"].includes(command.name)
  )
    throw new BridgeError(403, "This service control is not exposed to browser modules.")

  if (
    command.action === "extension.call" &&
    ["memory-review.status", "memory-review.enable", "memory-review.disable", "memory-review.resume"].includes(
      command.name,
    )
  ) {
    const target = Schema.decodeUnknownSync(
      Schema.Struct({ workspace: Schema.optional(Schema.String), conversation: Schema.String }),
    )(command.input)

    if (target.workspace && target.workspace !== b.workspaceID)
      throw new BridgeError(403, "Select this workspace before changing it.")
    const { info } = await readChat(b, target.conversation)

    if (command.name !== "memory-review.status" && (ownership(info) || !canWrite(b, info)))
      throw new BridgeError(403, "Use the owning channel or a writable conversation.")
  }

  if (command.action === "application.operation") {
    const operation = Schema.decodeUnknownSync(
      Schema.Struct({
        action: Schema.String,
        workspace: Schema.optional(Schema.String),
        conversation: Schema.optional(Schema.String),
      }),
    )(command.operation)

    if (operation.workspace && operation.workspace !== b.workspaceID)
      throw new BridgeError(403, "Select this workspace before reading it.")

    const reads = [
      "models",
      "providers",
      "adaptations",
      "rules",
      "skills",
      "prompt.show",
      "conversation",
      "history",
      "turns",
      "participants",
      "cost",
      "inputs",
      "events",
      "inbox",
      "channels",
      "routines",
      "skills.drafts",
      "subscriptions",
      "skill.show",
    ]

    const writes = [
      "personal_desk",
      "inbox.snooze",
      "inbox.done",
      "inbox.read",
      "channels.source",
      "channels.source.rm",
      "channels.attention",
      "channels.ingest",
      "channels.outbox.enqueue",
      "channels.outbox.drain",
      "subscriptions.create",
      "subscriptions.rm",
      "triggers.handback",
      "routines.create",
      "routines.update",
      "routines.toggle",
      "routines.rm",
      "skills.drafts.propose",
      "skills.drafts.approve",
      "skills.drafts.dismiss",
      "skill.push",
      "skill.remove",
    ]

    if (!reads.includes(operation.action) && !writes.includes(operation.action))
      throw new BridgeError(403, "Use the scoped conversation controls.")

    if (
      ["participants", "cost"].includes(operation.action) &&
      Object.keys(command.operation ?? {}).some((key) => !["action", "conversation"].includes(key))
    )
      throw new BridgeError(403, "This operation is read-only here.")

    if (operation.conversation) {
      const { info } = await readChat(b, operation.conversation)

      if (writes.includes(operation.action) && (ownership(info) || !canWrite(b, info)))
        throw new BridgeError(403, "Use the owning channel or a writable conversation.")
    }
  }

  if (command.action === "bot.submit") throw new BridgeError(403, "Use the scoped conversation controls.")

  if (command.action === "extension.list") return b.native.extensions()

  if (command.action === "bot.resume" || command.action === "bot.fork") {
    const info = await b.client.workspace(command.workspace).conversation(command.conversation).fetch()

    if (
      (info.metadata["opencode.bot"] !== command.id && !(command.id === "personal" && isPersonalDesk(info))) ||
      !canWrite({ ...b, workspaceActive: true }, { ...info, archived_at: null })
    )
      throw new BridgeError(403, "Select a writable conversation belonging to this Bot.")
  }

  if (command.action === "schedule.list") {
    const schedules = command.conversation
      ? (await readChat(b, command.conversation)).chat.schedules
      : b.workspace.schedules

    const page = await schedules.list({ after: command.after, limit: command.conversation ? undefined : 100 })

    const access = new Map(
      await Promise.all(
        [...new Set(page.items.flatMap((row) => (row.conversation_public_id ? [row.conversation_public_id] : [])))].map(
          async (id) => {
            const { info } = await readChat(b, id)

            return [id, canWrite(b, info) && !ownership(info)] as const
          },
        ),
      ),
    )

    return {
      ...page,
      items: page.items.map((row) => ({ ...row, writable: access.get(row.conversation_public_id ?? "") ?? false })),
    }
  }

  if (command.action === "schedule.read") {
    const { chat, info } = await readChat(b, command.conversation)

    return { ...(await chat.schedules.fetch(command.id)), writable: canWrite(b, info) && !ownership(info) }
  }

  if (command.action === "schedule.executions") {
    const { chat } = await readChat(b, command.conversation)

    return chat.schedules.executions(command.id, { after: command.after })
  }

  if (
    "conversation" in command &&
    typeof command.conversation === "string" &&
    command.action !== "bot.resume" &&
    command.action !== "bot.fork"
  ) {
    const { info } = await readChat(b, command.conversation)

    if (command.action.startsWith("memory.conversation.") && !isPersonalDesk(info))
      throw new BridgeError(403, "Select your Personal Desk to access its memory.")
    const readingMemory = command.action === "memory.conversation.list" || command.action === "memory.conversation.read"
    if (!readingMemory && (ownership(info) || !canWrite(b, info)))
      throw new BridgeError(403, "Use the owning channel or a writable conversation.")
  }

  if (
    (command.action === "schedule.create" || command.action === "schedule.update") &&
    command.approval === "bypass" &&
    config.allowBypass === false
  )
    throw new BridgeError(403, "This host requires approval.")

  return b.native
    .manage({
      payload: (command.action === "application.operation"
        ? { ...command, workspace: b.workspaceID }
        : command) as Parameters<Backend["native"]["manage"]>[0]["payload"],
      "x-nexus-origin": config.native!.origin,
      "x-nexus-member-token": (b.memberToken ?? config.token)!,
    })
    .then((result) => {
      if (command.action !== "platform.command") return result
      const reply = Schema.decodeUnknownSync(PlatformReply)(result)
      if (reply.ok) return reply.body

      const headers = new Headers({ "Cache-Control": "no-store" })
      for (const name of ["content-type", "retry-after", "location", "etag"])
        if (reply.headers[name]) headers.set(name, reply.headers[name])

      const body =
        typeof reply.body === "string" && !headers.get("content-type")?.includes("json")
          ? reply.body
          : JSON.stringify(reply.body)
      return new Response(reply.status === 304 ? null : body, { status: reply.status, headers })
    })
    .catch(async (error: unknown) => {
      if (isConflictError(error)) throw new BridgeError(409, error.message)
      if (
        command.action === "platform.command" &&
        isInvalidRequestError(error) &&
        error.message === "Sign in with this Human's Nexus account first."
      )
        throw new BridgeError(403, "Sign in with this Human's Nexus account in Settings & account.")
      if (
        command.action === "application.operation" &&
        isInvalidRequestError(error) &&
        error.message.startsWith("skill_draft_changed:")
      )
        throw new BridgeError(409, error.message)
      if (command.action === "schedule.update" && isInvalidRequestError(error)) {
        // The native service exposes Nexus refusals as InvalidRequestError.
        // Read the saved version to distinguish a stale draft from invalid fields.
        const saved = await b.workspace.conversation(command.conversation).schedules.fetch(command.id)
        if (saved.lock_version !== command.version)
          throw new BridgeError(409, "This job changed since you opened it. Refresh to review the saved job.")

        throw new BridgeError(400, error.message)
      }

      // The installed 2.4.0 service predates the schedule.defaults command.
      if (command.action === "schedule.defaults" && isInvalidRequestError(error) && error.kind === "Payload") {
        const { info } = await readChat(b, command.conversation)
        const pin = info.metadata["opencode.initial_model"]

        return { model: typeof pin === "string" ? pin : b.connection.model, approval: "ask" }
      }
      if (
        isInvalidRequestError(error) &&
        (command.action === "settings.update" ||
          command.action.startsWith("preset.") ||
          command.action.startsWith("memory.conversation."))
      )
        throw new BridgeError(400, error.message)
      throw error
    })
}
