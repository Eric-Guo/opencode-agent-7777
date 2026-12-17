import { expect, test } from "bun:test"
import { runTodos, todoPlan } from "./todos"

test("active tools take precedence over waiting tools and only successful tasks count as done", () => {
  const tool = { kind: "tool_task", key: "fallback", tool_name: "read", tool_alias: null }
  const todos = runTodos([
    { ...tool, kind: "model_task", status: "running" },
    { ...tool, status: "waiting" },
    { ...tool, status: "completed" },
    { ...tool, status: "running", tool_alias: "Inspect" },
    { ...tool, status: "dispatched" },
    { ...tool, status: "timed_out" },
    { ...tool, status: "canceled" },
  ])
  expect(todos.map((task) => task.status)).toEqual([
    "pending",
    "completed",
    "in_progress",
    "in_progress",
    "failed",
    "cancelled",
  ])
  expect(todoPlan(todos)).toMatchObject({ current: { content: "Inspect" }, done: 1, more: 1 })
  expect(todoPlan(todos.slice(0, 2))?.current.content).toBe("read")
  expect(todoPlan(todos.slice(4))).toBeUndefined()
  expect(todoPlan()).toBeUndefined()
})
