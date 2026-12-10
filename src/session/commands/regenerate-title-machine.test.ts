import { expect, test } from "bun:test"
import {
  createSessionTitleRegenerateState,
  findSessionTitleRegeneration,
  transitionSessionTitleRegenerate as update,
} from "./regenerate-title-machine"

test("attempts belong to a Nexus scope and conversation", () => {
  const target = { scope: "first", id: "chat" }
  const other = { scope: "first", id: "other" }
  const switched = { scope: "second", id: "chat" }
  const first = update(createSessionTitleRegenerateState(), { type: "requested", target })
  expect(update(first, { type: "requested", target: { ...target } })).toBe(first)
  const second = update(first, { type: "requested", target: other })
  const third = update(second, { type: "requested", target: switched })
  expect(findSessionTitleRegeneration(third, target)?.attempt).toBe(1)
  expect(findSessionTitleRegeneration(third, other)?.attempt).toBe(2)
  expect(findSessionTitleRegeneration(third, switched)?.attempt).toBe(3)
  const current = update(third, { type: "scopeChanged", scope: switched.scope })
  expect(findSessionTitleRegeneration(current, target)).toBeUndefined()
  expect(findSessionTitleRegeneration(current, other)).toBeUndefined()
  expect(findSessionTitleRegeneration(current, switched)?.attempt).toBe(3)
})

test("a retired response cannot finish a newer attempt, and disposal is final", () => {
  const target = { scope: "scope", id: "chat" }
  const first = update(createSessionTitleRegenerateState(), { type: "requested", target })
  const retired = update(first, { type: "retired", attempt: 1 })
  const retry = update(retired, { type: "requested", target })
  expect(update(retry, { type: "finished", attempt: 1 })).toBe(retry)
  expect(findSessionTitleRegeneration(retry, target)?.attempt).toBe(2)
  expect(findSessionTitleRegeneration(update(retry, { type: "finished", attempt: 2 }), target)).toBeUndefined()
  const disposed = update(retry, { type: "disposed" })
  expect(update(disposed, { type: "requested", target })).toBe(disposed)
})
