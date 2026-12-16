import { expect, test, type Page } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

async function timeline(page: Page) {
  const { errors } = await setupSession(page, undefined, [
    { id: "user", type: "user", text: "Review the change", time: { created: 1 } },
    {
      id: "assistant",
      type: "assistant",
      agent: "7777",
      model: { id: "fixture", providerID: "fixture" },
      time: { created: 2, completed: 3 },
      content: [
        { type: "reasoning", text: "Checking dependencies" },
        { type: "text", text: "Review complete" },
      ],
    },
  ])
  const settings = page.getByRole("button", { name: "Follow-up behavior" })
  const dialog = page.getByRole("dialog", { name: "Timeline detail" })
  const open = async () => {
    await settings.click()
    await page.getByRole("menuitem", { name: "Timeline detail" }).click()
    await expect(dialog).toBeVisible()
  }
  const choose = async (preset: string) => {
    const item = dialog.locator(`[data-preset="${preset}"]`)
    await item.locator('[data-slot="radio-v2-item-label"]').click()
    await expect(item.locator("input")).toBeChecked()
  }
  await expect(page.getByText("Review complete")).toBeVisible()
  return { errors, settings, dialog, open, choose }
}

test("timeline presets update the current session and restore the original controls", async ({ page }) => {
  const { errors, settings, dialog, open, choose } = await timeline(page)
  const thought = page.getByText("Checking dependencies")
  const thinking = page.getByRole("button", { name: "Show or hide reasoning summaries" })
  const shell = page.getByRole("menuitemcheckbox", { name: "Expand shell tool parts" })
  const restore = dialog.getByRole("button", { name: "Restore original settings" })
  await expect(thought).toBeHidden()
  await settings.click()
  await shell.click()
  await open()
  await expect(restore).toBeDisabled()
  await choose("everything")
  await expect(thought).toBeVisible()
  await choose("text-only")
  await expect(thought).toBeHidden()
  await expect(page.getByText("Review complete")).toBeVisible()
  await choose("detailed")
  await choose("quiet")
  await choose("compact")
  await page.keyboard.press("Escape")
  await expect(settings).toBeFocused()
  await expect(thinking).toHaveAttribute("aria-pressed", "true")
  await thinking.click()
  await settings.click()
  await expect(shell).not.toBeChecked()
  await page.keyboard.press("Escape")

  await page.reload()
  await expect(thinking).toHaveAttribute("aria-pressed", "false")
  await open()
  await expect(dialog).toContainText("Custom")
  await restore.click()
  await expect(restore).toBeDisabled()
  await page.reload()
  await expect(page.getByText("Review complete")).toBeVisible()
  await expect(thought).toBeHidden()
  await settings.click()
  await expect(shell).toBeChecked()
  expect(errors).toEqual([])
})

test("advanced timeline controls fit narrow screens and remember custom choices", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  const { errors, dialog, open, choose } = await timeline(page)
  await open()
  await choose("everything")
  await dialog.getByRole("button", { name: "Advanced" }).click()
  const controls = dialog.locator('[data-action="timeline-detail-visibility"]')
  const visibility = controls.and(dialog.locator('[data-category="shell"]'))
  const grouped = dialog.locator('[data-category="shell"][data-field="placement"] input')
  const collapsed = dialog.locator('[data-category="shell"][data-field="details"] input')
  await expect(controls).toHaveCount(7)
  await expect(dialog.locator('[data-field="placement"]')).toHaveCount(7)
  await expect(dialog.locator('[data-field="details"]')).toHaveCount(3)
  await grouped.press("Space")
  await collapsed.press("Space")
  await expect(dialog).toContainText("Custom")
  await visibility.click()
  await expect(visibility).toHaveAttribute("aria-pressed", "false")
  await visibility.click()
  await expect(grouped).toBeChecked()
  await expect(collapsed).toBeChecked()
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)

  await page.reload()
  await open()
  await expect(dialog).toContainText("Custom")
  await expect(grouped).toBeChecked()
  await expect(collapsed).toBeChecked()
  expect(errors).toEqual([])
})

test("a subagent transcript uses the parent timeline's selected preset", async ({ page }) => {
  const { sessions, errors } = await setupSession(page, undefined, [
    { id: "prompt", type: "user", text: "Inspect changes", time: { created: 1 } },
    {
      id: "result",
      type: "synthetic",
      description: "Inspection result",
      text: "Done",
      time: { created: 2 },
      metadata: { source: "subagent", agent: "explore", state: "completed", childID: "ses_child" },
    },
  ])
  const child = { ...sessions[0], id: "ses_child", parentID: "ses_0" }
  await page.route("**/api/session/ses_child", (route) => route.fulfill({ json: { data: child } }))
  const data = [
    {
      id: "response",
      type: "assistant",
      agent: "explore",
      model: { id: "fixture", providerID: "fixture" },
      time: { created: 2, completed: 3 },
      content: [
        { type: "reasoning", text: "Checking the change list" },
        { type: "text", text: "Inspection complete" },
      ],
    },
    { id: "request", type: "user", text: "Check files", time: { created: 1 } },
  ]
  await page.route(
    (url) => url.pathname === "/api/session/ses_child/message",
    (route) => route.fulfill({ json: { data, cursor: {} } }),
  )
  await page.getByRole("button", { name: "Follow-up behavior" }).click()
  await page.getByRole("menuitem", { name: "Timeline detail" }).click()
  const dialog = page.getByRole("dialog", { name: "Timeline detail" })
  await dialog.getByText("Everything", { exact: true }).click()
  await dialog.getByRole("button", { name: "Done" }).click()
  await page.getByRole("link", { name: /Inspection result/ }).click()
  const viewer = page.getByRole("dialog", { name: "Subagent transcript" })
  await expect(viewer.getByText("Checking the change list")).toBeVisible()
  await expect(viewer.getByText("Inspection complete")).toBeVisible()
  expect(errors).toEqual([])
})
