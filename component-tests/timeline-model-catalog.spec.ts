import type { ModelInfo, SessionMessageInfo } from "@opencode/client/promise"
import { expect, test } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

test("the model picker and timeline use the active session's catalog", async ({ page }) => {
  const standard = { providerID: "fixture", id: "catalog-model" }
  const fast = { ...standard, id: "catalog-model-fast" }
  const disabled = { providerID: "disabled", id: "retired-model" }
  const history: SessionMessageInfo[] = [
    { id: "m1", type: "user", text: "Compare models", time: { created: 1 } },
    {
      id: "m2",
      type: "assistant",
      agent: "7777",
      model: { ...standard, variant: "high" },
      content: [{ type: "text", text: "Finished" }],
      time: { created: 2, completed: 3 },
    },
    { id: "m3", type: "idle", outcome: "succeeded", time: { created: 4 } },
    { id: "m4", type: "model-switched", model: standard, time: { created: 5 } },
    { id: "m5", type: "model-switched", previous: standard, model: fast, time: { created: 6 } },
    { id: "m6", type: "model-switched", previous: fast, model: standard, time: { created: 7 } },
    { id: "m7", type: "model-switched", model: { ...standard, id: "unlisted-model" }, time: { created: 8 } },
    { id: "m8", type: "model-switched", model: disabled, time: { created: 9 } },
  ]
  const [{ errors }] = await Promise.all([
    setupSession(page, undefined, history),
    page.waitForResponse(/\/api\/model\?/),
    page.waitForResponse(/\/api\/provider\?/),
  ])
  const timeline = page.locator('[data-slot="session-message-timeline"]')
  const footer = timeline.locator('[data-slot="text-part-meta"]')
  await expect(footer).toContainText(standard.id)

  const model: ModelInfo = {
    ...standard,
    modelID: "underlying-api-id",
    name: "Catalog Model (latest)",
    capabilities: { input: ["text"], output: ["text"], tools: true },
    variants: [],
    time: { released: 0 },
    cost: [],
    limit: { context: 1000, output: 100 },
    status: "active",
    enabled: true,
  }
  const location = { directory: "c:/work/agent/" }
  const reads: string[] = []
  const release = Promise.withResolvers<void>()
  const catalogRoute = /\/api\/(model|provider)\?/
  await page.route(catalogRoute, async (route) => {
    const path = new URL(route.request().url()).pathname
    reads.push(path)
    if (path === "/api/provider") {
      const provider = { id: "fixture", name: "Fixture", package: "fixture", activation: "auto" }
      return route.fulfill({
        json: {
          location,
          data: [provider, { ...provider, id: disabled.providerID, name: "Disabled", activation: "disabled" }],
        },
      })
    }
    await release.promise
    return route.fulfill({
      json: {
        location,
        data: [model, { ...model, ...fast, name: "Catalog Fast" }, { ...model, ...disabled, name: "Retired Model" }],
      },
    })
  })
  await page.route("**/api/session/ses_1/message?*", (route) =>
    route.fulfill({ json: { data: history.toReversed(), cursor: {} } }),
  )
  await page.getByRole("button", { name: "Recent sessions" }).click()
  await page.getByRole("option", { name: /Second/ }).click()
  await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
  await expect(footer).toContainText(standard.id)
  await expect(timeline.getByText("Switched to catalog-model-fast", { exact: true })).toBeVisible()
  release.resolve()
  await expect(footer).toContainText("Catalog Model (latest)")
  await expect(footer).toContainText("High")
  await expect(
    timeline.locator('[data-slot="session-timeline-notice-label"]').filter({ hasText: /^Switched / }),
  ).toHaveText([
    "Switched to Catalog Model (latest)",
    "Switched to Catalog Fast",
    "Switched to Catalog Model (latest)",
    "Switched to unlisted-model",
    "Switched to Retired Model",
  ])
  await page.getByRole("button", { name: "Model", exact: true }).click()
  const search = page.getByRole("combobox", { name: "Search models" })
  await expect(page.getByRole("option", { name: /^Catalog Model\s+latest$/i })).toBeVisible()
  await expect(page.getByRole("option", { name: "Retired Model" })).toHaveCount(0)
  await search.press("Escape")
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeFocused()
  expect(reads.sort()).toEqual(["/api/model", "/api/provider"])
  await page.unroute(catalogRoute)
  await page.getByRole("button", { name: "Recent sessions" }).click()
  await page.getByRole("option", { name: /First/ }).click()
  await expect(page.getByRole("button", { name: "Options for First" })).toBeVisible()
  await expect(footer).toContainText(standard.id)
  await expect(timeline.getByText("Switched to catalog-model-fast", { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})
