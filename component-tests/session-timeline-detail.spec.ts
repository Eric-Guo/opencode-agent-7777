import { expect, test, type Page } from "@playwright/test"
import { mockEvents } from "./session.fixture"

const peer = "018f1234-5678-7000-8000-000000000001"

async function timeline(page: Page) {
  await mockEvents(page)
  const errors: string[] = []
  const tasks: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.route("**/api/7777/**", (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const json = (value: unknown) => route.fulfill({ json: value })
    if (pathname.endsWith("/connection")) return json({ scope: "fixture", agent: "OpenCode", workspace: "Shared" })
    if (pathname.endsWith("/choices")) return json({ models: [], runners: [], approvals: ["ask"] })
    if (pathname.endsWith("/manage")) return json([])
    if (pathname.endsWith("/" + peer + "/options")) return json({ title: "Earlier work", archived: false })
    if (pathname.endsWith("/rounds")) {
      const items = [
        { task_key: "command", tool: "bash", name: "run", status: "completed" },
        { task_key: "change", name: "edit", status: "completed" },
        { task_key: "search", name: "grep", status: "completed" },
        { task_key: "failure", name: "read", status: "completed", is_error: true },
      ]
      return json({ rounds: [{ task_key: "r1", status: "completed", calls: { items } }] })
    }
    if (pathname.endsWith("/task")) {
      const key = searchParams.get("key")!
      tasks.push(key)
      return json({ name: key, output: "Output of " + key, captures: [] })
    }
    const child = pathname.endsWith("/worker")
    const reference = pathname.endsWith("/" + peer)
    const nested = child || reference
    const answer = {
      id: nested ? "child" : "answer",
      variant: "v1",
      position: 1,
      prompt: nested ? "Check files" : "Review @session:" + peer,
      text: nested ? "Review result" : "Review complete",
      status: "running",
      created: 1,
      run: nested ? null : "run",
      children: nested ? [] : ["worker"],
    }
    const summary = { kind: "summary", prompt: null, variant: "v2", created: 2, text: "Summary text" }
    return json({
      turns: [
        answer,
        { ...summary, id: "summary", position: 2, status: "completed" },
        { ...summary, id: "problem", position: 3, status: "failed", text: "Compaction error" },
      ],
      pending: [],
      decisions: [],
      busy: true,
      detail: { title: "Review", writable: !nested },
    })
  })
  await page.goto("/component-tests/nexus-chat.html#/workspaces/shared/conversations/chat")
  const settings = page.getByRole("button", { name: "Settings", exact: true })
  const detail = page.getByRole("button", { name: "Timeline detail" })
  const dialog = page.getByRole("dialog", { name: "Timeline detail" })
  const open = async () => {
    await settings.click()
    await detail.click()
    await expect(dialog).toBeVisible()
  }
  const close = async () => {
    await page.keyboard.press("Escape")
    await expect(detail).toBeFocused()
    await page.getByRole("button", { name: "Back to conversation" }).click()
  }
  const choose = async (preset: string) => {
    const item = dialog.locator(`[data-preset="${preset}"]`)
    await item.locator('[data-slot="radio-v2-item-label"]').click()
    await expect(item.locator("input")).toBeChecked()
  }
  await expect(page.getByText("Review complete")).toBeVisible()
  return { errors, tasks, dialog, open, close, choose }
}

async function reasoning(page: Page, turn: string) {
  await page.evaluate((turn) => {
    const frame = { type: "reasoning_delta", turn_public_id: turn, variant_public_id: "v1", text: "Reviewing " + turn }
    window.dispatchEvent(new CustomEvent("fixture-frame", { detail: JSON.stringify(frame) }))
  }, turn)
}

test("presets update live reasoning and notices and restore Nexus preferences", async ({ page }) => {
  const { errors, dialog, open, close, choose } = await timeline(page)
  const thought = page.getByText("Reviewing answer")
  const thinking = page.getByRole("button", { name: "Show or hide reasoning summaries" })
  const restore = dialog.getByRole("button", { name: "Restore original settings" })
  await reasoning(page, "answer")
  await expect(thought).toBeVisible()
  await thinking.click()
  await expect(thought).toBeHidden()
  await open()
  await expect(restore).toBeDisabled()
  await choose("everything")
  await close()
  await expect(thought).toBeVisible()
  await expect(page.getByText("Summary text")).toBeVisible()
  await open()
  await choose("text-only")
  await close()
  await expect(thought).toBeHidden()
  await expect(page.getByText("Review complete")).toBeVisible()
  await expect(page.getByText("Context summary", { exact: true })).toHaveCount(0)
  await expect(page.getByText("Could not compact session")).toBeVisible()
  await expect(page.getByText("Compaction error")).toBeVisible()
  await expect(page.getByRole("button", { name: "View transcript for worker" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Tools and activity" })).toHaveCount(0)
  await thinking.click()
  await expect(thought).toBeVisible()
  await page.reload()
  await expect(thinking).toHaveAttribute("aria-pressed", "true")
  await open()
  await expect(dialog).toContainText("Custom")
  await restore.click()
  await expect(restore).toBeDisabled()
  await close()
  await page.reload()
  await expect(thinking).toHaveAttribute("aria-pressed", "false")
  await expect(page.getByText("Context summary", { exact: true })).toBeVisible()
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

for (const [preset, trigger, title] of [
  ["quiet", "View transcript for worker", "Subagent transcript"],
  ["text-only", "@Earlier work", "Session transcript"],
]) {
  test(`${title} inherits ${preset} and keeps failed compactions visible`, async ({ page }) => {
    const { errors, dialog, open, choose } = await timeline(page)
    await open()
    await choose(preset)
    await dialog.getByRole("button", { name: "Done" }).click()
    await page.getByRole("button", { name: "Back to conversation" }).click()
    await page.getByRole("button", { name: trigger, exact: true }).click()
    const viewer = page.getByRole("dialog", { name: title })
    await expect(viewer.getByText("Review result")).toBeVisible()
    await reasoning(page, "child")
    await expect(viewer.getByText("Compaction error")).toBeVisible()
    await expect(viewer.getByText("Context summary", { exact: true })).toHaveCount(0)
    await expect(viewer.getByText("Reviewing child")).toHaveCount(0)
    expect(errors).toEqual([])
  })
}

test("Nexus activity groups calls in order and skips hidden task reads while keeping errors", async ({ page }) => {
  const { errors, tasks, open, close, choose } = await timeline(page)
  await open()
  await choose("quiet")
  await close()
  await page.getByRole("button", { name: "Tools and activity", exact: true }).click()
  const group = page.getByRole("button", { name: "Activity", exact: true })
  await expect(group).toBeVisible()
  await expect(page.getByRole("button", { name: "read failed" })).toBeVisible()
  await group.click()
  await expect(page.getByRole("button", { name: "edit · completed" })).toBeVisible()
  await expect(page.getByRole("button", { name: "bash · completed" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "grep · completed" })).toHaveCount(0)
  expect(tasks).toEqual([])
  await open()
  await choose("compact")
  await close()
  await expect(group).toHaveAttribute("aria-expanded", "false")
  await group.click()
  await expect(page.locator(".chat-round button")).toHaveText([
    "Round r1 · completed",
    "Activity",
    "bash · completed",
    "edit · completed",
    "grep · completed",
    "read failed",
  ])
  await open()
  await choose("detailed")
  await close()
  await expect(page.getByText("Output of command")).toBeVisible()
  await expect(page.getByText("Output of change")).toBeVisible()
  await page.getByRole("button", { name: "edit · completed" }).click()
  await page.getByRole("button", { name: "Show or hide reasoning summaries" }).click()
  await expect(page.getByRole("button", { name: "edit · completed" })).toHaveAttribute("aria-expanded", "false")
  expect(tasks.sort()).toEqual(["change", "command"])
  expect(errors).toEqual([])
})
