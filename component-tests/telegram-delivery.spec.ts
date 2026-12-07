import { openSettingsSection } from "./session.fixture"
import { expect, test } from "@playwright/test"

test("Telegram delivery status only retries an active issue", async ({ page }) => {
  const retries: string[] = []
  await page.route("**/api/7777/**", async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.includes("/modules/")) return route.fallback()
    if (url.pathname.endsWith("/setup"))
      return route.fulfill({
        json: {
          status: { state: "ready", origin: "https://nexus.example", error: null },
          account: { id: "human", role: "admin" },
        },
      })
    if (url.pathname.endsWith("/connection"))
      return route.fulfill({
        json: {
          scope: JSON.stringify(["https://nexus.example", "human", "workspace", "agent"]),
          user: "Human",
          agent: "OpenCode",
          workspace: "workspace",
          model: "provider/model",
          runner: "runner",
        },
      })
    if (url.pathname.endsWith("/choices"))
      return route.fulfill({
        json: { models: ["provider/model"], runners: [], approvals: [], modes: { available: false } },
      })
    if (url.pathname.endsWith("/stream"))
      return route.fulfill({ contentType: "text/event-stream", body: "event: ready\ndata: {}\n\n" })
    if (url.pathname.endsWith("/chats")) return route.fulfill({ json: { items: [], next: null } })
    if (url.pathname.endsWith("/manage")) {
      const command = route.request().postDataJSON() as {
        action: string
        name?: string
        input?: { delivery: string }
      }
      if (command.action === "workspace.list")
        return route.fulfill({ json: { items: [{ public_id: "workspace", name: "Workspace" }] } })
      if (command.action === "extension.list")
        return route.fulfill({
          json: [
            {
              id: "nexus.ingress-telegram",
              name: "Telegram",
              active: true,
              enabled: true,
              configuration: {},
              configuration_schema: { type: "object", properties: {} },
              configuration_version: 1,
              diagnostics: [],
              tools: [],
            },
          ],
        })
      if (command.action === "bot.list") return route.fulfill({ json: [{ public_id: "bot", name: "Fixture Bot" }] })
      if (command.name === "telegram.connections") return route.fulfill({ json: [] })
      if (command.name === "telegram.delivery.retry") {
        retries.push(command.input!.delivery)
        return route.fulfill({ json: { retry_requested: true } })
      }
      if (command.name === "telegram.deliveries")
        return route.fulfill({
          json: [
            { id: "archived", status: "uncertain", kind: "local", chat: "-100", retryable: false },
            {
              id: "active",
              status: retries.length ? "pending" : "refused",
              kind: "voice",
              chat: "-100",
              retryable: !retries.length,
            },
          ],
        })
    }
    return route.fulfill({ json: {} })
  })
  await page.goto("/component-tests/nexus-chat.html")
  await openSettingsSection(page, "Integrations")
  const integrations = page.getByRole("dialog", { name: "Integrations" })
  await expect(integrations.getByRole("heading", { name: "Bot routing and access" })).toBeVisible()
  await integrations
    .getByRole("combobox")
    .filter({ has: page.getByRole("option", { name: "Fixture Bot" }) })
    .selectOption("bot")
  await page.getByRole("button", { name: "Delivery status" }).click()
  await expect(page.getByText("local · -100 · uncertain")).toBeVisible()
  const retry = page.getByRole("button", { name: "Retry delivery" })
  await expect(retry).toHaveCount(1)
  await retry.click()
  await expect(page.getByText("voice · -100 · pending")).toBeVisible()
  await expect(retry).toHaveCount(0)
  expect(retries).toEqual(["active"])
})
