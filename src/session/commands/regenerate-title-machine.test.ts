import { expect, test } from "bun:test"
import {
  createSessionTitleRegenerateState,
  findSessionTitleRegeneration,
  transitionSessionTitleRegenerate,
} from "./regenerate-title-machine"

const server = { url: "http://fixture.local", localAgent: "7777", welcomeText: "", suggestedQuestions: [] }
const request = { type: "requested", server, sessionID: "first" } as const

test("admits one attempt per server instance and session ID", () => {
  const initial = createSessionTitleRegenerateState()
  const first = transitionSessionTitleRegenerate(initial, request)
  expect(first.effects).toEqual([{ type: "run", attempt: 1 }])
  expect(findSessionTitleRegeneration(initial, server, "first")).toBeUndefined()
  expect(transitionSessionTitleRegenerate(first.state, request)).toEqual({ state: first.state, effects: [] })

  const second = transitionSessionTitleRegenerate(first.state, { ...request, sessionID: "second" })
  const otherServer = { ...server }
  const third = transitionSessionTitleRegenerate(second.state, { ...request, server: otherServer })
  expect(second.effects).toEqual([{ type: "run", attempt: 2 }])
  expect(third.effects).toEqual([{ type: "run", attempt: 3 }])
  expect(findSessionTitleRegeneration(third.state, server, "first")?.attempt).toBe(1)
  expect(findSessionTitleRegeneration(third.state, server, "second")?.attempt).toBe(2)
  expect(findSessionTitleRegeneration(third.state, otherServer, "first")?.attempt).toBe(3)
})

test("increments rename revisions without altering previous states or other attempts", () => {
  const first = transitionSessionTitleRegenerate(createSessionTitleRegenerateState(), request).state
  const before = transitionSessionTitleRegenerate(first, { ...request, sessionID: "second" }).state
  const renamed = transitionSessionTitleRegenerate(before, { type: "renamed", attempt: 1 })
  const renamedAgain = transitionSessionTitleRegenerate(renamed.state, { type: "renamed", attempt: 1 })
  expect(renamed.effects).toEqual([])
  expect(renamedAgain.effects).toEqual([])
  expect(findSessionTitleRegeneration(before, server, "first")?.renameRevision).toBe(0)
  expect(findSessionTitleRegeneration(renamed.state, server, "first")?.renameRevision).toBe(1)
  expect(findSessionTitleRegeneration(renamedAgain.state, server, "first")?.renameRevision).toBe(2)
  expect(findSessionTitleRegeneration(renamedAgain.state, server, "second")?.renameRevision).toBe(0)
})

test("retirement permits a replacement that ignores stale events", () => {
  const first = transitionSessionTitleRegenerate(createSessionTitleRegenerateState(), request).state
  const renamed = transitionSessionTitleRegenerate(first, { type: "renamed", attempt: 1 }).state
  const retired = transitionSessionTitleRegenerate(renamed, { type: "retired", attempt: 1 })
  expect(retired.effects).toEqual([{ type: "abort", attempt: 1 }])
  expect(findSessionTitleRegeneration(retired.state, server, "first")).toBeUndefined()
  const retry = transitionSessionTitleRegenerate(retired.state, request)
  expect(retry.effects).toEqual([{ type: "run", attempt: 2 }])
  expect(findSessionTitleRegeneration(retry.state, server, "first")).toEqual({
    server,
    sessionID: "first",
    attempt: 2,
    renameRevision: 0,
  })
  for (const type of ["renamed", "finished", "retired"] as const) {
    const stale = transitionSessionTitleRegenerate(retry.state, { type, attempt: 1 })
    expect(stale.state).toBe(retry.state)
    expect(stale.effects).toEqual([])
  }

  const finished = transitionSessionTitleRegenerate(retry.state, { type: "finished", attempt: 2 })
  expect(finished.effects).toEqual([])
  expect(findSessionTitleRegeneration(finished.state, server, "first")).toBeUndefined()
  expect(transitionSessionTitleRegenerate(finished.state, request).effects).toEqual([{ type: "run", attempt: 3 }])
})

test("disposal aborts each active attempt and rejects later events", () => {
  const first = transitionSessionTitleRegenerate(createSessionTitleRegenerateState(), request).state
  const second = transitionSessionTitleRegenerate(first, { ...request, sessionID: "second" }).state
  const disposed = transitionSessionTitleRegenerate(second, { type: "disposed" })
  expect(disposed.state).toEqual({ status: "disposed" })
  expect(disposed.effects).toEqual([
    { type: "abort", attempt: 1 },
    { type: "abort", attempt: 2 },
  ])
  expect(findSessionTitleRegeneration(disposed.state, server, "first")).toBeUndefined()
  for (const event of [request, { type: "finished", attempt: 1 }, { type: "disposed" }] as const) {
    const result = transitionSessionTitleRegenerate(disposed.state, event)
    expect(result.state).toBe(disposed.state)
    expect(result.effects).toEqual([])
  }
})
