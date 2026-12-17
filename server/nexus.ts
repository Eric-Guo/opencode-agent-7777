import { mcpTarget } from "../src/nexus/inspection"
import { nexusService, type ServiceConnection } from "./native"
import { APIError, Client, type Conversation, type Input, type ResolveTask, type TaskDetail } from "@cybros/agent"
import { RealtimeClient } from "@cybros/agent/realtime"
import { isInvalidRequestError } from "@opencode/client/promise"
import { Schema } from "effect"
import type { Connection, ConversationOptions, Decision, Resolution, Snapshot } from "../src/nexus/chat"
import { HISTORY_PAGE_SIZE, loadTurns } from "../src/nexus/session-history"
import { runTodos } from "../src/session/composer/todos"

export class BridgeError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

type Workspace = ReturnType<Client["workspace"]>
export type Backend = {
  origin: string
  client: Client
  workspace: Workspace
  workspaceID: string
  agentID: string
  connection: Connection
  native: ReturnType<typeof nexusService>
  memberToken?: string
  humanID: string
  workspaceActive: boolean
  localRunner: string | null
  fallbackModels: string[]
  realtime: () => RealtimeClient
}
export async function discoverNative(
  config?: { origin: string; connection: () => Promise<ServiceConnection> },
  token?: string,
  selectedWorkspace?: string,
) {
  if (!config) throw new BridgeError(503, "Configure a Nexus origin and pair the OpenCode service.")
  const service = nexusService(await config.connection())
  const state = await service.status()
  if (state.origin !== config.origin || state.state !== "ready" || !state.identity)
    throw new BridgeError(503, state.error ?? "Pair OpenCode with this Nexus origin in Settings.")
  const credential =
    token ??
    (await service
      .manage({ payload: { action: "extension.call", name: "editor.auth.credential", input: {} } })
      .catch((error: unknown) => {
        if (isInvalidRequestError(error) && error.message === "Connection has no member credential") return null

        throw error
      }))
  if (typeof credential !== "string" || !credential)
    throw new BridgeError(
      503,
      "Save a Human member token for this Nexus origin in the host settings or set NEXUS_MEMBER_TOKEN on the standalone server.",
    )
  const identity = state.identity
  return connectMember(state.origin, credential, {
    workspaceID: selectedWorkspace ?? identity.workspace,
    agentID: identity.agent,
    model: state.model,
    agent: identity.name,
    runner: identity.runner,
    localRunner: identity.runner,
    fallbackModels: [],
    native: service,
  })
}

async function connectMember(
  baseURL: string,
  token: string,
  runtime: Pick<Backend, "agentID" | "workspaceID" | "localRunner" | "fallbackModels" | "native"> &
    Pick<Connection, "model" | "agent" | "runner">,
): Promise<Backend> {
  const { workspaceID, agentID, model } = runtime
  const options = { baseURL, credential: token }
  const client = new Client(options)
  const profile = await client.profile.fetch()
  if (profile.member.kind !== "human")
    throw new BridgeError(403, "Use your Human member-plane token from Nexus personal token settings.")
  const workspace = client.workspace(workspaceID)
  const workspaceInfo = await workspace.fetch()
  const connection: Connection = {
    scope: JSON.stringify([options.baseURL, profile.member.public_id, workspaceID, agentID]),
    user: profile.member.display_name || profile.member.handle,
    agent: runtime.agent,
    workspace: workspaceInfo.name,
    model,
    runner: runtime.runner,
  }
  return {
    origin: baseURL,
    client,
    memberToken: token,
    ...runtime,
    humanID: profile.member.public_id,
    workspaceActive: ["active", "restoring"].includes(workspaceInfo.state),
    workspace,
    connection,
    realtime: () => new RealtimeClient(options),
  }
}
export async function readChat(
  backend: Backend,
  id: string,
  parentID?: string,
): Promise<{ chat: ReturnType<Workspace["conversation"]>; info: Conversation }> {
  const chat = backend.workspace.conversation(id)
  const info = await chat.fetch()
  if (info.workspace_public_id !== backend.workspaceID)
    throw new BridgeError(404, "This conversation is outside the selected Nexus workspace.")
  if (parentID !== undefined && info.parent?.public_id !== parentID) throw new BridgeError(404, "Unknown child.")
  return { chat, info }
}
export function isPersonalDesk(info: Conversation) {
  const bot = info.metadata["opencode.bot"] ?? info.metadata.rho_bot_public_id
  const surface = info.metadata["opencode.surface"] ?? info.metadata["rho.surface"]

  return surface === "personal_desk" && (bot === undefined || bot === "personal")
}

export function ownership(info: Conversation) {
  const bot = info.metadata["opencode.bot"] ?? info.metadata.rho_bot_public_id
  const surface = info.metadata["opencode.surface"] ?? info.metadata["rho.surface"]

  return info.side || !!info.parent || (!isPersonalDesk(info) && (!!bot || (!!surface && surface !== "desktop")))
}

export async function channelOwned(b: Backend, info: Conversation) {
  return ownership(info) || info.answering_user_public_id !== b.agentID
}

export async function conversationOptions(b: Backend, info: Conversation): Promise<ConversationOptions> {
  return {
    title: info.title ?? "",
    archived: !!info.archived_at,
    owned: await channelOwned(b, info),
    writable: canManage(b, info),
    version: info.lock_version,
  }
}

// Nexus reorders the complete set of principal-authored inputs, including bound steers.
export function principalInput(input: Input) {
  return input.origin === "person" || input.origin === "agent"
}

export function editableInput(input: Input) {
  return (
    input.origin === "person" &&
    input.role === "user" &&
    input.context_mode !== "raw" &&
    input.delivery_mode === "queue" &&
    (input.state === "pending" || input.state === "blocked") &&
    typeof input.text === "string"
  )
}

export async function snapshot(
  backend: Backend,
  id: string,
  parentID?: string,
  transcript = false,
  selectedRun?: string,
): Promise<Snapshot> {
  const { chat, info } = await readChat(backend, id, parentID)

  if (transcript && info.archived_at) throw new BridgeError(404, "Conversation unavailable.")

  // Unbounded turns.list starts at the oldest turn. A before-position window reads newest first.
  const turns = () =>
    loadTurns(
      (before_position) =>
        chat.turns.list({ before_position: before_position ?? 2_147_483_647, limit: HISTORY_PAGE_SIZE }),
      parentID ?? (transcript ? info.parent?.public_id : undefined),
    )
  const bot = info.metadata["opencode.bot"] ?? info.metadata.rho_bot_public_id
  const detail = {
    ...(await conversationOptions(backend, info)),
    runner: info.default_runner?.display_name || info.default_runner?.executor_public_id || null,
    bot: !isPersonalDesk(info) && typeof bot === "string" ? bot : undefined,
    active: info.active_turn_public_id,
    createdAt: info.created_at,
    lastActivityAt: info.last_activity_at,
    usage: info.usage_summary,
    context: info.context,
  }
  if (parentID !== undefined || transcript) {
    return { ...(await turns()), detail, busy: !!detail.active, decisions: [], pending: [], problem: null }
  }
  const [history, inputs] = await Promise.all([turns(), chat.inputs.list()])
  const pending = inputs.items.filter((item) => ["pending", "blocked", "held", "steering"].includes(item.state))
  let todos: Snapshot["todos"]
  const decisions: Decision[] = []
  let problem = pending.find((item) => item.state === "blocked")?.blocked_reason ?? null
  const { active, owned } = detail
  const activeRun = history.turns.find((turn) => turn.id === active)?.run
  const runs = new Set(
    history.turns
      .filter(
        (turn) => turn.run && (turn.id === active || ["failed", "held", "running", "pending"].includes(turn.status)),
      )
      .map((turn) => turn.run!),
  )
  if (selectedRun) runs.add(selectedRun)
  // Background asks can outlive the dialog window or the active turn.
  let after: string | undefined
  do {
    const page = await backend.client.work.attention({
      workspace_public_id: backend.workspaceID,
      view: "actionable",
      after,
    })
    for (const item of page.items) if (item.conversation_public_id === id) runs.add(item.run_public_id)
    after = page.next_after ?? undefined
  } while (after)
  for (const runID of runs) {
    const run = backend.workspace.run(runID)
    const data = await run.fetch().catch((error) => {
      if (error instanceof APIError && [404, 410].includes(error.status)) return null
      throw error
    })
    if (
      !data ||
      data.turn?.conversation_public_id !== id ||
      (data.workspace_public_id != null && data.workspace_public_id !== backend.workspaceID)
    )
      continue
    if (runID === activeRun) todos = runTodos(data.tasks)
    if (!problem && data.status !== "canceled" && (data.failure_reason || data.turn.failure_reason_key)) {
      problem = data.failure_reason ?? data.turn.failure_reason_key
    }
    if (
      !problem &&
      data.status === "needs_attention" &&
      !["approval_required", "awaiting_human"].includes(data.attention?.reason ?? "")
    )
      problem = data.attention?.reason ?? data.status
    for (const task of data.tasks.filter((t) => ["needs_approval", "awaiting_input"].includes(t.status))) {
      const detail = await run
        .task(task.key)
        .fetch()
        .catch((error) => {
          if (error instanceof APIError && [404, 410].includes(error.status)) return null
          throw error
        })
      if (!detail || !["needs_approval", "awaiting_input"].includes(detail.task.status)) continue

      decisions.push({
        key: task.key,
        run: runID,
        kind: detail.task.status === "needs_approval" ? "approval" : "ask",
        tool: detail.task.tool_alias || detail.task.tool_name,
        mcp: mcpTarget(detail.task),
        siteGrant: !owned && canWrite(backend, info) ? grantSite(detail, backend.localRunner) : undefined,
        prompt: detail.prompt,
        options: detail.options,
        multi: detail.multi,
        fields: detail.fields,
        tool_input: detail.tool_input,
        target: detail.task.target,
        effect_profile: detail.effect_profile,
      })
    }
  }
  return {
    ...history,
    todos,
    detail,
    pending: pending
      .filter(principalInput)
      .map((item) => ({
        id: item.public_id,
        text: item.text ?? item.attachments?.map((file) => file.filename).join(", ") ?? "",
        attachments: item.attachments?.length ?? 0,
        created: Date.parse(item.created_at),
        delivery: item.delivery_mode,
        state: item.state,
        position: item.queue_position,
        version: item.lock_version,
        editable: editableInput(item),
      })),
    busy: !!active || pending.length > 0 || decisions.length > 0,
    decisions,
    problem,
  }
}

export function grantSite(
  detail: {
    task: {
      tool_name: string | null
      status: string
      target: { kind: string | null; executor_public_id: string | null } | null
    }
    tool_input: TaskDetail["tool_input"]
  },
  runner: string | null,
) {
  const { task } = detail
  const url = detail.tool_input?.url
  if (
    task.status !== "needs_approval" ||
    task.tool_name !== "web_fetch" ||
    !runner ||
    task.target?.executor_public_id !== runner ||
    task.target.kind === "mcp" ||
    typeof url !== "string"
  )
    return
  // Keep the literal scheme, authority and explicit port. Never turn a credential or glob into a site grant.
  const match = /^(https?:\/\/[^/?#]+)(?:[/?#]|$)/i.exec(url)
  if (!match || /[^\x21-\x7e]|\\/.test(url) || /[@*|]/.test(match[1]) || !URL.canParse(url)) return
  return match[1]
}

// Check the Human’s standing before using the agent credential for conversation policy or a site grant.
export function canWrite(b: Backend, info: Conversation) {
  return !info.archived_at && canManage(b, info)
}

export function canManage(b: Backend, info: Conversation) {
  const level = info.access?.entries?.find((e) => e.user_public_id === b.humanID)?.level ?? info.access?.default

  return b.workspaceActive && level === "full"
}
export function resolveDecision(
  task: { approve(): Promise<unknown>; deny(): Promise<unknown>; resolve(input: ResolveTask): Promise<unknown> },
  response: Resolution,
) {
  if (response.action === "approve") return task.approve()
  if (response.action === "deny") return task.deny()
  if (response.action === "answer" && typeof response.answer === "string")
    return task.resolve({ content: response.answer })
  if (
    response.action === "answer" &&
    response.answer &&
    typeof response.answer === "object" &&
    !Array.isArray(response.answer)
  )
    return task.resolve({ answer: response.answer })
  throw new BridgeError(400, "Invalid task decision.")
}
