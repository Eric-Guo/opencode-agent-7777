// This origin is a name for the SDK only. No network fetch is issued.
export const origin = "https://sigma.invalid"

const fixed = new Map([
  ["GET event", "stream"],
  ["GET session", "sessions"],
  ["POST session", "create"],
  ["GET session/active", "active"],
  ["POST experimental/session/import", "import"],
  ["GET form", "globalForms"],
  ["GET permission/request", "permissions"],
  ["GET provider", "providers"],
  ["GET model", "models"],
  ["GET model/default", "defaultModel"],
  ["GET agent", "agents"],
  ["GET integration", "integrations"],
  ["GET websearch/provider", "searchProviders"],
  ["GET experimental/flag", "flags"],
  ["GET shell", "shells"],
  ["GET location", "location"],
  ["GET experimental/job", "jobs"],
])

const scoped = new Map([
  ["GET", "open"],
  ["DELETE", "remove"],
  ["PATCH", "update"],
  ["POST/fork", "fork"],
  ["GET/message", "history"],
  ["GET/inbox", "inbox"],
  ["PATCH/inbox/:id", "queue"],
  ["DELETE/inbox/:id", "cancel"],
  ["POST/prompt", "send"],
  ["POST/interrupt", "stop"],
  ["POST/compact", "compact"],
  ["POST/revert/stage", "stage"],
  ["DELETE/revert", "clear"],
  ["POST/revert/commit", "commit"],
  ["GET/diff", "diff"],
  ["GET/context", "context"],
  ["POST/model", "model"],
  ["POST/agent", "agent"],
  ["GET/form", "forms"],
  ["POST/form/:id/reply", "answer"],
  ["DELETE/form/:id", "dismiss"],
  ["POST/permission/:id/reply", "permit"],
])

export async function operation(request: Request, directory: string, agent?: string) {
  const url = new URL(request.url)
  if (url.origin !== origin || !url.pathname.startsWith("/api/")) throw new Error("Unknown destination")
  const path = url.pathname.slice(5)
  const method = request.method
  let op = fixed.get(method + " " + path)
  let session: string | undefined
  let item: string | undefined
  if (agent === "plm-meeting") {
    if (method === "GET" && path === "project") op = "meetingProject"
    if (method === "GET" && path === "server/my-todo/projects") op = "meetingProjects"
    if (method === "GET" && path === "fs/list") op = "meetingListFiles"
    if (method === "GET" && path === "fs/find") op = "meetingFindFiles"
    if (method === "GET" && path.startsWith("fs/read/")) {
      op = "meetingReadFile"
      item = decodeURIComponent(path.slice("fs/read/".length))
    }
    const project = /^project\/([\w-]+)$/.exec(path)
    if (method === "PATCH" && project) {
      op = "meetingSelectProject"
      item = project[1]
    }
  }
  if (agent && method === "GET" && path === `experimental/skill/agent/${agent}`) op = "skills"
  if (op === "jobs") {
    session = url.searchParams.get("sessionID") ?? undefined
    url.searchParams.delete("sessionID")
  }
  if (!op) {
    const stop = /^experimental\/session\/([\w-]+)\/inbox\/(msg_[\w-]+)\/stop$/.exec(path)
    if (method === "POST" && stop) {
      op = "stopPrompt"
      session = stop[1]
      item = stop[2]
    }
    const child = /^experimental\/job\/([\w-]+)\/cancel$/.exec(path)
    const special = /^experimental\/session\/([\w-]+)\/(export|context\/usage)$/.exec(path)
    const target = /^session\/([\w-]+)(.*)$/.exec(path)
    if (method === "POST" && child) {
      op = "stopJob"
      item = child[1]
    }
    if (method === "GET" && special) {
      op = special[2] === "export" ? "export" : "usage"
      session = special[1]
    }
    if (target) {
      session = target[1]
      const suffix = target[2]!.replace(/^\/(inbox|form|permission)\/([\w-]+)/, (_, name, id) => {
        item = id
        return "/" + name + "/:id"
      })
      op = scoped.get(method + suffix)
    }
  }
  if (!op) throw new Error("Unsupported Sigma operation")
  const query = Array.from(url.searchParams).filter(([key, value]) => {
    if (key !== "location[directory]" && key !== "directory") return true
    if (value !== directory) throw new Error("Outside this project")
    return false
  })
  if (op === "skills" && query.length) throw new Error("Unsupported catalog query")
  const body: unknown = request.body ? await request.json() : undefined
  return { op, session, item, query, body }
}
