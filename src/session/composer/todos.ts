import type { ConfigEntry, SessionMessageInfo } from "@opencode/client/promise"

export type Todo = {
  content: string
  status: "pending" | "in_progress" | "completed" | "cancelled"
}

export type TodoPlan = { todos: Todo[]; current: Todo; done: number; more: number }

// The server resolves experimental as a whole. A later block without todo also disables an earlier opt-in.
export function todoEnabled(entries: readonly ConfigEntry[]) {
  const last = entries.findLast((entry) => entry.type === "document" && entry.info.experimental)
  return last?.type === "document" && last.info.experimental?.todo === true
}

function readTodo(value: unknown): Todo | undefined {
  if (!value || typeof value !== "object" || !("content" in value)) return
  if (typeof value.content !== "string" || !value.content.trim()) return
  const status = "status" in value ? value.status : undefined
  return {
    content: value.content,
    status: status === "in_progress" || status === "completed" || status === "cancelled" ? status : "pending",
  }
}

export function todoPlan(input: unknown): TodoPlan | undefined {
  if (!Array.isArray(input)) return
  const todos: Todo[] = []
  let running: Todo | undefined
  let pending: Todo | undefined
  let done = 0
  let more = 0
  for (const item of input) {
    const todo = readTodo(item)
    if (!todo) continue
    todos.push(todo)
    if (todo.status === "in_progress") {
      if (running) more++
      else running = todo
    }
    if (todo.status === "pending") pending ??= todo
    if (todo.status === "completed") done++
  }
  const current = running ?? pending
  if (current) return { todos, current, done, more }
}

// The compact timeline already applies the undo boundary. A completed call replaces the entire
// plan, even when it clears the list. Never fall back to an older snapshot in that case.
export function sessionTodos(messages: readonly SessionMessageInfo[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.type !== "assistant") continue
    const call = message.content.findLast(
      (part) => part.type === "tool" && part.name === "todowrite" && part.state.status === "completed",
    )
    if (call?.type === "tool" && call.state.status === "completed") return call.state.input?.todos
  }
}
