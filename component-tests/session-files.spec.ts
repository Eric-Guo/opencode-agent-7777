import { fileURLToPath } from "node:url"
import { expect, test } from "@playwright/test"

test("browses and previews workspace files without persisting a new session", async ({ page }) => {
  const requests: string[] = []
  let folderReads = 0
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(`${request.method()} ${request.url()}`)
  })
  await page.route("**/api/fs/list?*", async (route) => {
    const params = new URL(route.request().url()).searchParams
    expect(params.get("location[directory]")).toBe("/workspace/agent-plm-meeting")
    const folder = params.get("path") === "notes"
    if (folder) folderReads++
    await route.fulfill({
      json: {
        location: { directory: "/workspace/agent-plm-meeting" },
        data: folder
          ? [{ path: folderReads === 1 ? "notes/agenda.md" : "notes/minutes.md", type: "file" }]
          : [{ path: "notes", type: "directory" }],
      },
    })
  })
  await page.route("**/api/fs/read/**", (route) => route.fulfill({ body: "Meeting notes from the workspace" }))
  await page.goto("/component-tests/session-files.html")

  const panel = page.locator('[data-slot="session-file-tree"]')
  await expect(panel.getByText("agent-plm-meeting", { exact: true })).toBeVisible()
  const folder = panel.getByRole("button", { name: "notes", exact: true })
  await expect(folder).toHaveAttribute("aria-expanded", "false")
  expect(folderReads).toBe(0)
  await folder.click()
  await expect(panel.getByText("agenda.md", { exact: true })).toBeVisible()
  await panel.getByRole("button", { name: "Refresh files" }).click()
  await panel.getByText("minutes.md", { exact: true }).click()
  expect(folderReads).toBe(2)
  await expect(page.getByRole("tab", { name: "notes/minutes.md" })).toHaveAttribute("aria-selected", "true")
  await expect(page.getByText("Meeting notes from the workspace", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await expect(page.getByRole("tab", { name: "Conversation" })).toHaveAttribute("aria-selected", "true")
  await folder.click()
  await expect(panel.getByText("minutes.md", { exact: true })).toHaveCount(0)

  await page.getByRole("button", { name: "New draft", exact: true }).click()
  await expect(folder).toBeVisible()
  await expect(page.getByLabel("Session ID")).toHaveText("No session")
  expect(requests.some((request) => request.startsWith("GET ") && request.includes("/api/fs/list?"))).toBe(true)
  expect(requests.filter((request) => request.startsWith("POST "))).toEqual([])
})

test("opens Office files with their workers and copies a spreadsheet selection", async ({ page, context }) => {
  const files = ["agenda.docx", "briefing.pptx", "actions.xlsx"]

  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.route("**/api/fs/list?*", (route) =>
    route.fulfill({
      json: {
        location: { directory: "/workspace/agent-plm-meeting" },
        data: files.map((path) => ({ path, type: "file" })),
      },
    }),
  )

  for (const file of files) {
    await page.route(`**/api/fs/read/**${file}*`, (route) =>
      route.fulfill({
        path: fileURLToPath(new URL(`./fixtures/${file}`, import.meta.url)),
        contentType: "application/octet-stream",
      }),
    )
  }

  await page.goto("/component-tests/session-files.html")
  const tree = page.locator('[data-slot="session-file-tree"]')

  await tree.getByText("agenda.docx", { exact: true }).click()
  await expect(page.getByText("2 pages", { exact: true })).toBeVisible()
  await expect(page.getByLabel("Page 1", { exact: true })).toContainText("会议资料")
  const next = page.getByLabel("Page 2", { exact: true })
  await next.scrollIntoViewIfNeeded()
  await expect(next).toContainText("Action items")

  await tree.getByText("briefing.pptx", { exact: true }).click()
  await expect(page.getByLabel("Slide 1", { exact: true })).toBeVisible()
  await expect(page.getByRole("note", { name: "Speaker notes" })).toContainText("Review the open decisions.")

  await tree.getByText("actions.xlsx", { exact: true }).click()
  await page.getByRole("tab", { name: "Actions", exact: true }).click()
  const grid = page.getByRole("grid", { name: "Actions", exact: true })
  await grid.focus()
  await grid.press("Shift+ArrowRight")
  await grid.press("ControlOrMeta+c")
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Owner\tDeadline")
})
