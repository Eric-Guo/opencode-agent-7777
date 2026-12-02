import type { IntegrationInfo, ModelInfo, ProviderInfo } from "@opencode/client/promise"
import { expect, type Page } from "@playwright/test"
import modelConfig from "../src/providers/models/default-config.json" with { type: "json" }
import { setupSession } from "./session.fixture"

const basePath = "/component-tests"
const location = { directory: "C:\\Work\\Agent" }

export async function enableModelManager(page: Page) {
  // Vite serves the source-configured deployment switch as a module. Compiled opt-in
  // bundles already contain the enabled value and never request this module.
  await page.route("**/src/providers/models/default-config.json*", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `export default ${JSON.stringify({ ...modelConfig, manageModels: true })}`,
    }),
  )
}

export async function setupProviderSession(
  page: Page,
  integrations: IntegrationInfo[],
  options: { paste?: boolean } = {},
) {
  await enableModelManager(page)
  let available = false
  let terminal = false
  let invalidKey = false
  const writes: string[] = []
  const pasted: string[] = []
  const modelRow: ModelInfo = {
    id: "catalog-test",
    modelID: "api-test",
    providerID: "workspace-fixture",
    name: "Fixture model",
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    variants: [],
    cost: [],
    time: { released: 0 },
    limit: { context: 4000, output: 512 },
    status: "active",
    enabled: true,
  }
  const provider: ProviderInfo = {
    id: modelRow.providerID,
    name: "Fixture workspace",
    integrationID: "example",
    activation: "enabled",
    package: "fixture",
  }
  const attemptTime = { created: Date.now(), expires: Date.now() + 120_000 }
  // Use the shared session fixture only for these expected composer reads.
  const composerReads = new Set([
    "agent",
    "audio/recording/status",
    "command",
    "event",
    "form",
    "fs/list",
    "permission/request",
    "project",
    "session",
    "session/active",
    "session/ses_0",
    "session/ses_0/inbox",
    "session/ses_0/message",
    "skill",
  ])
  const { errors } = await setupSession(page, undefined, [], {
    apiBasePath: basePath,
    beforeOpen: () =>
      page.route("**/api/**", async (route) => {
        const req = route.request()
        const url = new URL(req.url())
        expect(url.pathname.startsWith(basePath + "/api/")).toBe(true)
        if (req.method() === "GET" && composerReads.has(url.pathname.slice((basePath + "/api/").length)))
          return route.fallback()
        const [, , , resource, id, action, kind, attemptID, complete] = url.pathname.split("/")
        const json = (data: unknown) => route.fulfill({ json: { location, data } })
        const empty = () => route.fulfill({ status: 204 })
        const method = req.method()
        if (resource === "credential") {
          expect(url.search).toBe("")
          const integration = integrations.find((item) =>
            item.connections.some((c) => c.type === "credential" && c.id === id),
          )
          const index = integration?.connections.findIndex((c) => c.type === "credential" && c.id === id) ?? -1
          if (integration && index >= 0) {
            const account = integration.connections[index]
            if (account.type === "credential") {
              if (method === "PATCH" && !action) account.label = req.postDataJSON().label
              else if (method === "POST" && action === "activate") {
                integration.connections.splice(index, 1)
                integration.connections.unshift(account)
              } else if (method === "DELETE" && !action) integration.connections.splice(index, 1)
              else throw new Error(`Unexpected credential operation ${method} ${action}`)
              writes.push(`${method} ${id}`)
              return empty()
            }
          }
          throw new Error("Unexpected credential target")
        }
        expect(url.searchParams.get("location[directory]")).toBe(location.directory)
        if (method === "GET") {
          if (resource === "model" && id === "default") return json(null)
          if (resource === "model" && !id) return json(available ? [modelRow] : [])
          if (resource === "provider" && !id) return json(available ? [provider] : [])
          if (resource === "integration" && !id) return json(integrations)
        }
        const integration = integrations.find((row) => row.id === id)
        if (!integration || resource !== "integration") throw new Error(`Unexpected fixture route ${url.pathname}`)
        if (method === "GET" && !action) return json(integration)
        if (action === "connect" && method === "POST" && !attemptID) {
          const body = req.postDataJSON()
          writes.push(kind)
          if (kind === "key") {
            if (invalidKey)
              return route.fulfill({
                status: 400,
                json: { _tag: "InvalidRequestError", message: "Fixture key rejected" },
              })
            expect(body.key).toBe("fixture-only-key")
          }
          if (kind === "external")
            expect(body).toEqual({ methodID: "account", answer: { region: "eu", count: 0, ack: true } })
          if (kind === "key" || kind === "external") {
            integration.connections.unshift({ type: "credential", method: kind, id: "added", label: "Added account" })
            return empty()
          }
          const attempt = { attemptID: "attempt", time: attemptTime }
          if (kind === "command") return json(attempt)
          if (kind === "oauth")
            return json({
              ...attempt,
              mode: body.methodID === "code" ? "code" : "auto",
              paste: options.paste ?? true,
              url: "https://example.invalid/authorize",
              instructions: "Finish fixture sign-in",
            })
        }
        if (action === "connect" && attemptID === "attempt") {
          if (method === "GET")
            return json({
              status: terminal ? "complete" : "pending",
              time: attemptTime,
              ...(!terminal && kind === "command" ? { message: "Waiting for fixture command" } : {}),
            })
          if (method === "DELETE") {
            writes.push("cancel")
            return empty()
          }
          if (method === "POST" && complete === "complete") {
            pasted.push(req.postDataJSON().code)
            terminal = true
            writes.push("complete")
            return empty()
          }
        }
        throw new Error(`Unexpected ${method} ${url.pathname}`)
      }),
  })
  const model = page.getByRole("button", { name: "Model", exact: true })
  await expect(model).toBeEnabled()
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const open = async () => {
    await model.click()
    await button("Manage models").click()
    await button("Connect provider").click()
    return page.getByRole("dialog", { name: "Connect provider" })
  }
  return {
    model,
    button,
    open,
    writes,
    pasted,
    errors,
    finishAttempt() {
      terminal = true
    },
    publishModel() {
      available = true
    },
    rejectKey(value: boolean) {
      invalidKey = value
    },
  }
}
