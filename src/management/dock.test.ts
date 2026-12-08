import { expect, test } from "bun:test"
import { createDock } from "./dock"

test("reopening or updating an extension tab replaces its parameters", () => {
  const dock = createDock(() => "conversation")
  dock.open("notes", { params: { name: "first", task: "old task" } })
  dock.open("notes", { params: { name: "second" } })
  expect(dock.tabs()[0].params).toEqual({ name: "second" })
  dock.updateParams("notes", {})
  expect(dock.tabs()[0].params).toEqual({})
})
