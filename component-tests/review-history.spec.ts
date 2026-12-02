import type { SessionMessageUser } from "@opencode/client/promise"
import { expect, test } from "@playwright/test"
import config from "../src/new-session/agent-default-config.json" with { type: "json" }
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

test("a revert that removes a range endpoint returns review to the latest turn", async ({ page }) => {
  const { emitEvents, errors } = await setupSession(
    page,
    [{ type: "session.revert.staged", data: { sessionID: "ses_0", revert: { messageID: "msg_1" } } }],
    [{ type: "user", id: "msg_1", text: "First prompt", time: { created: 1 } }],
  )
  await page.getByRole("button", { name: "Review turn changes" }).click()
  const dialog = page.getByRole("dialog")
  const mode = dialog.getByRole("button", { name: /Changes to review/ })
  await mode.click()
  await page.getByRole("option", { name: "Session history", exact: true }).click()
  await expect(dialog.getByText("No file changes recorded for these turns.")).toBeVisible()
  emitEvents()
  await expect(mode).toContainText("Latest turn")
  await expect(dialog.getByText("No file changes recorded for this turn.")).toBeVisible()
  await mode.click()
  await expect(page.getByRole("option", { name: "Latest turn", exact: true })).toBeVisible()
  await expect(page.getByRole("option", { name: "Session history", exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})

test("reviews a range of visible prompts and adds a comment from that comparison", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const prompts = Array.from(
    { length: 11 },
    (_, i): SessionMessageUser => ({
      id: "msg_" + String(i).padStart(2, "0"),
      type: "user",
      text: i === 2 ? "Private model context" : "Prompt " + i,
      metadata: i === 2 ? { displayText: "Public preview" } : undefined,
      time: { created: i + 1 },
    }),
  )
  const { errors } = await setupSession(page, undefined, prompts)
  const requests: URLSearchParams[] = []
  await page.route("**/api/session/ses_0/diff?**", (route) => {
    const params = new URL(route.request().url()).searchParams
    requests.push(params)
    const file = params.has("from") ? params.get("from") + "-" + params.get("to") + ".ts" : "latest.ts"
    return route.fulfill({
      json: { data: [{ file, patch: "@@ -0,0 +42,1 @@\n+added line\n", status: "added", additions: 1, deletions: 0 }] },
    })
  })
  await expect(page.locator("header")).toContainText("9/9")
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Review this")
  await page.getByRole("button", { name: "Review turn changes" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("button", { name: /latest\.ts/ }).first()).toBeVisible()
  await dialog.getByRole("button", { name: /Changes to review/ }).click()
  await page.getByRole("option", { name: "Session history", exact: true }).click()
  const from = dialog.getByRole("button", { name: /From prompt/ })
  const to = dialog.getByRole("button", { name: /Through prompt/ })
  await expect(from).toContainText("Public preview")
  await expect(to).toContainText("Prompt 10")
  await from.click()
  await expect(page.getByRole("option")).toHaveCount(9)
  await expect(page.getByRole("option", { name: /Private model context/ })).toHaveCount(0)
  await page.getByRole("option", { name: /Prompt 6$/ }).click()
  await to.click()
  await expect(page.getByRole("option")).toHaveCount(5)
  await page.getByRole("option", { name: /Prompt 7$/ }).click()
  await expect(dialog.getByRole("button", { name: /msg_06-msg_07\.ts/ }).first()).toBeVisible()
  await from.click()
  await page.getByRole("option", { name: /Prompt 9$/ }).click()
  await expect(to).toContainText("Prompt 9")
  const file = dialog.getByRole("button", { name: /msg_09-msg_09\.ts/ }).first()
  await expect(file).toBeVisible()
  if ((await file.getAttribute("aria-expanded")) !== "true") await file.click()
  await dialog.locator('[data-column-number="42"]').click()
  const comment = dialog.getByPlaceholder("Add comment", { exact: true })
  await comment.fill("Check the historical line")
  await comment.press("Enter")
  await expect(dialog).toBeHidden()
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("Review this")
  await expect(page.locator('[data-slot="composer-attachments"] [data-slot="attachment-card-title"]')).toHaveText(
    "Check the historical line",
  )
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), config.storageKeys.promptDraft)
  expect(saved.cards).toMatchObject([{ origin: "review", path: "msg_09-msg_09.ts", preview: "added line" }])
  expect(requests.map((p) => [p.get("from"), p.get("to"), p.get("context")])).toEqual([
    [null, null, "3"],
    ["msg_02", "msg_10", "3"],
    ["msg_06", "msg_10", "3"],
    ["msg_06", "msg_07", "3"],
    ["msg_09", "msg_09", "3"],
  ])
  expect(errors).toEqual([])
})
