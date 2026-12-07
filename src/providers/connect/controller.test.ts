import { expect, test } from "bun:test"
import { ClientError, type IntegrationInfo, type IntegrationAttemptStatus } from "@opencode/client/promise"
import { createProviderConnectionController } from "./controller"
import type { ConnectionOwner } from "./owner"
import type { ProviderConnectionController } from "./types"

function deferred<T>() {
  return Promise.withResolvers<T>()
}

async function waitFor(predicate: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await Bun.sleep(1)
  }
  expect(predicate()).toBe(true)
}

function fixture(methods: IntegrationInfo["methods"] = [{ type: "key" }]) {
  const lifetime = new AbortController()
  const directory = "/fixture"
  const location = { directory }
  const calls: Array<{ type: string; request: unknown; signal?: AbortSignal }> = []
  const integration: IntegrationInfo = { id: "fixture", name: "Fixture", methods, connections: [] }
  const start = deferred<"auto" | "code">()
  const save = deferred<void>()
  const status = deferred<IntegrationAttemptStatus["status"]>()
  const complete = deferred<void>()
  const command = deferred<void>()
  let nextRead: "ready" | "failed" = "ready"
  const time = { created: 0, expires: 1000 }
  function call(type: string, request: unknown, options?: { signal?: AbortSignal }) {
    calls.push({ type, request, signal: options?.signal })
  }
  const attempt = {
    async connect(request: unknown, options?: { signal?: AbortSignal }) {
      call("start", request, options)
      return {
        data: {
          attemptID: "original-oauth",
          time,
          mode: await start.promise,
          paste: true,
          url: "https://example.test",
          instructions: "Fixture",
        },
      }
    },
    async status(request: unknown, options?: { signal?: AbortSignal }) {
      call("status", request, options)
      return { data: { status: await status.promise, time } }
    },
    async complete(request: unknown, options?: { signal?: AbortSignal }) {
      call("complete", request, options)
      await complete.promise
    },
    async cancel(request: unknown, options?: { signal?: AbortSignal }) {
      call("cancel", request, options)
    },
  }
  const owner: ConnectionOwner = {
    directory,
    signal: lifetime.signal,
    current: () => !lifetime.signal.aborted,
    candidates: () => [],
    select: () => false,
    observe: () => () => call("stop-observing", undefined),
    async refresh() {
      call("refresh", undefined)
      return nextRead
    },
    data: {
      location: {
        integration: {
          invalidate: (ref: unknown) => call("invalidate", ref),
          async sync(ref: unknown) {
            call("discover", ref)
          },
          list: () => [integration],
        },
      },
    } as unknown as ConnectionOwner["data"],
    api: {
      credential: {
        async remove(request: { credentialID: string }, options?: { signal?: AbortSignal }) {
          call("remove", request, options)
          integration.connections = integration.connections.filter(
            (item) => item.type !== "credential" || item.id !== request.credentialID,
          )
        },
      },
      integration: {
        async get(request: unknown, options?: { signal?: AbortSignal }) {
          call("detail", request, options)
          return { data: structuredClone(integration) }
        },
        connect: {
          async key(request: unknown, options?: { signal?: AbortSignal }) {
            call("save", request, options)
            await save.promise
          },
        },
        oauth: attempt,
        command: {
          ...attempt,
          async connect(request: unknown, options?: { signal?: AbortSignal }) {
            call("command", request, options)
            await command.promise
            return { data: { attemptID: "original-command", time } }
          },
        },
      },
    } as unknown as ConnectionOwner["api"],
  }
  async function open(controller: ProviderConnectionController) {
    controller.open("fixture")
    await waitFor(() => controller.view().screen !== "loading")
  }
  return {
    owner,
    lifetime,
    location,
    integration,
    calls,
    start,
    save,
    status,
    complete,
    command,
    open,
    time,
    setRead: (result: typeof nextRead) => {
      nextRead = result
    },
    actions: (name: string) => calls.filter(({ type }) => type === name),
    controller: (timing?: Parameters<typeof createProviderConnectionController>[1]) =>
      createProviderConnectionController(owner, { now: () => 0, pollMs: 10_000, ...timing }),
  }
}

test("discovery is lazy, form and key requests are scoped and double submissions claim one write", async () => {
  const f = fixture([{ type: "key", form: [{ key: "count", type: "integer", hidden: true, default: 0 }] }])
  expect(f.calls).toEqual([])
  const controller = f.controller()
  await f.open(controller)
  expect(f.actions("discover").map(({ request }) => request)).toEqual([f.location])
  controller.chooseMethod(0)
  controller.submitKey("  ")
  expect(controller.view().issue).toBe("required")
  controller.submitKey(" key ")
  controller.submitKey("duplicate")
  expect(f.actions("save").map(({ request }) => request)).toEqual([
    { integrationID: "fixture", location: f.location, key: "key", answer: { count: 0 } },
  ])
  f.save.resolve()
  await waitFor(() => controller.view().screen === "models" && !controller.view().busy)
  expect(controller.view().answers).toEqual({})
  controller.dispose()
})

test("committed save with a failed refresh retries only the read", async () => {
  const f = fixture()
  f.setRead("failed")
  const controller = f.controller()
  await f.open(controller)
  controller.chooseMethod(0)
  controller.submitKey("key")
  f.save.resolve()
  await waitFor(() => controller.view().issue === "refresh-failed")
  expect(controller.view().screen).toBe("models")
  f.setRead("ready")
  controller.retry()
  await waitFor(() => !controller.view().busy)
  expect(controller.view().issue).toBeUndefined()
  expect(f.actions("refresh")).toHaveLength(2)
  expect(f.actions("save")).toHaveLength(1)
  controller.dispose()
})

test("Back before start resolves cancels the captured attempt exactly once", async () => {
  const f = fixture([{ type: "oauth", id: "oauth-method", label: "OAuth" }])
  const controller = f.controller()
  await f.open(controller)
  controller.chooseMethod(0)
  controller.chooseMethod(0)
  controller.back()
  expect(controller.view().screen).toBe("methods")
  f.start.resolve("auto")
  await waitFor(() => f.actions("cancel").length === 1)
  expect(f.actions("start").map(({ request }) => request)).toEqual([
    { integrationID: "fixture", location: f.location, methodID: "oauth-method" },
  ])
  expect(f.actions("cancel").map(({ request }) => request)).toEqual([
    { integrationID: "fixture", location: f.location, attemptID: "original-oauth" },
  ])
  expect(f.actions("status")).toHaveLength(0)
  expect(controller.view().authorization).toBeUndefined()
  controller.dispose()
  expect(f.actions("cancel")).toHaveLength(1)
})

test("interrupting a poll aborts its read, cancels once and refreshes late completion without stale UI", async () => {
  const f = fixture([{ type: "command", id: "command-method", label: "Command", command: ["fixture"] }])
  const controller = f.controller()
  await f.open(controller)
  controller.chooseMethod(0)
  f.command.resolve()
  await waitFor(() => f.actions("status").length === 1)
  controller.back()
  expect(f.actions("status")[0].signal?.aborted).toBe(true)
  f.status.resolve("complete")
  await waitFor(() => f.actions("refresh").length === 1)
  expect(f.actions("cancel").map(({ request }) => request)).toEqual([
    { integrationID: "fixture", location: f.location, attemptID: "original-command" },
  ])
  expect(controller.view().screen).toBe("methods")
  controller.dispose()
})

test("code completion acknowledges the write but only status can prove success", async () => {
  const f = fixture([{ type: "oauth", id: "oauth-method", label: "OAuth" }])
  const controller = f.controller()
  await f.open(controller)
  controller.chooseMethod(0)
  f.start.resolve("code")
  await waitFor(() => controller.view().screen === "oauth")
  expect(f.actions("status")).toHaveLength(0)
  controller.submitCode("code")
  f.complete.resolve()
  await waitFor(() => f.actions("status").length === 1)
  expect(controller.view().codeLocked).toBe(true)
  expect(f.actions("refresh")).toHaveLength(0)
  f.status.resolve("failed")
  await waitFor(() => controller.view().issue === "attempt-failed")
  expect(f.actions("refresh")).toHaveLength(0)
  expect(controller.view().authorization).toBeUndefined()
  expect(f.actions("cancel")).toHaveLength(0)
  controller.retry()
  expect(controller.view().screen).toBe("methods")
  controller.dispose()
})

test("paste racing terminal status sends the full redirect once and preserves the confirmed model step", async () => {
  const f = fixture([{ type: "oauth", id: "oauth-method", label: "OAuth" }])
  const controller = f.controller()
  await f.open(controller)
  controller.chooseMethod(0)
  f.start.resolve("auto")
  await waitFor(() => f.actions("status").length === 1)
  const code = "https://example.test/callback?state=fixture&code=%24"
  controller.submitPaste(code)
  controller.submitPaste(code)
  expect(f.actions("complete").map(({ request }) => request)).toEqual([
    { integrationID: "fixture", location: f.location, attemptID: "original-oauth", code },
  ])
  f.status.resolve("complete")
  await waitFor(() => controller.view().screen === "models")
  f.complete.resolve()
  await Bun.sleep(1)
  expect(controller.view().screen).toBe("models")
  expect(controller.view().pasteAccepted).toBe(false)
  expect(f.actions("refresh")).toHaveLength(1)
  expect(f.actions("status")).toHaveLength(1)
  controller.dispose()
})

test("a saved key that settles after dismissal refreshes the owner without reviving a retired dialog", async () => {
  const f = fixture()
  const controller = f.controller()
  await f.open(controller)
  controller.chooseMethod(0)
  controller.submitKey("key")
  controller.dispose()
  expect(f.actions("save")[0].signal?.aborted).toBe(false)
  f.save.resolve()
  await waitFor(() => f.actions("refresh").length === 1)
  expect(controller.view().screen).toBe("retired")
})

test("lost mutation response is settled by rereading account state before a retry", async () => {
  const f = fixture()
  const controller = f.controller()
  await f.open(controller)
  controller.chooseMethod(0)
  controller.submitKey("key")
  f.integration.connections.push({ type: "credential", id: "new", label: "Added", method: "key" })
  f.save.reject(new ClientError("Transport"))
  await waitFor(() => controller.view().screen === "models")
  expect(f.actions("save")).toHaveLength(1)
  expect(f.actions("refresh")).toHaveLength(1)
  expect(f.actions("detail")).toHaveLength(2)
  controller.dispose()
})

test("start timeout is bounded and cleans up a late attempt ID once", async () => {
  const f = fixture([{ type: "command", id: "command-method", label: "Command", command: ["fixture"] }])
  const controller = f.controller({ requestMs: 10 })
  await f.open(controller)
  controller.chooseMethod(0)
  await waitFor(() => controller.view().issue === "timeout")
  expect(f.actions("command")[0].signal?.aborted).toBe(true)
  f.command.resolve()
  await waitFor(() => f.actions("cancel").length === 1)
  controller.retry()
  await waitFor(() => controller.view().screen === "methods")
  expect(f.actions("command")).toHaveLength(1)
  expect(f.actions("status")).toHaveLength(0)
  controller.dispose()
})

test("transient poll errors retry the same attempt and server expiry stops waiting", async () => {
  const f = fixture([{ type: "oauth", id: "auth", label: "OAuth" }])
  const controller = f.controller({ requestMs: 5, maxWaitMs: 150 })
  await f.open(controller)
  controller.chooseMethod(0)
  f.start.resolve("auto")
  await waitFor(() => controller.view().issue === "attempt-read")
  expect(f.actions("status")).toHaveLength(1)
  controller.retry()
  await waitFor(() => f.actions("status").length === 2)
  expect(f.actions("status").map(({ request }) => request)).toEqual([
    { integrationID: "fixture", location: f.location, attemptID: "original-oauth" },
    { integrationID: "fixture", location: f.location, attemptID: "original-oauth" },
  ])
  f.status.resolve("expired")
  await waitFor(() => controller.view().issue === "expired")
  expect(f.actions("cancel")).toHaveLength(0)
  controller.dispose()
})

test("account removal confirms latest scope, uses the captured ID with no location and serializes submits", async () => {
  const f = fixture()
  f.integration.connections = [
    { type: "credential", id: "active", label: "First", method: "key" },
    { type: "credential", id: "other", label: "Other", method: "key" },
    { type: "env", name: "KEY" },
  ]
  const controller = f.controller()
  await f.open(controller)
  expect(controller.view().activeID).toBe("active")
  controller.beginAccountAction("remove", "other")
  expect(controller.view().accountAction?.last).toBe(false)
  f.integration.connections.shift()
  controller.confirmAccountAction()
  controller.confirmAccountAction()
  await waitFor(() => controller.view().accountAction?.last === true)
  expect(f.actions("remove")).toHaveLength(0)
  controller.confirmAccountAction()
  controller.confirmAccountAction()
  await waitFor(() => !controller.view().accountAction && !controller.view().busy)
  expect(f.actions("remove").map(({ request }) => request)).toEqual([{ credentialID: "other" }])
  expect(controller.view().accounts).toEqual([])
  expect(controller.view().environment).toEqual([{ type: "env", name: "KEY" }])
  controller.dispose()
})

test("reopening during a pending write rereads before another write and settles an unchanged store safely", async () => {
  const f = fixture()
  const original = f.controller()
  await f.open(original)
  original.chooseMethod(0)
  original.submitKey("first")
  original.dispose()

  const reopened = f.controller()
  await f.open(reopened)
  expect(reopened.view().issue).toBe("uncertain")
  reopened.chooseMethod(0)
  reopened.submitKey("duplicate")
  expect(f.actions("save")).toHaveLength(1)
  f.save.reject(new ClientError("Transport"))
  await waitFor(() => f.actions("detail").length === 3)
  await Bun.sleep(1)
  reopened.chooseMethod(0)
  expect(reopened.view().screen).toBe("key")
  expect(reopened.view().issue).toBeUndefined()
  reopened.dispose()
})

test("a code write completing after Back checks terminal status without applying stale UI", async () => {
  const f = fixture([{ type: "oauth", id: "auth", label: "OAuth" }])
  const controller = f.controller()
  await f.open(controller)
  controller.chooseMethod(0)
  f.start.resolve("code")
  await waitFor(() => controller.view().screen === "oauth")
  controller.submitCode("fixture-code")
  controller.back()
  f.complete.resolve()
  await waitFor(() => f.actions("status").length === 1)
  expect(f.actions("refresh")).toHaveLength(0)
  f.status.resolve("complete")
  await waitFor(() => f.actions("refresh").length === 1)
  expect(controller.view().screen).toBe("methods")
  expect(f.actions("cancel")).toHaveLength(1)
  controller.dispose()
})
