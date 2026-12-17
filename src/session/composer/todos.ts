import type { TaskDetail } from "@cybros/agent"

type Task = Pick<TaskDetail["task"], "kind" | "key" | "tool_alias" | "tool_name" | "status">
export type Todo = {
  content: string
  status: "pending" | "in_progress" | "completed" | "cancelled" | "failed"
}
export type TodoPlan = { todos: Todo[]; current: Todo; done: number; more: number }

export function runTodos(tasks: readonly Task[]) {
  const todos: Todo[] = []
  for (const task of tasks) {
    if (task.kind !== "tool_task") continue
    const content = task.tool_alias || task.tool_name || task.key
    switch (task.status) {
      case "running":
      case "dispatched":
        todos.push({ content, status: "in_progress" })
        break
      case "waiting":
      case "awaiting_input":
      case "needs_approval":
        todos.push({ content, status: "pending" })
        break
      case "completed":
        todos.push({ content, status: "completed" })
        break
      case "skipped":
      case "canceled":
        todos.push({ content, status: "cancelled" })
        break
      case "failed":
      case "timed_out":
      case "uncertain":
        todos.push({ content, status: "failed" })
    }
  }
  return todos
}

export function todoPlan(todos: Todo[] = []): TodoPlan | undefined {
  const running = todos.filter((todo) => todo.status === "in_progress")
  const current = running[0] ?? todos.find((todo) => todo.status === "pending")
  if (!current) return
  const done = todos.filter((todo) => todo.status === "completed").length
  return { todos, current, done, more: Math.max(0, running.length - 1) }
}
