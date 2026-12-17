import { expect, test } from "bun:test"
import type { ConfigEntry, JsonValue, SessionMessageAssistantTool, SessionMessageInfo } from "@opencode/client/promise"
import { projectTimelineHistory } from "../timeline/controller-projection"
import { sessionTodos, todoEnabled, todoPlan } from "./todos"

const planFor = (messages: SessionMessageInfo[]) => todoPlan(sessionTodos(messages))

function write(todos: JsonValue): SessionMessageAssistantTool {
  return {
    type: "tool",
    name: "todowrite",
    id: "call",
    time: { created: 2, completed: 3 },
    state: { status: "completed", input: { todos }, content: [{ type: "text", text: "Updated" }] },
  }
}

function step(id: string, ...content: SessionMessageAssistantTool[]): SessionMessageInfo {
  return {
    type: "assistant",
    id,
    agent: "7777",
    model: { id: "fixture", providerID: "fixture" },
    time: { created: 2 },
    content,
  }
}

test("only the last document with an experimental block can enable todos", () => {
  const enabled = { type: "document", info: { experimental: { todo: true } } } satisfies ConfigEntry
  expect(todoEnabled([])).toBe(false)
  expect(todoEnabled([enabled, { type: "document", info: {} }])).toBe(true)
  expect(todoEnabled([enabled, { type: "document", info: { experimental: {} } }])).toBe(false)
  expect(todoEnabled([enabled, { type: "document", info: { experimental: { todo: false } } }])).toBe(false)
})

test("the latest completed plan prefers active tasks, counts parallel work and drops malformed items", () => {
  const call = write([
    null,
    { content: false },
    { content: "   " },
    { content: "First", status: "completed" },
    { content: "Next", status: "unknown" },
    { content: "Current", status: "in_progress" },
    { content: "Skipped", status: "cancelled" },
    { content: "Parallel", status: "in_progress" },
  ])
  const messages = [step("a", write([{ content: "Old" }]), call)]
  const before = structuredClone(messages)
  expect(planFor(messages)).toEqual({
    todos: [
      { content: "First", status: "completed" },
      { content: "Next", status: "pending" },
      { content: "Current", status: "in_progress" },
      { content: "Skipped", status: "cancelled" },
      { content: "Parallel", status: "in_progress" },
    ],
    current: { content: "Current", status: "in_progress" },
    done: 1,
    more: 1,
  })
  expect(messages).toEqual(before)
})

test("a later unfinished tool does not replace the most recent completed write before undo", () => {
  const messages = [
    step("a", write([{ content: "Pending" }])),
    step("b", { ...write([]), state: { status: "streaming", input: "" } }, { ...write([]), name: "other" }),
    step("c", write([{ content: "Reverted" }])),
  ]
  expect(planFor(messages)?.current.content).toBe("Reverted")
  const visible = projectTimelineHistory(messages, "c")
  expect(planFor(visible.messages)?.current).toEqual({ content: "Pending", status: "pending" })
})

test("empty, malformed or fully settled writes retire the plan without resurrecting old work", () => {
  const saved = step("a", write([{ content: "Old" }]))
  for (const todos of [
    [],
    "invalid",
    [null],
    [
      { content: "A", status: "cancelled" },
      { content: "B", status: "completed" },
    ],
  ]) {
    expect(planFor([saved, step("b", write(todos))])).toBeUndefined()
  }
  expect(planFor([])).toBeUndefined()
})
