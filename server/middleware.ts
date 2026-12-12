import type { IncomingMessage, ServerResponse } from "node:http"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { activityRead, execution, field, ownedRun } from "./activity"
import { readSystemPrompt } from "./context"
import { importConversation } from "./import"
import { regenerateTitle } from "./regenerate-title"
import { exportConversation } from "./export"
import { fileBytes, outputs, outputTurn, review, restoreReview } from "./outputs"
import type { ServiceConnection } from "./native"
import { MemoryChange, MemoryConfiguration } from "./memory"
import { manage } from "./management"
import { setup } from "./setup"
import { terminal } from "./terminal"
import { isIP } from "node:net"
import type { Connect } from "vite"
import { APIError } from "@cybros/agent"
import { isConflictError, isInvalidRequestError } from "@opencode/client/promise"
import { Schema } from "effect"
import {
  BridgeError,
  discoverNative,
  editableInput,
  canManage,
  canWrite,
  conversationOptions,
  grantSite,
  ownership,
  principalInput,
  channelOwned,
  readChat,
  resolveDecision,
  snapshot,
  type Backend,
} from "./nexus"
import { openReply, sealReply } from "./reply"
import { approvalChoices, defaultInputPolicy, readModes, updateModes } from "./input-policy"
import { projectFrame, type Choices, type Resolution } from "../src/nexus/chat"
import { HISTORY_PAGE_SIZE } from "../src/nexus/session-history"

const root = "/api/7777"
function loopback(address = "") {
  const ip = address.replace(/^::ffff:/, "")
  return ip === "::1" || (isIP(ip) === 4 && ip.startsWith("127."))
}
export function localRequest(req: IncomingMessage) {
  const host = req.headers.host
  if (!host || !loopback(req.socket.remoteAddress)) return false
  const allowed = ["localhost", "127.0.0.1", "[::1]"].map((name) => name + ":" + req.socket.localPort)
  if (!allowed.includes(host) || req.headers["sec-fetch-site"] === "cross-site") return false
  const origin = req.headers.origin
  return origin === "http://" + host || (!origin && req.method === "GET")
}

async function payload(req: IncomingMessage) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new BridgeError(415, "Expected JSON.")
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1024 * 1024) throw new BridgeError(413, "Message too large.")
    chunks.push(chunk)
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString())
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed
    throw new Error("Expected object")
  } catch {
    throw new BridgeError(400, "Invalid JSON.")
  }
}
function json(res: ServerResponse, code: number, data: unknown) {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" })
  res.end(JSON.stringify(data))
}
async function stream(backend: Backend, id: string, res: ServerResponse, parentID?: string) {
  const rt = backend.realtime()
  const abort = new AbortController()
  const close = () => {
    abort.abort()
    void rt.close().catch(() => {})
  }
  res.once("close", close)
  try {
    const args = [backend.workspaceID, id, { signal: abort.signal }] as const
    const [frames, events] = await Promise.all([rt.conversationTranscript(...args), rt.conversationEvents(...args)])
    if (res.destroyed) return
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" })
    const send = (event: string, data: unknown) => {
      if (res.writableLength > 1024 * 1024) throw new Error("Stream consumer disconnected")
      res.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n")
    }
    send("ready", {})
    await Promise.race([
      (async () => {
        for await (const item of frames) {
          const frame = projectFrame(item, parentID)
          if (frame) send("frame", frame)
        }
      })(),
      (async () => {
        for await (const event of events) send("refresh", event.type)
      })(),
    ])
  } finally {
    close()
    if (res.headersSent) res.end()
  }
}

export type BridgeConfig = {
  token?: string
  allowBypass?: boolean
  iceServers?: { urls: string | string[]; username?: string; credential?: string }[]
  native?: { origin: string; connection: () => Promise<ServiceConnection> }
}

export function middleware(
  env: () => BridgeConfig | Promise<BridgeConfig>,
  connect = discoverNative,
): Connect.NextHandleFunction {
  return async (req, res, next) => {
    const url = new URL(req.url ?? "/", "http://localhost")
    if (!url.pathname.startsWith(root + "/")) return next()
    try {
      if (!localRequest(req)) throw new BridgeError(403, "Local same-origin requests only.")
      const config = await env()
      const route = url.pathname.slice(root.length)
      if (route === "/setup")
        return json(res, 200, await setup(config, req.method === "POST" ? await payload(req) : undefined))
      const moduleScope = /^\/modules\/([^/]+)\//.exec(route)?.[1]
      const scope = moduleScope
        ? decodeURIComponent(moduleScope)
        : req.headers["x-7777-scope"]
          ? decodeURIComponent(String(req.headers["x-7777-scope"]))
          : url.searchParams.get("scope")
      const selected = scope?.startsWith("[")
        ? Schema.decodeUnknownSync(
            Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String])),
          )(scope)[2]
        : (url.searchParams.get("workspace") ?? undefined)
      const b = await connect(config.native, config.token, selected)
      if (req.method === "GET" && route === "/connection") return json(res, 200, b.connection)
      if (scope !== b.connection.scope)
        throw new BridgeError(409, "The active Nexus identity or workspace changed. Reconnect.")
      if (route === "/terminals/config" && req.method === "GET")
        return json(res, 200, { iceServers: config.iceServers ?? [] })
      const body = req.method === "POST" ? await payload(req) : undefined
      if (route === "/terminals" && ["GET", "POST"].includes(req.method ?? ""))
        return json(res, 200, await terminal(b, body, url.searchParams.get("after") ?? undefined))
      if (route === "/manage" && req.method === "POST") {
        const result = await manage(b, config, body)
        if (result instanceof Response) {
          res.writeHead(result.status, Object.fromEntries(result.headers))
          res.end(await result.text())
          return
        }
        return json(res, 200, result)
      }
      const asset = /^\/modules\/[^/]+\/([^/]+)\/([^/]+)\/(.+)$/.exec(route)
      if (asset && req.method === "GET") {
        const file = Schema.decodeUnknownSync(Schema.Struct({ content: Schema.String, mime: Schema.String }))(
          await b.native.manage({
            payload: {
              action: "extension.asset",
              id: decodeURIComponent(asset[1]),
              version: asset[2],
              path: decodeURIComponent(asset[3]),
            },
          }),
        )
        res.writeHead(200, {
          "Content-Type": file.mime,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        })
        return res.end(Buffer.from(file.content, "base64"))
      }

      if (route === "/settings/kernel-tools" && req.method === "GET") {
        const tools = await b.client.tools.list()
        const described = Schema.is(Schema.Struct({ description: Schema.String }))
        return json(
          res,
          200,
          tools.map((tool) => ({
            canonical: tool.canonical_name,
            name: tool.name,
            description: described(tool.definition.function) ? tool.definition.function.description : "",
          })),
        )
      }

      if (route === "/choices" && req.method === "GET") {
        const [models, catalog, { approval_mode, ...modes }] = await Promise.all([
          b.client.models.list({ workload: "text_generation" }),
          b.native.manage({ payload: { action: "extension.call", name: "runners", input: {} } }),
          defaultInputPolicy(b),
        ])

        const runners = Schema.decodeUnknownSync(
          Schema.Struct({
            selection: Schema.NullOr(Schema.String),
            runners: Schema.Array(
              Schema.Struct({
                public_id: Schema.String,
                display_name: Schema.NullOr(Schema.String),
                own: Schema.Boolean,
                presence: Schema.String,
              }),
            ),
          }),
        )(catalog)
        return json(res, 200, {
          models: models.filter((m) => m.available && m.visible).map((m) => m.ref),
          defaultRunner: runners.selection ?? runners.runners.find((row) => row.own)?.public_id ?? null,
          runners: runners.runners.map((row) => ({
            id: row.public_id,
            name: row.display_name || row.public_id,
            own: row.own,
            presence: row.presence,
          })),
          approvals: await approvalChoices(b, approval_mode, config.allowBypass !== false),
          modes,
        } satisfies Choices)
      }

      if (route === "/chats" && req.method === "GET") {
        const archived = url.searchParams.get("archived") === "1"
        const list = b.workspace.conversations
        const query = {
          answering_user_public_id: b.agentID,
          side: false,
          order: "desc" as const,
          order_by: "last_activity_at" as const,
          limit: 12,
          after: url.searchParams.get("after") ?? undefined,
        }
        const page = archived ? await list.archived(query) : await list.list(query)
        const attention = new Set<string>()
        let after: string | undefined
        do {
          const rows = await b.client.work.attention({ workspace_public_id: b.workspaceID, view: "actionable", after })
          for (const row of rows.items) if (row.conversation_public_id) attention.add(row.conversation_public_id)
          after = rows.next_after ?? undefined
        } while (after)
        return json(res, 200, {
          items: page.items
            .filter((row) => !row.side && !row.parent && row.answering_user_public_id === b.agentID)
            .map((row) => ({
              id: row.public_id,
              working: !!row.active_turn_public_id,
              attention: attention.has(row.public_id),
              title: row.title ?? "",
              time: {
                created: Date.parse(row.created_at),
                updated: Date.parse(row.last_activity_at ?? row.updated_at),
              },
            })),
          next: page.next_after,
        })
      }
      if (route === "/chats/import" && req.method === "POST") return json(res, 201, await importConversation(b, body))
      if (route === "/chats" && req.method === "POST") {
        if (
          typeof body.title !== "string" ||
          typeof body.key !== "string" ||
          !body.key ||
          (body.runner !== null && typeof body.runner !== "string")
        )
          throw new BridgeError(400, "Invalid conversation request.")
        if (body.runner !== null && !(await b.native.runners()).some((runner) => runner.id === body.runner))
          throw new BridgeError(400, "Unknown native runner.")
        const receipt = (await b.native.manage({
          payload: {
            action: "application.open",
            workspace: b.workspaceID,
            key: body.key,
            title: body.title,
            runner: body.runner,
          },
        })) as { conversation: { public_id: string } }
        return json(res, 201, { id: receipt.conversation.public_id })
      }
      const match = /^\/chats\/([\w-]+)(?:\/([a-z-]+))?$/.exec(route)
      if (!match) throw new BridgeError(404, "Unknown chat route.")
      const [, id, action] = match
      const parentID = url.searchParams.get("parent") ?? undefined
      const transcript = url.searchParams.get("view") === "transcript"
      if (!action && req.method === "GET") {
        const run = url.searchParams.get("run")
        const [conversation, defaults] = await Promise.all([
          snapshot(b, id!, parentID, transcript, run === null ? undefined : field(run, "run")),
          url.searchParams.get("schedule") === "defaults"
            ? manage(b, config, { action: "schedule.defaults", workspace: b.workspaceID, conversation: id })
            : undefined,
        ])

        return json(res, 200, defaults ? { ...conversation, scheduleDefaults: defaults } : conversation)
      }
      const { chat, info } = await readChat(b, id!, parentID)
      if (action === "stream" && req.method === "GET") {
        if (transcript && info.archived_at) throw new BridgeError(404, "Conversation unavailable.")
        return await stream(b, id!, res, parentID ?? (transcript ? info.parent?.public_id : undefined))
      }

      if (req.method === "GET") {
        if (action === "export") return await exportConversation(chat, id!, res)
        if (action === "options") return json(res, 200, await conversationOptions(b, info))
        if (action === "system-prompt") {
          const turn = field(url.searchParams.get("turn"), "turn")
          const variant = field(url.searchParams.get("variant"), "variant")
          return json(res, 200, await readSystemPrompt(chat, turn, variant))
        }
        if (action === "raw-message")
          return json(res, 200, await chat.turns.fetch(field(url.searchParams.get("turn"), "turn")))

        if (action === "memory")
          return json(res, 200, {
            selection: Schema.decodeUnknownSync(MemoryConfiguration)(info.memory_context ?? null),
            effective: await chat.memory().bindings(),
            writable: canWrite(b, info) && !ownership(info),
          })

        if (action === "memory-collections")
          return json(
            res,
            200,
            await b.client.memoryCollections.list({ after: url.searchParams.get("after") ?? undefined }),
          )

        if (action === "history") {
          const before = Number(url.searchParams.get("before"))

          if (!Number.isSafeInteger(before) || before < 0) throw new BridgeError(400, "Invalid history cursor.")
          return json(res, 200, await chat.turns.list({ before_position: before, limit: HISTORY_PAGE_SIZE }))
        }
        if (action === "modes") {
          if (!canWrite(b, info) || ownership(info)) return json(res, 200, null)
          return json(res, 200, await readModes(b, id!))
        }
        if (action === "files" || action === "review") {
          const turn = await outputTurn(b, info, url.searchParams)
          return json(res, 200, await (action === "files" ? outputs(b, info, turn) : review(b, info, turn)))
        }
        if (action === "bytes") {
          const file = await fileBytes(b, info, url.searchParams)
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(file.name),
            "Cache-Control": "no-store",
            "Content-Security-Policy": "default-src 'none'; sandbox",
          })
          if (file.body) await pipeline(Readable.from(file.body as AsyncIterable<Uint8Array>), res)
          else res.end()
          return
        }
        return json(res, 200, await activityRead(b, info, action!, url.searchParams))
      }
      if (req.method !== "POST") throw new BridgeError(405, "Expected POST.")
      if (action !== "stop") {
        if (await channelOwned(b, info)) throw new BridgeError(403, "Continue this conversation in its channel.")
        if (info.archived_at && !["restore", "rename", "delete"].includes(action!))
          throw new BridgeError(409, "Restore this conversation first.")
      }

      if (action === "compact") {
        if (!canWrite(b, info)) throw new BridgeError(403, "Write access is required to compact this conversation.")
        // Nexus inherits the newest variant's model and reasoning configuration.
        const receipt = await chat.compact()
        return json(res, 202, { id: receipt.turn_public_id, position: receipt.position })
      }
      if (action === "regenerate-title") {
        const controller = new AbortController()
        const close = () => controller.abort()
        res.once("close", close)
        try {
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)])
          return json(res, 200, await regenerateTitle(b, info, body.title, signal))
        } finally {
          res.off("close", close)
        }
      }
      if (action === "fork") {
        if (!canWrite(b, info)) throw new BridgeError(403, "Write access is required to fork this conversation.")
        const { conversation } = await chat.fork(
          { turn_public_id: field(body.turn, "turn"), variant_public_id: field(body.variant, "variant") },
          { idempotencyKey: field(body.key, "idempotency key"), signal: AbortSignal.timeout(25_000) },
        )
        return json(res, 201, { id: conversation.public_id })
      }
      if (action === "memory") {
        if (!canWrite(b, info)) throw new BridgeError(403, "Write access is required to change memory bindings.")
        const decoded = Schema.decodeUnknownOption(MemoryChange, { onExcessProperty: "error" })(body)

        if (decoded._tag === "None") throw new BridgeError(400, "Invalid memory selection.")
        const change = decoded.value
        const names = change.selection?.bindings.map((binding) => binding.name) ?? []

        if (new Set(names).size !== names.length) throw new BridgeError(400, "Memory binding names must be unique.")
        await chat.setMemoryContext(
          change.selection ? { ...change.selection, bindings: [...change.selection.bindings] } : null,
        )

        return json(res, 200, {})
      }

      if (action === "restore-files") {
        if (!canWrite(b, info)) throw new BridgeError(403, "Write access is required to restore files.")
        const turn = await outputTurn(b, info, url.searchParams)
        await restoreReview(b, info, turn, field(body.task, "task"), field(body.receipt, "receipt"))
        return json(res, 200, {})
      }
      if (["modes", "prepare", "inputs", "execution", "promote", "decisions"].includes(action!) && !canWrite(b, info))
        throw new BridgeError(403, "This Human needs write access to the conversation.")

      if (action === "modes") return json(res, 200, await updateModes(b, id!, body))
      if (action === "inputs" || action === "prepare") {
        if (typeof body.text !== "string" || !body.text.trim()) throw new BridgeError(400, "Enter a message.")
        if (!body.key || typeof body.key !== "string" || (body.model !== null && typeof body.model !== "string"))
          throw new BridgeError(400, "Missing input key or model.")
        if (
          (body.clearModel !== undefined && (body.clearModel !== true || body.model !== null)) ||
          (body.delivery !== undefined && !["steer", "steer_now", "queue"].includes(body.delivery)) ||
          (body.approval !== undefined && !["ask", "bypass", "rules"].includes(body.approval)) ||
          (body.target !== undefined && typeof body.target !== "string")
        )
          throw new BridgeError(400, "Invalid send options.")
        const submission = {
          key: body.key,
          model: body.model,
          clearModel: body.clearModel,
          text: body.text,
          delivery: body.delivery,
          approval: body.approval,
          target: body.target,
        }
        const command = {
          key: submission.key,
          workspace: b.workspaceID,
          conversation: id!,
          text: submission.text,
          model: submission.clearModel ? null : (submission.model ?? undefined),
          delivery: submission.delivery,
          approval: submission.approval ?? "ask",
          target: submission.target,
        }
        const headers = {
          "x-nexus-origin": config.native!.origin,
          "x-nexus-member-token": (b.memberToken ?? config.token)!,
        }
        if (submission.approval === "bypass" && config.allowBypass === false)
          throw new BridgeError(403, "This installation requires approval.")
        if (action === "inputs") {
          if (typeof body.ticket !== "string") throw new BridgeError(400, "Prepare the reply before sending.")
          openReply((b.memberToken ?? config.token)!, b.connection.scope, info, submission, body.ticket)
        }
        const result = await b.native
          .manage({
            payload: { action: action === "prepare" ? "application.prepare" : "application.submit", ...command },
            ...headers,
          })
          .catch((error: unknown) => {
            if (isInvalidRequestError(error)) throw new BridgeError(400, error.message)
            if (isConflictError(error)) throw new BridgeError(409, error.message)
            throw error
          })
        if (action === "prepare") {
          return json(res, 200, {
            ticket: sealReply((b.memberToken ?? config.token)!, b.connection.scope, info, submission),
          })
        }
        const receipt = Schema.decodeUnknownSync(Schema.Struct({ input: Schema.Struct({ public_id: Schema.String }) }))(
          result,
        )
        return json(res, 202, { id: receipt.input.public_id })
      }
      if (["stop", "rename", "archive", "restore"].includes(action!) && !canManage(b, info))
        throw new BridgeError(403, "This Human needs write access to the conversation.")

      if (action === "stop") await chat.cancel()
      else if (action === "delete") {
        if (!canManage(b, info)) throw new BridgeError(403, "Write access is required to delete this conversation.")
        await chat.delete()
      } else if (action === "rename") {
        if (!Number.isSafeInteger(body.version)) throw new BridgeError(400, "Missing conversation version.")
        await chat.update({ title: field(body.title, "title").trim(), lock_version: body.version })
      } else if (action === "archive") await chat.archive()
      else if (action === "restore") await chat.unarchive()
      else if (action === "execution") await execution(b, info, body)
      else if (action === "reorder-inputs") {
        if (!canWrite(b, info)) throw new BridgeError(403, "Write access is required to reorder queued messages.")
        const { before, after } = body
        if (!Array.isArray(before) || !Array.isArray(after) || before.length < 2 || before.length !== after.length)
          throw new BridgeError(400, "Expected the original and requested queue orders.")
        const ids = new Set(before)
        if (
          ids.size !== before.length ||
          new Set(after).size !== ids.size ||
          !after.every((id) => typeof id === "string" && id.length > 0 && ids.has(id))
        )
          throw new BridgeError(400, "The requested order must contain each input exactly once.")
        const current = (await chat.inputs.list()).items.filter(principalInput)
        if (current.length !== before.length || current.some((item, index) => item.public_id !== before[index]))
          throw new BridgeError(409, "Waiting inputs changed. Refresh and try again.")
        await chat.inputs.reorder(after)
      } else if (action === "edit-input") {
        if (!canWrite(b, info)) throw new BridgeError(403, "Write access is required to edit a queued message.")
        const id = field(body.id, "input")
        if (!Number.isSafeInteger(body.version) || body.version < 0)
          throw new BridgeError(400, "Invalid input version.")
        if (typeof body.text !== "string" || !body.text.trim()) throw new BridgeError(400, "Enter a message.")
        const input = (await chat.inputs.list()).items.find((item) => item.public_id === id)
        if (!input || !editableInput(input) || input.lock_version !== body.version)
          throw new BridgeError(
            409,
            "The queued message changed or was delivered. Reopen it to edit the latest version.",
          )
        await chat.inputs.update(id, { text: body.text, expected_lock_version: body.version })
      } else if (action === "promote") {
        const candidates = (await chat.inputs.list()).items
          .filter((i) => i.state === "steering" && i.delivery_mode === "steer")
          .sort((a, b) => a.queue_position - b.queue_position)
        const input = candidates.at(-1)
        if (!input || input.public_id !== body.id || input.lock_version !== body.version)
          throw new BridgeError(409, "Waiting inputs changed. Refresh and try again.")
        await chat.inputs.update(input.public_id, {
          delivery_mode: "steer_now",
          expected_lock_version: input.lock_version,
        })
      } else if (action === "decisions") {
        if (typeof body.run !== "string" || typeof body.key !== "string" || !body.response)
          throw new BridgeError(400, "Invalid task decision.")
        const { run } = await ownedRun(b, id!, body.run)
        if (body.response.action === "site") {
          const detail = await run.task(body.key).fetch()
          if (!grantSite(detail, b.localRunner)) throw new BridgeError(403, "This site grant is unavailable.")
          await run.task(body.key).approve()
          const retained = await b.native
            .grant({ workspace: b.workspaceID, conversation: id!, run: body.run, task: body.key })
            .then(
              () => true,
              () => false,
            )
          return json(res, 200, {
            notice: retained ? undefined : "Approved this call. The site grant could not be saved for this session.",
          })
        }
        await resolveDecision(run.task(body.key), body.response as Resolution)
      } else throw new BridgeError(404, "Unknown chat action.")
      json(res, 200, {})
    } catch (error) {
      if (res.headersSent || res.destroyed) return res.end()
      if (error instanceof BridgeError) return json(res, error.status, { error: error.message })
      if (error instanceof APIError)
        return json(res, error.status, {
          error:
            error.code === "not_a_branch"
              ? "This step belongs to the main reply. Use Stop all work."
              : "Nexus: " + (error.code || error.status),
        })
      json(res, 503, {
        error: "Could not complete the Nexus request. Check the OpenCode Nexus connection.",
      })
    }
  }
}
