import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test"
import type { SessionCommandInput, SessionInfo, SessionPromptInput } from "@opencode/client/promise"
import { settleSubmissions } from "@/runtime/rune/state"
import { operation, origin } from "@/runtime/rune/operations"
import { Skill } from "@opencode/schema/skill"
import { prompt } from "./persistence-singleton"
import { abortPrompt, submitPrompt } from "./submit"
import type { OpencodeClient } from "@/runtime/server/client-compact"
import {
  currentRuntime,
  idleStatus,
  setSessionStatus,
  setSessionClient,
  setState,
  state,
} from "@/runtime/server/session-store-compact"
import { createPromptModelSelection } from "./selection"
import type { ModelOption } from "@/providers/models/models"
import { composerHistory } from "./history/store"
import { browserSuite } from "@/runtime/server/runtime.test-fixture"

browserSuite(import.meta.path, () => {
  function session(id = "session"): SessionInfo {
    return {
      id,
      agent: "7777",
      projectID: "project",
      location: { directory: "/repo" },
      title: id,
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 1, updated: 1 },
    }
  }

  function draft() {
    return {
      prompt: "  explain this\n",
      attachments: [{ id: "image", filename: "image.png", mime: "image/png", url: "data:image/png;base64,aGVsbG8=" }],
    }
  }

  function client(input: {
    configure?: () => Promise<unknown>
    send: (value: SessionPromptInput) => Promise<unknown>
    cancel?: OpencodeClient["session"]["inbox"]["cancel"]
    command?: (value: SessionCommandInput) => Promise<unknown>
  }) {
    return {
      session: {
        list: async () => ({ data: [], cursor: {} }),
        switchAgent: input.configure ?? (() => Promise.resolve()),
        switchModel: input.configure ?? (() => Promise.resolve()),
        revert: { clear: () => Promise.resolve() },
        prompt: input.send,
        inbox: { cancel: input.cancel },
        command: input.command,
      },
    } as unknown as OpencodeClient
  }

  beforeEach(() => {
    setState({
      server: undefined,
      session: session(),
      sessionMessages: [],
      sessionStatus: { type: "idle" },
      selectedModel: undefined,
      models: [],
      submitting: false,
      error: "",
    })
    prompt.restore(draft())
  })

  afterEach(() => {
    jest.useRealTimers()
    setSessionClient(undefined)
    setState({
      session: undefined,
      sessionMessages: [],
      sessionStatus: { type: "idle" },
      submitting: false,
      error: "",
      models: [],
      selectedModel: undefined,
    })
    prompt.reset()
  })

  describe("composer submission", () => {
    test.each([
      { delivery: "steer", command: undefined },
      { delivery: "queue", command: undefined },
      { delivery: "steer", command: "review" },
      { delivery: "queue", command: "review" },
    ] as const)(
      "sends agent mentions with $delivery and command $command alongside existing context",
      async ({ delivery, command }) => {
        const prefix = command ? "/review " : ""
        const requests: unknown[] = []
        const commands: unknown[] = []
        prompt.restore({
          prompt: `${prefix}@explore @review @README.md`,
          attachments: [{ id: "file", filename: "notes.txt", mime: "text/plain", url: "data:text/plain;base64,YQ==" }],
          references: [
            { type: "agent", name: "explore", content: "@explore", start: prefix.length, end: prefix.length + 8 },
            {
              type: "skill",
              id: Skill.ID.make("review"),
              name: Skill.Name.make("Review"),
              content: "@review",
              start: prefix.length + 9,
              end: prefix.length + 16,
            },
            {
              type: "file",
              path: "README.md",
              url: "file:///repo/README.md",
              content: "@README.md",
              start: prefix.length + 17,
              end: prefix.length + 27,
            },
          ],
        })
        setSessionClient(
          client({
            send: async (value) => {
              requests.push(value)
            },
            command: async (value) => {
              commands.push(value)
            },
          }),
        )
        await submitPrompt({ delivery, command })
        expect(command ? requests : commands).toEqual([])
        expect(command ? commands : requests).toHaveLength(1)
        expect((command ? commands : requests)[0]).toMatchObject({
          sessionID: "session",
          text: "@explore @review @README.md",
          delivery,
          files: [
            { uri: "file:///repo/README.md", name: "README.md", mention: { text: "@README.md", start: 17, end: 27 } },
            { uri: "data:text/plain;base64,YQ==", name: "notes.txt" },
          ],
          skills: [{ id: "review", mention: { text: "@review", start: 9, end: 16 } }],
          agents: [{ name: "explore", mention: { text: "@explore", start: 0, end: 8 } }],
        })
        expect(prompt.dirty()).toBe(false)
        expect(composerHistory.entries("normal")[0]?.prompt).toContainEqual({
          type: "agent",
          name: "explore",
          content: "@explore",
          start: prefix.length,
          end: prefix.length + 8,
        })
      },
    )

    test.each([undefined, "review"])("a failed command %s restores structured agent mentions", async (command) => {
      const prefix = command ? "/review " : ""
      prompt.restore({
        prompt: `${prefix}@explore`,
        attachments: [],
        references: [
          { type: "agent", name: "explore", content: "@explore", start: prefix.length, end: prefix.length + 8 },
        ],
      })
      const fail = async () => {
        throw new Error("send failed")
      }
      setSessionClient(client({ send: fail, command: fail }))
      await submitPrompt({ command })
      expect(prompt.capture()).toEqual({
        prompt: `${prefix}@explore`,
        attachments: [],
        references: [
          { type: "agent", name: "explore", content: "@explore", start: prefix.length, end: prefix.length + 8 },
        ],
      })
      expect(state.error).toBe("send failed")
    })

    test.each(["steer", "queue"] as const)(
      "dispatches %s slash commands with arguments and skill references",
      async (delivery) => {
        const commands: SessionCommandInput[] = []
        const configured: unknown[] = []
        const prompts: unknown[] = []
        prompt.restore({
          prompt: "/review @review this",
          attachments: [],
          references: [
            {
              type: "skill",
              id: Skill.ID.make("review"),
              name: Skill.Name.make("Review"),
              content: "@review",
              start: 8,
              end: 15,
            },
          ],
        })
        setSessionClient(
          client({
            configure: async () => {
              configured.push("configure")
            },
            send: async (value) => {
              prompts.push(value)
            },
            command: async (value) => {
              commands.push(value)
            },
          }),
        )
        await submitPrompt({ delivery, command: "review" })
        expect(commands).toEqual([
          {
            sessionID: "session",
            name: "review",
            text: "@review this",
            files: [],
            delivery,
            skills: [{ id: "review", mention: { text: "@review", start: 0, end: 7 } }],
          },
        ])
        expect(prompts).toEqual([])
        expect(configured).toHaveLength(delivery === "steer" ? 1 : 0)
        expect(prompt.dirty()).toBe(false)
        expect(state.sessionMessages).toEqual([])
        expect(composerHistory.entries("normal")[0]?.prompt).toEqual([
          { type: "text", content: "/review ", start: 0, end: 8 },
          {
            type: "skill",
            id: Skill.ID.make("review"),
            name: Skill.Name.make("Review"),
            content: "@review",
            start: 8,
            end: 15,
          },
          { type: "text", content: " this", start: 15, end: 20 },
        ])
      },
    )

    test("submits an argument-free command and restores the original draft if it fails", async () => {
      prompt.restore({ prompt: "/review", attachments: [] })
      const requests: SessionCommandInput[] = []
      setSessionClient(
        client({
          send: async () => {
            throw new Error("Unexpected prompt")
          },
          command: async (value) => {
            requests.push(value)
            throw new Error("Command failed")
          },
        }),
      )
      await submitPrompt({ command: "review" })
      expect(requests).toEqual([{ sessionID: "session", name: "review", text: "", files: [], delivery: "steer" }])
      expect(prompt.capture()).toEqual({ prompt: "/review", attachments: [] })
      expect(state.error).toContain("Command failed")
      expect(state.sessionStatus).toEqual({ type: "idle" })
    })

    test("ordinary prompts send selected skills and restore them after rejection", async () => {
      const requests: SessionPromptInput[] = []
      prompt.restore({
        prompt: "Use @review here",
        attachments: [],
        references: [
          {
            type: "skill",
            id: Skill.ID.make("review"),
            name: Skill.Name.make("Review"),
            content: "@review",
            start: 4,
            end: 11,
          },
        ],
      })
      setSessionClient(
        client({
          send: async (value) => {
            requests.push(value as SessionPromptInput)
            throw new Error("Rejected")
          },
        }),
      )
      await submitPrompt()
      expect(requests[0]?.skills).toEqual([{ id: "review", mention: { text: "@review", start: 4, end: 11 } }])
      expect(prompt.store[0].prompt[1]).toEqual({
        type: "skill",
        id: Skill.ID.make("review"),
        name: Skill.Name.make("Review"),
        content: "@review",
        start: 4,
        end: 11,
      })
    })
    test.each(["steer", "queue"] as const)(
      "records accepted %s prompts with their original attachments",
      async (delivery) => {
        const admission = Promise.withResolvers<unknown>()
        const content = `accepted history ${delivery}`
        prompt.set(content)
        const before = composerHistory.entries("normal")
        setSessionClient(client({ send: () => admission.promise }))
        const pending = submitPrompt({ delivery })
        expect(composerHistory.entries("normal")).toEqual(before)
        prompt.set("next unsent draft")
        admission.resolve(undefined)
        await pending
        expect(composerHistory.entries("normal")[0]).toEqual({
          prompt: [
            { type: "text", content, start: 0, end: content.length },
            {
              type: "image",
              id: "image",
              filename: "image.png",
              sourcePath: undefined,
              mime: "image/png",
              blob: { id: "data:image/png;base64,aGVsbG8=", url: "data:image/png;base64,aGVsbG8=" },
            },
          ],
        })
        expect(prompt.current()).toBe("next unsent draft")
      },
    )

    test.each(["configuration", "prompt"])("does not record history after a failed %s request", async (stage) => {
      const before = composerHistory.entries("normal")
      prompt.set(`failed history ${stage}`)
      const fail = () => Promise.reject(new Error("send failed"))
      setSessionClient(client({ configure: stage === "configuration" ? fail : undefined, send: fail }))
      await submitPrompt()
      expect(composerHistory.entries("normal")).toEqual(before)
      expect(prompt.current()).toBe(`failed history ${stage}`)
    })

    test.each(["steer", "queue"] as const)(
      "submits the active session's model and variant for %s",
      async (delivery) => {
        const active = { providerID: "session-submission", modelID: "active", variants: { high: {} } }
        const fallback = { providerID: "session-submission", modelID: "fallback", variants: { low: {} } }
        setState({
          session: {
            ...session(`durable-${delivery}`),
            model: { providerID: active.providerID, id: active.modelID, variant: "high" },
          },
          models: [active, fallback] as unknown as ModelOption[],
          selectedModel: { providerID: fallback.providerID, modelID: fallback.modelID },
        })
        const requests: SessionPromptInput[] = []
        setSessionClient(
          client({
            send: async (value) => {
              requests.push(value as SessionPromptInput)
            },
          }),
        )
        await submitPrompt({ delivery })
        expect(requests[0].metadata).toEqual({
          agent: "7777",
          model: { providerID: "session-submission", modelID: "active", variant: "high" },
        })
      },
    )

    test.each(["steer", "queue"] as const)("captures the model variant for a %s submission", async (delivery) => {
      const requests: SessionPromptInput[] = []
      const switches: unknown[] = []
      const configured = Promise.withResolvers<void>()
      const model = { providerID: "submission-variant-test", modelID: "reasoning", variants: { low: {}, high: {} } }
      setState("models", [{ ...model }] as unknown as ModelOption[])
      const selection = createPromptModelSelection()
      selection.set(model)
      selection.variant.set("high")
      setSessionClient({
        session: {
          switchAgent: () => configured.promise,
          switchModel: async (value: unknown) => {
            switches.push(value)
            await configured.promise
          },
          prompt: async (value: SessionPromptInput) => {
            requests.push(value)
          },
        },
      } as unknown as OpencodeClient)

      const pending = submitPrompt({ delivery })
      selection.variant.set("low")
      configured.resolve()
      await pending

      expect(requests[0].metadata).toEqual({
        agent: "7777",
        model: { providerID: "submission-variant-test", modelID: "reasoning", variant: "high" },
      })
      expect(switches).toEqual(
        delivery === "steer"
          ? [
              {
                sessionID: "session",
                model: { providerID: "submission-variant-test", id: "reasoning", variant: "high" },
              },
            ]
          : [],
      )
    })

    test("omits the variant from model switching and prompt metadata after selecting Default", async () => {
      const switches: unknown[] = []
      const requests: SessionPromptInput[] = []
      const model = { providerID: "submission-variant-test", modelID: "default", variants: { high: {} } }
      setState("models", [{ ...model }] as unknown as ModelOption[])
      const selection = createPromptModelSelection()
      selection.set(model)
      selection.variant.set("high")
      selection.variant.set(undefined)
      setSessionClient({
        session: {
          switchAgent: async () => {},
          switchModel: async (value: unknown) => {
            switches.push(value)
          },
          prompt: async (value: SessionPromptInput) => {
            requests.push(value)
          },
        },
      } as unknown as OpencodeClient)
      await submitPrompt()
      expect(switches).toEqual([
        {
          sessionID: "session",
          model: { providerID: "submission-variant-test", id: "default" },
        },
      ])
      expect(requests[0].metadata).toEqual({
        agent: "7777",
        model: { providerID: "submission-variant-test", modelID: "default" },
      })
    })

    test("interrupts with the current client's resume option without changing the draft", async () => {
      const requests: unknown[] = []
      setSessionClient({
        session: {
          interrupt: async (value: unknown) => {
            requests.push(value)
          },
        },
      } as unknown as OpencodeClient)

      abortPrompt()
      await Promise.resolve()
      await Promise.resolve()
      expect(requests).toEqual([{ sessionID: "session", resume: true }])
      expect(prompt.capture()).toEqual(draft())
    })

    test.each(["", "next draft"])(
      "Stop before admission prevents a later send and preserves the draft %s",
      async (next) => {
        const configured = Promise.withResolvers<void>()
        const calls: string[] = []
        const api = client({ configure: () => configured.promise, send: async () => calls.push("send") })
        api.session.interrupt = async () => {
          calls.push("interrupt")
          return { interrupted: false }
        }
        setSessionClient(api)
        const pending = submitPrompt()
        if (next) prompt.set(next)
        abortPrompt()
        configured.resolve()
        await pending

        expect(calls).toEqual([])
        expect(state.sessionMessages).toEqual([])
        expect(state.sessionStatus).toEqual({ type: "idle" })
        expect(state.submitting).toBe(false)
        expect(state.error).toBe("")
        expect(prompt.capture()).toEqual(next ? { prompt: next, attachments: [] } : draft())
        await submitPrompt()
        expect(calls).toEqual(["send"])
      },
    )

    test("Stop during a write withdraws its admitted ID before interrupting possible delivery", async () => {
      const sent = Promise.withResolvers<unknown>()
      const receipt = Promise.withResolvers<void>()
      const calls: unknown[] = []
      const api = client({
        send: (request) => {
          sent.resolve(request)
          return receipt.promise
        },
        cancel: async (input) => {
          calls.push(input)
        },
      })
      api.session.interrupt = async (input) => {
        calls.push(input)
        return { interrupted: true }
      }
      setSessionClient(api)
      const pending = submitPrompt()
      const id = state.sessionMessages[0].id
      expect(await sent.promise).toMatchObject({ id })
      abortPrompt()
      abortPrompt()
      expect(calls).toEqual([])
      prompt.set("next draft")
      receipt.resolve()
      await pending

      expect(calls).toEqual([
        { sessionID: "session", inboxID: id },
        { sessionID: "session", resume: true },
      ])
      expect(state.submitting).toBe(false)
      expect(prompt.current()).toBe("next draft")
    })

    for (const agent of ["7777", "cybros-bi", "plm-meeting"]) {
      test(`${agent} withdraws a queued submission without interrupting the active prompt`, async () => {
        setState("server", { url: origin, localAgent: agent, suggestedQuestions: [], welcomeText: "" })
        setState("session", { ...session(), agent })
        setSessionStatus({ type: "busy" })
        const sent = Promise.withResolvers<SessionPromptInput>()
        const reply = Promise.withResolvers<void>()
        const calls: unknown[] = []
        const api = client({
          send(input) {
            sent.resolve(input)
            return reply.promise
          },
        })
        const stopPrompt: OpencodeClient["experimental"]["session"]["stopPrompt"] = async (input) => {
          calls.push(input)
          return { status: "withdrawn" }
        }
        setSessionClient(Object.assign(api, { experimental: { session: { stopPrompt } } }))
        const pending = submitPrompt({ delivery: "queue" })
        const request = await sent.promise
        abortPrompt()
        reply.resolve()
        await pending
        expect(calls).toEqual([{ sessionID: request.sessionID, inboxID: request.id }])
        expect(state.sessionStatus.type).toBe("busy")
      })

      test(`${agent} waits for a rejected admission to restore the draft before leaving`, async () => {
        setState("server", { url: origin, localAgent: agent, suggestedQuestions: [], welcomeText: "" })
        setState("session", { ...session(), agent })
        const sent = Promise.withResolvers<void>()
        const reply = Promise.withResolvers<void>()
        setSessionClient(
          client({
            send() {
              sent.resolve()
              return reply.promise
            },
          }),
        )
        const submission = submitPrompt()
        await sent.promise
        const leaving = settleSubmissions().then(() => prompt.capture())
        await Promise.resolve()
        reply.reject(new Error("Sigma is busy"))
        await submission
        expect(await leaving).toMatchObject({ prompt: draft().prompt, attachments: draft().attachments })
      })

      test.each(["HTTP", "event"])(
        `${agent} keeps B selected across an unrelated C receipt, %s first`,
        async (first) => {
          setState("server", { url: origin, localAgent: agent, suggestedQuestions: [], welcomeText: "" })
          setState("session", { ...session(), agent })
          setSessionStatus({ type: "busy" })
          const calls: string[] = []
          const sent = Promise.withResolvers<SessionPromptInput>()
          const reply = Promise.withResolvers<unknown>()
          const api = client({
            send(input) {
              sent.resolve(input)
              return reply.promise
            },
          })
          const stopPrompt: OpencodeClient["experimental"]["session"]["stopPrompt"] = async (input) => {
            const request = new Request(
              origin + "/api/experimental/session/" + input.sessionID + "/inbox/" + input.inboxID + "/stop",
              { method: "POST" },
            )
            const frame = await operation(request, "/repo", agent)
            expect(frame).toMatchObject({ op: "stopPrompt", session: b.sessionID, item: input.inboxID })
            calls.push(frame.item!)
            return { status: "withdrawn" }
          }
          setSessionClient(Object.assign(api, { experimental: { session: { stopPrompt } } }))
          const pending = submitPrompt({ delivery: "queue" })
          const b = await sent.promise
          if (!b.id) throw new Error("Missing prompt ID")
          const item = {
            sessionID: b.sessionID,
            type: "user",
            delivery: "queue",
            payload: { text: "C" },
            time: { created: 2 },
          } as const
          currentRuntime()!.apply({
            id: "enqueued-c",
            created: 2,
            durable: { aggregateID: b.sessionID, seq: 1, version: 1 },
            type: "session.inbox.enqueued",
            data: {
              sessionID: b.sessionID,
              inboxID: "msg_c",
              item: { type: "user", delivery: "queue", payload: item.payload },
            },
          })
          if (first === "event")
            currentRuntime()!.apply({
              id: "enqueued-b",
              created: 2,
              durable: { aggregateID: b.sessionID, seq: 2, version: 1 },
              type: "session.inbox.enqueued",
              data: {
                sessionID: b.sessionID,
                inboxID: b.id,
                item: { type: "user", delivery: "queue", payload: { text: "B" } },
              },
            })
          reply.resolve({ ...item, id: b.id, payload: { text: b.text } })
          await pending
          currentRuntime()!.echo({ id: "msg_a", type: "user", text: "A", time: { created: 1 } })
          abortPrompt()
          abortPrompt()
          await settleSubmissions()
          expect(calls).toEqual([b.id])
          abortPrompt()
          await settleSubmissions()
          expect(calls).toEqual([b.id, "msg_a"])
        },
      )

      test.each(["unknown", "offline", "depart"] as const)(
        `${agent} retains unresolved submission %s through departure`,
        async (mode) => {
          setState("server", { url: origin, localAgent: agent, suggestedQuestions: [], welcomeText: "" })
          setState("session", { ...session(), agent })
          const sent = Promise.withResolvers<SessionPromptInput>()
          const reply = Promise.withResolvers<unknown>()
          const api = client({
            send(input) {
              sent.resolve(input)
              return reply.promise
            },
          })
          const calls: string[] = []
          const stopPrompt: OpencodeClient["experimental"]["session"]["stopPrompt"] = async (input) => {
            calls.push(input.inboxID)
            if (mode !== "unknown") throw new Error("unavailable")
            return { status: "unknown" }
          }
          setSessionClient(Object.assign(api, { experimental: { session: { stopPrompt } } }))
          const pending = submitPrompt()
          const b = await sent.promise
          if (!b.id) throw new Error("Missing prompt ID")
          abortPrompt()
          const leaving = settleSubmissions()
          if (mode === "depart") reply.resolve(undefined)
          else reply.reject(new Error("rejected"))
          await pending
          await leaving
          expect(calls).toEqual([b.id])
          if (mode === "depart") expect(await leaving).toBe(false)
          else {
            expect(prompt.capture()).toMatchObject({ prompt: draft().prompt, attachments: draft().attachments })
            expect(String(prompt.store[0].retry?.id)).toBe(b.id)
          }
        },
      )

      test(`${agent} targets a queued replay while the inbox refresh is held`, async () => {
        setState("server", { url: origin, localAgent: agent, suggestedQuestions: [], welcomeText: "" })
        setState("session", { ...session(), agent })
        const sent = Promise.withResolvers<SessionPromptInput>()
        const failed = Promise.withResolvers<never>()
        const inbox = Promise.withResolvers<[]>()
        const requests: string[] = []
        const stops: string[] = []
        const api = client({
          async send(input) {
            requests.push(input.id!)
            if (requests.length === 1) {
              sent.resolve(input)
              return failed.promise
            }
            return {
              id: input.id,
              sessionID: input.sessionID,
              type: "user",
              delivery: input.delivery,
              payload: { text: input.text },
              time: { created: 2 },
            }
          },
        })
        const stopPrompt: OpencodeClient["experimental"]["session"]["stopPrompt"] = async (input) => {
          stops.push(input.inboxID)
          if (stops.length === 1) throw new Error("offline")
          return { status: input.inboxID === "msg_a" ? "interrupted" : "withdrawn" }
        }
        Object.assign(api.session.inbox, { list: () => inbox.promise })
        setSessionClient(
          Object.assign(api, {
            experimental: { session: { stopPrompt } },
            message: { list: async () => ({ data: [], cursor: {} }) },
          }),
        )
        const runtime = currentRuntime()!
        runtime.setStatus({ type: "busy" })
        runtime.echo({ id: "msg_a", type: "user", text: "streaming", time: { created: 1 } })
        const first = submitPrompt({ delivery: "queue" })
        const b = (await sent.promise).id!
        abortPrompt()
        failed.reject(new Error("before admission"))
        await first
        const refresh = runtime.refreshMessages()
        await submitPrompt({ delivery: "queue" })
        expect(requests).toEqual([b, b])
        expect(state.sessionPending).toEqual([])
        abortPrompt()
        abortPrompt()
        await settleSubmissions()
        expect(stops).toEqual([b, b])
        runtime.apply({
          id: "enqueued-b",
          created: 2,
          durable: { aggregateID: "session", seq: 1, version: 1 },
          type: "session.inbox.enqueued",
          data: {
            sessionID: "session",
            inboxID: b,
            item: { type: "user", delivery: "queue", payload: { text: "B" } },
          },
        })
        expect(state.sessionPending).toEqual([])
        abortPrompt()
        await settleSubmissions()
        expect(stops).toEqual([b, b, "msg_a"])
        inbox.resolve([])
        await refresh
      })

      test(`${agent} targets an explicitly retried queue item already loaded on reopen`, async () => {
        setState("server", { url: origin, localAgent: agent, suggestedQuestions: [], welcomeText: "" })
        setState("session", { ...session(), agent })
        const sends: string[] = []
        const stops: string[] = []
        const api = client({
          async send(input) {
            sends.push(input.id!)
            throw new Error("lost receipt")
          },
        })
        setSessionClient(api)
        setSessionStatus({ type: "busy" })
        await submitPrompt({ delivery: "queue" })
        const retry = prompt.store[0].retry!
        const stopPrompt: OpencodeClient["experimental"]["session"]["stopPrompt"] = async (input) => {
          stops.push(input.inboxID)
          return { status: input.inboxID === retry.id ? "withdrawn" : "interrupted" }
        }
        api.session.inbox.list = async () =>
          [retry.id, "msg_c"].map((id) => ({
            id,
            sessionID: "session",
            type: "user",
            delivery: "queue",
            payload: { text: id === retry.id ? "explain this" : "C" },
            time: { created: 2 },
          }))
        api.message = {
          list: async () => ({ data: [{ id: "msg_a", type: "user", text: "A", time: { created: 1 } }], cursor: {} }),
        }
        setSessionClient(Object.assign(api, { experimental: { session: { stopPrompt } } }))
        setSessionStatus({ type: "busy" })
        prompt.restore({ ...draft(), retry })
        await currentRuntime()!.refreshMessages()
        expect(state.sessionPending.map((item) => item.id)).toEqual([retry.id, "msg_c"])
        expect(stops).toEqual([])
        await submitPrompt({ delivery: "queue" })
        expect(sends).toEqual([retry.id])
        abortPrompt()
        abortPrompt()
        await settleSubmissions()
        expect(stops).toEqual([retry.id])
        expect(state.sessionPending.map((item) => item.id)).toEqual(["msg_c"])
        abortPrompt()
        await settleSubmissions()
        expect(stops).toEqual([retry.id, "msg_a"])
      })

      test(`${agent} reconciles an unchanged queued draft when idle Send selects steer`, async () => {
        setState("server", { url: origin, localAgent: agent, suggestedQuestions: [], welcomeText: "" })
        setState("session", { ...session(), agent })
        const requests: SessionPromptInput[] = []
        const api = client({
          async send(input) {
            requests.push(input)
            if (requests.length === 1) throw new Error("lost receipt")
          },
        })
        setSessionClient(api)
        setSessionStatus({ type: "busy" })
        await submitPrompt({ delivery: "queue" })
        const saved = prompt.store[0].retry!
        setSessionClient(api)
        prompt.restore({ ...draft(), retry: saved })
        await submitPrompt({ delivery: "steer" })
        expect(requests).toHaveLength(2)
        expect(requests[1]).toMatchObject({ id: saved.id, delivery: "queue", files: requests[0].files })
        expect(state.sessionMessages).toEqual([])
        expect(state.sessionPending).toEqual([])
      })

      test(`${agent} retains a queued ID after admission while a peer is visible`, async () => {
        setState("server", { url: origin, localAgent: agent, suggestedQuestions: [], welcomeText: "" })
        setState("session", { ...session(), agent })
        setSessionStatus({ type: "busy" })
        const calls: unknown[] = []
        const api = client({
          send: async (input) => ({
            id: input.id,
            sessionID: input.sessionID,
            type: "user",
            delivery: input.delivery,
            payload: { text: input.text },
            time: { created: 2 },
          }),
        })
        const stopped = Promise.withResolvers<void>()
        const stopPrompt: OpencodeClient["experimental"]["session"]["stopPrompt"] = async (input) => {
          calls.push(input)
          await stopped.promise
          return { status: "withdrawn" }
        }
        setSessionClient(Object.assign(api, { experimental: { session: { stopPrompt } } }))
        await submitPrompt({ delivery: "queue" })
        const queued = state.sessionPending[0].id
        setState("sessionMessages", [{ id: "msg_peer", type: "user", text: "peer", time: { created: 1 } }])
        abortPrompt()
        abortPrompt()
        stopped.resolve()
        await Promise.resolve()
        expect(calls).toEqual([{ sessionID: "session", inboxID: queued }])
      })

      test.each(["withdrawn", "interrupted", "lost receipt", "lost stop", "shared", "unknown", "handoff"] as const)(
        `${agent} keeps Stop bound to one submission after %s`,
        async (outcome) => {
          setState("server", { url: origin, localAgent: agent, suggestedQuestions: [], welcomeText: "" })
          setState("session", { ...session(), agent })
          const sent = Promise.withResolvers<unknown>()
          const receipt = Promise.withResolvers<void>()
          const stopped = Promise.withResolvers<void>()
          const reply = Promise.withResolvers<void>()
          const calls: unknown[] = []
          const api = client({
            send(input) {
              calls.push("send")
              sent.resolve(input)
              return receipt.promise
            },
            cancel: async () => {
              calls.push("cancel")
              throw new Error("Inbox unavailable")
            },
          })
          api.session.interrupt = async () => {
            calls.push("broad")
            return { interrupted: true }
          }
          const stopPrompt: OpencodeClient["experimental"]["session"]["stopPrompt"] = async (input) => {
            calls.push(input)
            stopped.resolve()
            await reply.promise
            if (outcome === "lost stop") throw new Error("No receipt")
            if (outcome === "handoff") return { status: "inactive" }
            if (outcome === "lost receipt") return { status: "interrupted" }
            return { status: outcome }
          }
          setSessionClient(Object.assign(api, { experimental: { session: { stopPrompt } } }))
          const submission = submitPrompt()
          const id = state.sessionMessages[0].id
          expect(await sent.promise).toMatchObject({ id })
          abortPrompt()
          abortPrompt()
          prompt.set("newer")
          if (outcome === "lost receipt") receipt.reject(new Error("No receipt"))
          else receipt.resolve()
          await stopped.promise
          if (outcome === "handoff") calls.push("peer started")
          reply.resolve()
          await submission
          expect(calls).toEqual([
            "send",
            { sessionID: "session", inboxID: id },
            ...(outcome === "handoff" ? ["peer started"] : []),
          ])
          expect(state.error !== "").toBe(["lost stop", "shared", "unknown", "handoff"].includes(outcome))
          expect(prompt.current()).toBe("newer")
          expect(state.submitting).toBe(false)
        },
      )
    }

    test("Stop still reaches active work while a follow-up is waiting for admission", async () => {
      const sending = Promise.withResolvers<void>()
      const calls: unknown[] = []
      const api = client({ send: () => sending.promise })
      api.session.interrupt = async (input) => {
        calls.push(input)
        return { interrupted: true }
      }
      setSessionClient(api)
      setSessionStatus({ type: "busy" })
      const pending = submitPrompt({ delivery: "queue" })
      abortPrompt()
      expect(calls).toEqual([{ sessionID: "session", resume: true }])
      sending.resolve()
      await pending
      expect(calls).toHaveLength(1)
    })

    test("waits for configuration, echoes the request, and leaves a successful draft clear", async () => {
      const configured = Promise.withResolvers<void>()
      const requests: unknown[] = []
      setSessionClient(
        client({
          configure: () => configured.promise,
          send: async (value) => {
            requests.push(value)
          },
        }),
      )

      const pending = submitPrompt()
      const echo = state.sessionMessages[0]
      expect(requests).toEqual([])
      expect(state.submitting).toBe(true)
      expect(state.sessionStatus).toEqual({ type: "busy" })
      expect(idleStatus).toEqual({ type: "idle" })
      expect(prompt.capture()).toEqual({ prompt: "", attachments: [] })
      expect(echo).toMatchObject({ type: "user", text: "explain this" })

      configured.resolve()
      await pending

      expect(requests).toEqual([
        {
          sessionID: "session",
          id: echo.id,
          text: "explain this",
          files: [{ uri: "data:image/png;base64,aGVsbG8=", name: "image.png" }],
          delivery: "steer",
          metadata: { agent: "7777" },
        },
      ])
      expect(prompt.capture()).toEqual({ prompt: "", attachments: [] })
      expect(state.submitting).toBe(false)
    })

    test("queues attachments without reconfiguring active work or echoing a new dialog", async () => {
      const requests: SessionPromptInput[] = []
      setState({
        sessionStatus: { type: "busy" },
        selectedModel: { providerID: "provider", modelID: "model" },
        models: [{ providerID: "provider", modelID: "model" } as ModelOption],
      })
      setSessionClient(
        client({
          configure: () => {
            throw new Error("Queued prompts must not switch the active agent")
          },
          send: async (value) => {
            const input = value as SessionPromptInput
            requests.push(input)
            return {
              id: input.id,
              sessionID: input.sessionID,
              type: "user",
              delivery: input.delivery,
              payload: { text: input.text },
              time: { created: 1 },
            }
          },
        }),
      )

      await submitPrompt({ delivery: "queue" })

      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({
        delivery: "queue",
        text: "explain this",
        files: [{ uri: "data:image/png;base64,aGVsbG8=", name: "image.png" }],
        metadata: { agent: "7777", model: { providerID: "provider", modelID: "model" } },
      })
      expect(state.sessionPending).toHaveLength(1)
      expect(state.sessionMessages).toEqual([])
      expect(state.sessionStatus).toEqual({ type: "busy" })
      expect(prompt.capture()).toEqual({ prompt: "", attachments: [] })
    })

    test.each(["steer", "queue"] as const)(
      "a failed %s follow-up restores the draft and keeps the active turn busy",
      async (delivery) => {
        setSessionClient(
          client({
            send: async () => {
              throw new Error("follow-up failed")
            },
          }),
        )

        setSessionStatus({ type: "busy" })
        await submitPrompt({ delivery })

        expect(prompt.capture()).toEqual(draft())
        expect(state.sessionStatus).toEqual({ type: "busy" })
        expect(state.submitting).toBe(false)
        expect(state.error).toBe("follow-up failed")
        expect(state.sessionMessages).toEqual([])
      },
    )

    test("does not resurrect an admission when its inbox event arrived before HTTP completed", async () => {
      const admission = Promise.withResolvers<unknown>()
      setSessionClient(client({ send: () => admission.promise }))
      const pending = submitPrompt({ delivery: "queue" })
      currentRuntime()!.updatePending(() => [])
      admission.resolve({
        id: "already-delivered",
        sessionID: "session",
        type: "user",
        delivery: "queue",
        payload: { text: "done" },
        time: { created: 1 },
      })
      await pending
      expect(state.sessionPending).toEqual([])
    })

    test.each(["steer", "queue"] as const)(
      "replays a lost %s admission without recreating a pending row",
      async (delivery) => {
        setState("server", {
          url: "http://localhost:4096",
          localAgent: "7777",
          suggestedQuestions: [],
          welcomeText: "",
        })
        const ids: string[] = []
        setSessionClient(
          client({
            send: async (value) => {
              const input = value as SessionPromptInput
              ids.push(input.id!)
              if (ids.length === 1) throw new Error("acknowledgement lost")
              return {
                id: input.id,
                sessionID: input.sessionID,
                delivery,
                type: "user",
                time: { created: 1 },
                payload: { text: input.text },
              }
            },
          }),
        )
        await submitPrompt({ delivery })
        expect(prompt.store[0].retry).toMatchObject({ id: ids[0] })
        expect(state.sessionMessages).toEqual([])
        await submitPrompt({ delivery })
        expect(ids).toHaveLength(2)
        expect(ids[1]).toBe(ids[0])
        expect(state.sessionPending).toEqual([])
        expect(prompt.store[0].retry).toBeUndefined()
        expect(prompt.current()).toBe("")
      },
    )

    test.each(["pending", "cancelled"] as const)(
      "recognizes %s server evidence before a manual retry",
      async (kind) => {
        setState("server", {
          url: "http://localhost:4096",
          localAgent: "7777",
          suggestedQuestions: [],
          welcomeText: "",
        })
        let sends = 0
        setSessionClient(
          client({
            send: async () => {
              sends++
              throw new Error("lost")
            },
          }),
        )
        await submitPrompt({ delivery: "queue" })
        const inboxID = prompt.store[0].retry!.id
        const sessionID = "session"
        const event = { id: "evt_retry", created: 2, durable: { aggregateID: sessionID, seq: 1, version: 1 as const } }
        currentRuntime()!.apply(
          kind === "pending"
            ? {
                ...event,
                type: "session.inbox.enqueued",
                data: { sessionID, inboxID, item: { type: "user", delivery: "queue", payload: { text: "accepted" } } },
              }
            : { ...event, type: "session.inbox.cancelled", data: { sessionID, inboxID } },
        )
        await submitPrompt({ delivery: "queue" })
        expect(sends).toBe(1)
        expect(prompt.dirty()).toBe(false)
        expect(state.error).toBe("")
        expect(state.sessionPending.length).toBe(kind === "pending" ? 1 : 0)
      },
    )

    test("a failed send cannot clear a newer server execution status", async () => {
      const held = Promise.withResolvers<unknown>()
      setSessionClient(client({ configure: () => held.promise, send: async () => {} }))
      const pending = submitPrompt()
      currentRuntime()!.apply({
        id: "execution",
        created: 1,
        durable: { aggregateID: "session", seq: 1, version: 1 },
        type: "session.execution.started",
        data: { sessionID: "session" },
      })
      held.reject(new Error("configuration failed"))
      await pending
      expect(state.sessionStatus).toEqual({ type: "busy" })
      expect(state.submitting).toBe(false)
    })

    test("configuration throws synchronously without leaving submission busy", async () => {
      setSessionClient(
        client({
          configure: () => {
            throw new Error("synchronous configuration")
          },
          send: async () => {},
        }),
      )
      await submitPrompt()
      expect(state.submitting).toBe(false)
      expect(prompt.capture()).toEqual(draft())
      expect(state.error).toBe("synchronous configuration")
    })

    test("a stalled admission settles without overwriting a new draft or recording late success", async () => {
      jest.useFakeTimers()
      const held = Promise.withResolvers<unknown>()
      setSessionClient(client({ send: () => held.promise }))
      const before = composerHistory.entries("normal")
      const pending = submitPrompt({ delivery: "queue" })
      for (let i = 0; i < 10; i++) await Promise.resolve()
      prompt.set("newer draft")
      jest.advanceTimersByTime(60_000)
      await pending
      expect(state.submitting).toBe(false)
      expect(prompt.current()).toBe("newer draft")
      expect(state.error).toContain("timed out")
      held.resolve(undefined)
      await Promise.resolve()
      expect(composerHistory.entries("normal")).toEqual(before)
    })

    test("an SSE admission confirms acceptance when HTTP stalls", async () => {
      let sent: SessionPromptInput | undefined
      setSessionClient(
        client({
          send: (value) => {
            sent = value as SessionPromptInput
            return new Promise(() => {})
          },
        }),
      )
      const pending = submitPrompt({ delivery: "queue" })
      for (let i = 0; i < 10; i++) await Promise.resolve()
      expect(sent).toBeDefined()
      currentRuntime()!.apply({
        id: "event",
        created: 1,
        durable: { aggregateID: "session", seq: 1, version: 1 },
        type: "session.inbox.enqueued",
        data: {
          sessionID: "session",
          inboxID: sent!.id!,
          item: { type: "user", delivery: "queue", payload: { text: "accepted" } },
        },
      })
      await pending
      expect(state.submitting).toBe(false)
      expect(state.error).toBe("")
      expect(composerHistory.entries("normal")[0].prompt).toContainEqual({
        type: "text",
        content: draft().prompt,
        start: 0,
        end: draft().prompt.length,
      })
    })

    test("does not admit a second draft while the first request is pending", async () => {
      const sending = Promise.withResolvers<unknown>()
      setSessionClient(client({ send: () => sending.promise }))
      const pending = submitPrompt({ delivery: "queue" })
      prompt.set("next draft")
      expect(submitPrompt({ delivery: "steer" })).toBeUndefined()
      expect(prompt.current()).toBe("next draft")
      sending.resolve(undefined)
      await pending
    })

    test.each(["configuration", "prompt"])("restores the draft after a failed %s request", async (stage) => {
      const fail = () => Promise.reject(new Error("send failed"))
      setSessionClient(client({ configure: stage === "configuration" ? fail : undefined, send: fail }))
      setState("session", { ...session(), revert: { messageID: "previous" } })

      await submitPrompt()

      expect(prompt.capture()).toEqual(draft())
      expect(state.sessionMessages).toEqual([])
      expect(state.session?.revert).toEqual({ messageID: "previous" })
      expect(state.sessionStatus).toEqual({ type: "idle" })
      expect(state.submitting).toBe(false)
      expect(state.error).toContain("send failed")
      expect(idleStatus).toEqual({ type: "idle" })
    })

    test("keeps a new draft when sending the previous prompt fails", async () => {
      const configured = Promise.withResolvers<void>()
      setSessionClient(client({ configure: () => configured.promise, send: async () => {} }))

      const pending = submitPrompt()
      prompt.set("follow-up")
      configured.reject(new Error("send failed"))
      await pending

      expect(prompt.capture()).toEqual({ prompt: "follow-up", attachments: [] })
      expect(state.sessionMessages).toEqual([])
    })

    test.each(["success", "failure", "success-return", "failure-return"])(
      "ignores an old session's %s after switching",
      async (outcome) => {
        const configured = Promise.withResolvers<void>()
        setSessionClient(client({ configure: () => configured.promise, send: async () => {} }))

        const pending = submitPrompt()
        setSessionClient(client({ send: async () => {} }), session("next"))
        if (outcome.endsWith("return")) setSessionClient(client({ send: async () => {} }), session())
        setState({ sessionMessages: [], submitting: true, sessionStatus: { type: "busy" }, error: "new session error" })
        prompt.restore({ prompt: "new session draft", attachments: [] })
        if (outcome.startsWith("success")) configured.resolve()
        if (outcome.startsWith("failure")) configured.reject(new Error("old session error"))
        await pending

        expect(prompt.capture()).toEqual({ prompt: "new session draft", attachments: [] })
        expect(state.sessionMessages).toEqual([])
        expect(state.sessionStatus).toEqual({ type: "busy" })
        expect(state.submitting).toBe(true)
        expect(state.error).toBe("new session error")
      },
    )
  })
})
