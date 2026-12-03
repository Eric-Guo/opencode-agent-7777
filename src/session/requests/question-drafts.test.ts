import { expect, test } from "bun:test"
import { createQuestionDraftCache, questionScope } from "./question-drafts"

test("a pending-form read or settlement only expires drafts in its own scope", () => {
  const cache = createQuestionDraftCache()
  const scope = questionScope("one", "C:\\Work")
  const alias = questionScope("one", "c:/work/")
  const elsewhere = questionScope("one", "C:\\Elsewhere")
  const otherServer = questionScope("two", "C:\\Work")
  const request = { sessionID: "parent", id: "form" }
  const child = { ...request, sessionID: "child" }
  for (const [index, value] of [scope, elsewhere, otherServer].entries())
    cache.open(value, request)!.save({ tab: index + 1, answers: [] })
  cache.open(scope, child)!.save({ tab: 2, answers: [] })

  cache.retain(alias, { child: [child] })
  expect(cache.open(scope, request)?.initial).toBeUndefined()
  expect(cache.open(scope, child)?.initial).toEqual({ tab: 2, answers: [] })
  cache.forget(alias, child)
  expect(cache.open(scope, child)?.initial).toBeUndefined()
  expect(cache.open(elsewhere, request)?.initial).toEqual({ tab: 2, answers: [] })
  expect(cache.open(otherServer, request)?.initial).toEqual({ tab: 3, answers: [] })
  expect(cache.open(questionScope(undefined, "/work"), request)).toBeUndefined()
})

test("keeps the 100 most recently edited drafts when abandoned directories stop reporting", () => {
  const cache = createQuestionDraftCache()
  const open = (id: number) => cache.open("scope", { sessionID: "s", id: String(id) })!
  for (let id = 0; id < 100; id++) open(id).save({ tab: 1, answers: [] })
  open(0).save({ tab: 2, answers: [] })
  open(100).save({ tab: 3, answers: [] })
  expect(open(0).initial).toEqual({ tab: 2, answers: [] })
  expect(open(1).initial).toBeUndefined()
  expect(open(100).initial).toEqual({ tab: 3, answers: [] })
})
