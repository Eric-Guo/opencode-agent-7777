import { expect, test } from "@playwright/test"
import { mockEvents } from "./session.fixture"

test("shell and edit expansion follow independent saved defaults and allow manual disclosure", async ({ page }) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  let title = "Tool calls"
  let roundReads = 0
  let releaseFirstRead!: () => void
  const firstRead = new Promise<void>((resolve) => {
    releaseFirstRead = resolve
  })
  const tasks = [
    { task_key: "shell", name: "tool_call", tool: "bash", status: "completed", output: "Suite passed" },
    { task_key: "edit", name: "tool_call", tool: "edit", status: "completed", output: "Updated notes.txt" },
  ]

  await mockEvents(page)
  await page.route("**/api/7777/**", async (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const json = (body: unknown) => route.fulfill({ json: body })
    if (pathname.endsWith("/connection"))
      return json({ scope: "fixture", user: "Human", agent: "OpenCode", workspace: "Shared", model: "m", runner: "r" })
    if (pathname.endsWith("/choices")) return json({ models: [], runners: [], approvals: ["ask"] })
    if (pathname.endsWith("/rounds")) {
      if (++roundReads === 1) await firstRead
      return json({ rounds: [{ task_key: "r1", status: "completed", calls: { items: tasks } }], has_older: false })
    }
    if (pathname.endsWith("/task")) return json(tasks.find((task) => task.task_key === searchParams.get("key")))
    if (!pathname.endsWith("/chats/chat")) return json([])
    return json({
      turns: [
        {
          id: "turn",
          input: "input",
          variant: "variant",
          run: "run",
          created: 1,
          position: 1,
          prompt: "Run the check and edit the notes",
          text: "Check and edit complete",
          status: "completed",
        },
      ],
      pending: [],
      busy: false,
      decisions: [],
      detail: { title, writable: true },
    })
  })

  await page.goto("/component-tests/nexus-chat.html#/workspaces/shared/conversations/chat")
  const activity = page.getByRole("button", { name: "Tools and activity", exact: true })
  const settings = page.getByRole("button", { name: "Settings", exact: true })
  const shellSetting = page.getByRole("switch", { name: "Expand shell tool parts" })
  const editSetting = page.getByRole("switch", { name: "Expand edit tool parts" })
  const shellOutput = page.getByText("Suite passed", { exact: true })
  const editOutput = page.getByText("Updated notes.txt", { exact: true })
  const editTask = page.getByRole("button", { name: "edit · completed", exact: true })

  await expect(activity).toHaveAttribute("aria-expanded", "false")
  expect(roundReads).toBe(0)
  const pending = page.waitForRequest("**/rounds?*")
  await activity.press("Enter")
  const request = await pending
  const cancelled = page.waitForEvent("requestfailed", (failed) => failed === request)
  await activity.press("Space")
  await expect(activity).toHaveAttribute("aria-expanded", "false")
  releaseFirstRead()
  await cancelled
  await expect(activity).toBeFocused()
  await activity.press("Enter")
  await expect(editTask).toBeVisible()
  expect(roundReads).toBe(2)
  await settings.click()
  await expect(shellSetting).not.toBeChecked()
  await expect(editSetting).not.toBeChecked()
  await expect(shellOutput).toBeHidden()
  await expect(editOutput).toBeHidden()
  await shellSetting.press("Space")
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await expect(shellOutput).toBeVisible()
  await expect(editOutput).toBeHidden()

  await settings.click()
  await editSetting.press("Space")
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await expect(editOutput).toBeVisible()
  await editTask.click()
  await expect(editOutput).toBeHidden()
  await expect(shellOutput).toBeVisible()

  title = "Refreshed tool calls"
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh")))
  await expect(page.getByRole("button", { name: "Options for " + title })).toBeVisible()
  await expect(editTask).toHaveAttribute("aria-expanded", "false")
  await expect(shellOutput).toBeVisible()

  await page.reload()
  await activity.click()
  await expect(editOutput).toBeVisible()
  await expect(shellOutput).toBeVisible()
  await settings.click()
  await expect(shellSetting).toBeChecked()
  await expect(editSetting).toBeChecked()
  await shellSetting.press("Space")
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await expect(shellOutput).toBeHidden()
  await expect(editOutput).toBeVisible()
  expect(errors).toEqual([])
})
