import { expect, test } from "bun:test"
import { Client } from "@cybros/agent"
import { RealtimeClient } from "@cybros/agent/realtime"
import { manage } from "./management"
import { defaultInputPolicy } from "./input-policy"
import { nexusService } from "./native"
import { terminal } from "./terminal"
import type { Backend } from "./nexus"

test("management binds Human platform calls and workspace reads without exposing credentials", async () => {
  const calls: unknown[] = []
  const reads: string[] = []
  const terminalWrites: string[] = []
  const terminalTask = {
    key: "terminal",
    kind: "tool_call",
    tool_name: "terminal",
    status: "running",
    lifetime: "run",
    wake: "none",
    visibility: "public",
  }
  const traces = new Map([
    ["terminal-run", [terminalTask]],
    ["rho-terminal", [{ ...terminalTask, key: "call_tool" }]],
    ["unrelated", [{ ...terminalTask, key: "other" }]],
    ["mixed", [terminalTask, { ...terminalTask, key: "read", tool_name: "read" }]],
    ["finished", [{ ...terminalTask, status: "timed_out" }]],
  ])

  using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)

      if (url.pathname.startsWith("/agent_api/")) {
        expect(request.headers.get("authorization")).toBe("Bearer human-token")
        reads.push(url.pathname + url.search)

        if (url.pathname.endsWith("/runs"))
          return Response.json({
            runs: (url.searchParams.get("after") === "empty" ? ["mixed"] : ["vanished", ...traces.keys()]).map(
              (public_id) => ({ public_id, status: "running" }),
            ),
            pagination: { next_after: "older-terminal" },
          })

        if (url.pathname.endsWith("/runs/vanished"))
          return Response.json({ error: { code: "not_found" } }, { status: 404 })

        const tasks = traces.get(url.pathname.split("/").at(-1)!)
        if (tasks)
          return Response.json({
            run: {
              public_id: url.pathname.split("/").at(-1),
              status: "running",
              turn: { status: "running" },
              created_at: "now",
              tasks,
            },
          })

        if (url.pathname.endsWith("/runs/terminal-run/stop")) {
          expect(request.method).toBe("POST")
          expect(await request.json()).toEqual({ force: true })
          terminalWrites.push("force-stop")

          return Response.json({ run: { public_id: "terminal-run", status: "stopped", turn: { status: "stopped" } } })
        }

        const conversation = /\/runs\/(conversation|read-only|writable|revoked)-run$/.exec(url.pathname)?.[1]

        if (conversation)
          return Response.json({
            run: {
              public_id: url.pathname.split("/").at(-1),
              status: "running",
              turn: {
                status: "running",
                conversation_public_id: conversation,
              },
              tasks: [terminalTask],
            },
          })

        if (url.pathname.endsWith("/tasks/terminal/cancel") || url.pathname.endsWith("/tasks/terminal/approve")) {
          expect(request.method).toBe("POST")
          const action = url.pathname.split("/").at(-1)!
          terminalWrites.push(action)

          return Response.json({ task: { ...terminalTask, status: action === "cancel" ? "canceled" : "running" } })
        }

        if (url.pathname.endsWith("/runs/foreign"))
          return Response.json({
            run: { public_id: "foreign", workspace_public_id: "other", status: "running", tasks: [terminalTask] },
          })

        if (url.pathname.endsWith("/tasks/terminal")) return Response.json({ task: terminalTask })

        if (
          ["conversation", "read-only", "writable", "revoked", "desk"].some((id) => url.pathname.endsWith("/conversations/" + id))
        )
          return Response.json({
            conversation: {
              public_id: url.pathname.split("/").at(-1),
              workspace_public_id: "workspace",
              answering_user_public_id: url.pathname.endsWith("/conversation") ? "other" : "agent",
              archived_at: url.pathname.endsWith("/conversation") ? "now" : null,
              side: false,
              lock_version: 0,
              context_revision: 0,
              created_at: "now",
              updated_at: "now",
              metadata: url.pathname.endsWith("/desk")
                ? { "opencode.surface": "personal_desk" }
                : url.pathname.endsWith("/writable")
                  ? { "opencode.initial_model": "provider/opening" }
                  : url.pathname.endsWith("/conversation")
                    ? { "opencode.bot": "private" }
                    : {},
              input_queue: { limit: 100, held: 0 },
              usage_summary: {
                request_count: 0,
                input_tokens: 0,
                cache_read_tokens: 0,
                uncached_input_tokens: 0,
                cache_creation_tokens: 0,
                output_tokens: 0,
                reasoning_tokens: 0,
                total_tokens: 0,
                cost_amount: "0",
                cost_complete: true,
              },
              access: {
                default: url.pathname.endsWith("/read-only") || url.pathname.endsWith("/desk") ? "read" : "full",
                entries: url.pathname.endsWith("/revoked")
                  ? [{ user_public_id: "human", handle: "@human", kind: "human", level: "none" }]
                  : [],
              },
              effective_memory_context: {},
              agent_configuration_present: false,
              cost_limit_reached: false,
            },
          })

        if (url.pathname.endsWith("/executions"))
          return Response.json({ executions: [], pagination: { next_after: null, last_cursor: null } })

        if (url.pathname.endsWith("/conversations/writable/schedules/job"))
          return Response.json({
            schedule: {
              workspace_public_id: "workspace",
              public_id: "job",
              prompt: "Saved prompt",
              rule: { kind: "daily", local_time: "09:00", time_zone: "UTC" },
              wake: "auto",
              status: "active",
              lock_version: 4,
            },
          })

        return Response.json({ schedules: [], pagination: { next_after: null } })
      }

      expect(request.headers.get("authorization")).toBe("Basic " + btoa("opencode:service-password"))

      if (url.pathname === "/api/experimental/nexus/extensions") {
        expect(request.method).toBe("GET")
        reads.push(url.pathname)

        return Response.json([])
      }

      if (url.pathname === "/api/experimental/nexus/runners") return Response.json([{ id: "runner", name: "Local" }])

      const body = await request.json()
      calls.push(body)

      if (body.action === "platform.command" && body.operation?.action === "provider.list")
        return Response.json(
          { _tag: "InvalidRequestError", message: "Sign in with this Human's Nexus account first." },
          { status: 400 },
        )

      if (body.action === "platform.command")
        return Response.json({
          ok: false,
          status: 503,
          body: "later",
          headers: { "content-type": "text/plain", "retry-after": "3", "set-cookie": "private" },
        })
      if (body.action === "memory.conversation.list") return Response.json([{ path: "speaker/note" }])
      if (body.action === "application.operation" && body.operation.action === "skill.remove")
        return Response.json({ _tag: "ConflictError", message: "Reviewed version changed" }, { status: 409 })
      if (body.operation?.action === "skills.drafts.approve") {
        return Response.json(
          { _tag: "InvalidRequestError", message: "skill_draft_changed: Refresh and review the current skill draft" },
          { status: 400 },
        )
      }

      if (body.operation?.action === "terminal.open") {
        expect(request.headers.get("x-nexus-member-token")).toBeNull()

        return Response.json({ run: "terminal-run", task: "terminal" })
      }

      if (["terminal.realtime", "terminal.answer"].includes(body.operation?.action)) {
        expect(request.headers.get("x-nexus-member-token")).toBeNull()

        return Response.json({ status: "active" })
      }

      if (body.action === "settings.update")
        return Response.json(
          { _tag: "InvalidRequestError", message: "Unknown adaptation row: retired" },
          { status: 400 },
        )

      if (body.action === "schedule.defaults")
        return Response.json(
          { _tag: "InvalidRequestError", kind: "Payload", message: "Unknown schedule action" },
          { status: 400 },
        )

      if (body.action === "schedule.update")
        return Response.json({ _tag: "InvalidRequestError", message: "Update refused" }, { status: 400 })

      if (body.action === "application.defaults")
        return Response.json({ code_mode: false, subagent: false, available: true, code_mode_available: false })
      expect(request.headers.get("x-nexus-member-token")).toBe("human-token")

      return Response.json({ saved: true })
    },
  })

  const client = new Client({ baseURL: server.url.origin, credential: "human-token" })

  const config = {
    token: "human-token",
    allowBypass: false,
    native: {
      origin: server.url.origin,
      connection: async () => ({ url: server.url.origin, password: "service-password" }),
    },
  }

  const b: Backend = {
    origin: server.url.origin,
    client,
    workspace: client.workspace("workspace"),
    workspaceID: "workspace",
    agentID: "agent",
    humanID: "human",
    connection: {
      scope: "scope",
      workspace: "workspace",
      agent: "Agent",
      user: "Human",
      model: "provider/model",
      runner: null,
    },
    native: nexusService(await config.native.connection()),
    workspaceActive: true,
    localRunner: null,
    fallbackModels: [],
    realtime: () => new RealtimeClient({ baseURL: server.url.origin, credential: "human-token" }),
  }

  const unavailable = await manage(b, config, {
    action: "platform.command",
    principal: "human",
    operation: { action: "deployment.get" },
  })
  if (!(unavailable instanceof Response)) throw new Error("Expected an upstream HTTP response")
  expect(unavailable.status).toBe(503)
  expect(unavailable.headers.get("retry-after")).toBe("3")
  expect(unavailable.headers.has("set-cookie")).toBe(false)
  expect(await unavailable.text()).toBe("later")
  await expect(
    manage(b, config, { action: "platform.command", principal: "human", operation: { action: "provider.list" } }),
  ).rejects.toMatchObject({ status: 403, message: "Sign in with this Human's Nexus account in Settings & account." })
  const memory = { workspace: "workspace", conversation: "desk" }
  expect(await manage(b, config, { ...memory, action: "memory.conversation.list" })).toEqual([{ path: "speaker/note" }])
  await expect(
    manage(b, config, { ...memory, conversation: "writable", action: "memory.conversation.list" }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    manage(b, config, {
      ...memory,
      action: "memory.conversation.write",
      path: "speaker/note",
      content: "mine",
      collection: null,
      id: null,
      version: null,
    }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    manage(b, config, {
      action: "application.operation",
      operation: { action: "skill.remove", name: "guide", reviewed: { collection: "col", id: "doc", version: 3 } },
    }),
  ).rejects.toMatchObject({ status: 409 })
  await expect(
    manage(b, config, { action: "extension.call", name: "editor.auth.credential", input: {} }),
  ).rejects.toThrow("not exposed")
  await expect(
    manage(b, config, {
      action: "platform.request",
      principal: "other",
      path: "/api/v1/admin/model_providers",
      method: "GET",
    }),
  ).rejects.toThrow("account changed")
  await expect(manage(b, config, { action: "memory.collections", workspace: "other" })).rejects.toThrow(
    "Select this workspace",
  )
  await expect(
    manage(b, config, { action: "application.operation", operation: { action: "models", workspace: "other" } }),
  ).rejects.toThrow("Select this workspace")
  await expect(
    manage(b, config, {
      action: "application.operation",
      operation: { action: "participants", conversation: "conversation", entries: [] },
    }),
  ).rejects.toThrow("read-only")
  await expect(
    manage(b, config, {
      action: "application.operation",
      operation: { action: "inbox.snooze", conversation: "read-only", until_at: null },
    }),
  ).rejects.toThrow("writable conversation")
  await expect(
    manage(b, config, {
      action: "application.operation",
      operation: { action: "inbox.snooze", conversation: "conversation", until_at: null },
    }),
  ).rejects.toThrow("writable conversation")
  await expect(
    manage(b, config, {
      action: "application.operation",
      operation: { action: "channels.source.rm", workspace: "other", source_key: "webhook" },
    }),
  ).rejects.toThrow("Select this workspace")
  expect(
    await manage(b, config, {
      action: "application.operation",
      operation: { action: "inbox.snooze", conversation: "writable", until_at: null },
    }),
  ).toEqual({ saved: true })
  expect(calls.at(-1)).toMatchObject({ operation: { action: "inbox.snooze", conversation: "writable" } })
  expect(await manage(b, config, { action: "application.operation", operation: { action: "inbox" } })).toEqual({
    saved: true,
  })
  expect(calls.at(-1)).toEqual({
    action: "application.operation",
    workspace: "workspace",
    operation: { action: "inbox" },
  })
  await expect(
    manage(b, config, { action: "application.operation", workspace: "other", operation: { action: "skills.drafts" } }),
  ).rejects.toMatchObject({ status: 403 })
  const approval = { action: "skills.drafts.approve", public_id: "proposed", revision: "reviewed" }
  await expect(manage(b, config, { action: "application.operation", operation: approval })).rejects.toMatchObject({
    status: 409,
    message: "skill_draft_changed: Refresh and review the current skill draft",
  })
  expect(calls.at(-1)).toEqual({ action: "application.operation", workspace: "workspace", operation: approval })

  calls.length = 0
  expect(await manage(b, config, { action: "extension.list" })).toEqual([])
  expect(reads.at(-1)).toBe("/api/experimental/nexus/extensions")
  expect(calls).toEqual([])
  expect(await manage(b, config, { action: "workspace.list" })).toEqual({ saved: true })
  expect(calls).toEqual([{ action: "workspace.list" }])
  await expect(
    manage(b, config, { action: "settings.update", patch: { adaptations: "retired" } }),
  ).rejects.toMatchObject({
    status: 400,
    message: "Unknown adaptation row: retired",
  })
  expect(await defaultInputPolicy(b)).toEqual({
    code_mode: false,
    subagent: false,
    available: true,
    code_mode_available: false,
  })
  expect(await manage(b, config, { action: "schedule.defaults", conversation: "writable" })).toEqual({
    model: "provider/opening",
    approval: "ask",
  })
  expect(await manage(b, config, { action: "schedule.list", conversation: "conversation" })).toMatchObject({
    items: [],
  })
  expect(reads.at(-1)).toEndWith("/conversations/conversation/schedules")
  expect(await manage(b, config, { action: "schedule.list", after: "second" })).toMatchObject({ items: [] })
  const workspacePage = new URL(reads.at(-1)!, server.url)
  expect(workspacePage.pathname).toEndWith("/workspaces/workspace/schedules")
  expect(workspacePage.searchParams.get("limit")).toBe("100")
  expect(workspacePage.searchParams.get("after")).toBe("second")
  expect(
    await manage(b, config, { action: "schedule.executions", conversation: "conversation", id: "job", after: "older" }),
  ).toMatchObject({ items: [] })
  expect(reads.at(-1)).toEndWith("/schedules/job/executions?after=older")
  const edit = { action: "schedule.update", conversation: "writable", id: "job", prompt: "New prompt" }
  await expect(manage(b, config, { ...edit, version: 3 })).rejects.toMatchObject({ status: 409 })
  await expect(manage(b, config, { ...edit, version: 4 })).rejects.toMatchObject({
    status: 400,
    message: "Update refused",
  })
  expect(await terminal(b, { action: "create", runner: "runner", key: "one-terminal" })).toEqual({
    run: "terminal-run",
    task: "terminal",
  })
  expect(calls.at(-1)).toEqual({
    action: "application.operation",
    workspace: "workspace",
    operation: { action: "terminal.open", runner: "runner", key: "one-terminal" },
  })
  const before = calls.length

  await expect(terminal(b, { action: "create", runner: "other", key: "bad" })).rejects.toThrow("Unknown runner")
  await expect(
    terminal({ ...b, workspaceActive: false }, { action: "create", runner: "runner", key: "bad" }),
  ).rejects.toThrow("active workspace")
  expect(calls).toHaveLength(before)
  expect(await terminal(b, undefined, "cursor")).toEqual({
    items: [
      { run: "terminal-run", task: "terminal", status: "running", created: "now" },
      { run: "rho-terminal", task: "call_tool", status: "running", created: "now" },
    ],
    next: "older-terminal",
  })
  expect(
    Object.fromEntries(
      new URL(reads.find((url) => url.includes("/runs?") && url.includes("after=cursor"))!, server.url).searchParams,
    ),
  ).toEqual({
    kind: "standalone",
    tool_name: "terminal",
    after: "cursor",
    limit: "20",
    order: "desc",
  })
  expect(await terminal(b, undefined, "empty")).toEqual({ items: [], next: "older-terminal" })
  expect(await terminal(b, { action: "read", run: "terminal-run", task: "terminal" })).toMatchObject({
    task: { key: "terminal", status: "running" },
    writable: true,
  })
  await expect(terminal(b, { action: "read", run: "foreign", task: "terminal" })).rejects.toThrow(
    "Unknown terminal workspace",
  )
  expect(await terminal(b, { action: "realtime", run: "terminal-run", task: "terminal" })).toEqual({ status: "active" })
  expect(calls.at(-1)).toEqual({
    action: "application.operation",
    workspace: "workspace",
    operation: { action: "terminal.realtime", run: "terminal-run", task: "terminal" },
  })
  expect(
    await terminal(b, {
      action: "answer",
      run: "terminal-run",
      task: "terminal",
      connection_id: "connection",
      sdp: "answer",
    }),
  ).toEqual({ status: "active" })
  expect(calls.at(-1)).toEqual({
    action: "application.operation",
    workspace: "workspace",
    operation: {
      action: "terminal.answer",
      run: "terminal-run",
      task: "terminal",
      connection_id: "connection",
      sdp: "answer",
    },
  })
  const signals = calls.length

  await expect(terminal(b, { action: "realtime", run: "revoked-run", task: "terminal" })).rejects.toMatchObject({
    status: 403,
  })
  expect(await terminal(b, { action: "read", run: "conversation-run", task: "terminal" })).toMatchObject({
    writable: false,
  })
  expect(await terminal(b, { action: "read", run: "read-only-run", task: "terminal" })).toMatchObject({
    writable: false,
  })
  await expect(terminal(b, { action: "realtime", run: "conversation-run", task: "terminal" })).rejects.toThrow(
    "Write access",
  )
  await expect(terminal(b, { action: "realtime", run: "read-only-run", task: "terminal" })).rejects.toThrow(
    "Write access",
  )
  await expect(
    terminal(b, {
      action: "answer",
      run: "read-only-run",
      task: "terminal",
      connection_id: "connection",
      sdp: "answer",
    }),
  ).rejects.toThrow("Write access")
  await expect(
    terminal({ ...b, workspaceActive: false }, { action: "realtime", run: "terminal-run", task: "terminal" }),
  ).rejects.toThrow("Write access")
  expect(calls).toHaveLength(signals)
  for (const run of ["read-only-run", "revoked-run", "terminal-run", "writable-run"]) {
    const actor = ["terminal-run", "writable-run"].includes(run) ? { ...b, workspaceActive: false } : b
    for (const action of ["approve", "stop"])
      await expect(terminal(actor, { action, run, task: "terminal" })).rejects.toMatchObject({ status: 403 })
  }
  await expect(terminal(b, { action: "approve", run: "conversation-run", task: "terminal" })).rejects.toMatchObject({
    status: 403,
  })
  expect(terminalWrites).toEqual([])
  expect(await terminal(b, { action: "approve", run: "writable-run", task: "terminal" })).toMatchObject({
    key: "terminal",
  })
  expect(await terminal(b, { action: "stop", run: "terminal-run", task: "terminal" })).toMatchObject({
    public_id: "terminal-run",
    status: "stopped",
  })
  expect(reads.at(-1)).toBe("/agent_api/v1/workspaces/workspace/runs/terminal-run/stop")
  expect(await terminal(b, { action: "stop", run: "conversation-run", task: "terminal" })).toMatchObject({
    key: "terminal",
    status: "canceled",
  })
  expect(reads.at(-1)).toBe("/agent_api/v1/workspaces/workspace/runs/conversation-run/tasks/terminal/cancel")
  expect(terminalWrites).toEqual(["approve", "force-stop", "cancel"])
  await expect(
    manage(b, config, {
      action: "extension.call",
      name: "memory-review.enable",
      input: { workspace: "workspace", conversation: "conversation" },
    }),
  ).rejects.toThrow("owning channel")
  await expect(
    manage(b, config, { action: "schedule.pause", conversation: "conversation", id: "job" }),
  ).rejects.toThrow("owning channel")
})
