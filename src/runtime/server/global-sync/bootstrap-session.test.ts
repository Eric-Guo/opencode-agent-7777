import { afterEach, describe, expect, test } from "bun:test"
import type { SessionInfo as Session } from "@opencode/client/promise"
import { recoverDeletedSession } from "@/session/recovery-compact"
import {
  idleStatus,
  currentRuntime,
  setSessionStatus,
  setSessionClient,
  setState,
  state,
} from "@/runtime/server/session-store-compact"
import type { OpencodeClient } from "@/runtime/server/directory-client-compact"
import { browserSuite } from "@/runtime/server/runtime.test-fixture"

browserSuite(import.meta.path, () => {
  const session = (id = "session", input: Partial<Session> = {}): Session => ({
    id,
    projectID: "project",
    location: { directory: "/repo" },
    title: id,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
    ...input,
  })

  function statusClient(active: Record<string, { type: "running" }>) {
    const requests: unknown[] = []
    const client = {
      session: {
        active: () => {
          requests.push({})
          return Promise.resolve(active)
        },
      },
    } as unknown as OpencodeClient
    return Object.assign(client, { requests })
  }

  afterEach(() => {
    setSessionClient(undefined)
    setState("session", undefined)
    setState("sessionStatus", { type: "idle" })
  })

  describe("single-session bootstrap status hydration", () => {
    test("does not mutate the shared idle status across transitions", () => {
      setSessionClient(statusClient({}), session())
      setSessionStatus({ type: "retry", attempt: 2, message: "retry", next: 300 })
      setSessionStatus({ type: "busy" })
      expect(state.sessionStatus).toEqual({ type: "busy" })

      expect(idleStatus).toEqual({ type: "idle" })

      setSessionStatus(idleStatus)

      expect(state.sessionStatus).toEqual({ type: "idle" })
    })

    test("ignores old status reads after an optimistic update and after returning to the same session", async () => {
      const held = Promise.withResolvers<Record<string, { type: "running" }>>()
      const client = { session: { active: () => held.promise } } as unknown as OpencodeClient
      const active = session()
      setSessionClient(client, active)
      const previous = currentRuntime()!
      const reading = previous.refreshStatus("idle")
      setSessionStatus({ type: "busy" })
      held.resolve({})
      await reading
      expect(state.sessionStatus).toEqual({ type: "busy" })
      const again = Promise.withResolvers<Record<string, { type: "running" }>>()
      client.session.active = () => again.promise
      const stale = previous.refreshStatus("idle")
      setSessionClient(client, session("elsewhere"))
      setSessionClient(client, active)
      expect(previous.alive()).toBe(false)
      await stale
      expect(previous.view().sessionStatus).toEqual({ type: "busy" })
      again.resolve({ session: { type: "running" } })
      await again.promise
      expect(state.sessionStatus).toEqual({ type: "idle" })
    })

    test("seeds the active session status from the server", async () => {
      const activeSession = session()
      const client = statusClient({ [activeSession.id]: { type: "running" } })
      setState("session", activeSession)

      setSessionClient(client, activeSession)
      await currentRuntime()!.refreshStatus("idle")

      expect(client.requests).toEqual([{}])
      expect(state.sessionStatus).toEqual({ type: "busy" })
    })

    test("a successful snapshot missing this session clears even a preserved status", async () => {
      setSessionClient(statusClient({ other: { type: "running" } }), session())
      setSessionStatus({ type: "busy" })
      await currentRuntime()!.refreshStatus("preserve")
      expect(state.sessionStatus).toEqual({ type: "idle" })
    })

    test("a failed read preserves transcript status and falls back to idle for activation", async () => {
      const client = statusClient({})
      client.session.active = () => Promise.reject(new Error("disconnected"))
      setSessionClient(client, session())
      const runtime = currentRuntime()!
      setSessionStatus({ type: "retry", attempt: 2, message: "retry", next: 300 })

      await runtime.refreshStatus("preserve")
      expect(state.sessionStatus).toEqual({ type: "retry", attempt: 2, message: "retry", next: 300 })
      await runtime.refreshStatus("idle")
      expect(state.sessionStatus).toEqual({ type: "idle" })
    })
  })

  describe("deleted session recovery", () => {
    test("opens the parent session when a deleted child has one", async () => {
      const parent = session("parent")
      const child = session("child", { parentID: parent.id })
      const requests: unknown[] = []
      const client = {
        session: {
          get: (input: unknown) => {
            requests.push(input)
            return Promise.resolve(parent)
          },
          create: () => Promise.resolve(session("new")),
        },
        location: {
          get: () => Promise.resolve({ directory: "/home/user", project: { id: "global", directory: "/" } }),
        },
      } as unknown as OpencodeClient

      const result = await recoverDeletedSession(client, child)

      expect(result.session).toEqual(parent)
      expect(requests).toEqual([{ sessionID: parent.id }])
    })

    test("returns a draft directory without creating a session when there is no parent to recover", async () => {
      let created = false
      const client = {
        session: {
          create: () => {
            created = true
            return Promise.resolve(session("unexpected"))
          },
        },
        location: {
          get: () => Promise.resolve({ directory: "/home/user", project: { id: "global", directory: "/" } }),
        },
      } as unknown as OpencodeClient

      const result = await recoverDeletedSession(client, session("child"))

      expect(result.session).toBeUndefined()
      expect(result.directory).toBe("/home/user/agent-plm-meeting")
      expect(created).toBe(false)
    })
  })
})
