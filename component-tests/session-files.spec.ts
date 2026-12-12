import { fileURLToPath } from "node:url"
import { expect, test } from "@playwright/test"
import config from "../src/new-session/agent-default-config.json" with { type: "json" }
import { setupSession } from "./session.fixture"

test("centers one file-type icon in each tree and search result row", async ({ page }) => {
  const location = { directory: "/workspace/agent-plm-meeting" }
  await page.route("**/api/fs/list?*", (route) =>
    route.fulfill({ json: { location, data: [{ path: "agenda.md", type: "file" }] } }),
  )
  await page.route("**/api/fs/find?*", (route) =>
    route.fulfill({ json: { location, data: [{ path: "minutes.md", type: "file" }] } }),
  )
  await page.goto("/component-tests/session-files.html")

  const panel = page.locator('[data-slot="session-file-tree"]')
  const checkIcon = async (name: string) => {
    const row = panel.getByRole("button", { name, exact: true })
    const icon = row.locator("svg")

    await expect(row).toBeVisible()
    expect(await icon.count()).toBe(1)
    await expect(icon.locator("use")).toHaveAttribute("href", "#file-tree-builtin-markdown")
    const { top, bottom } = await icon.evaluate((svg) => {
      const rowBounds = svg.closest("button")!.getBoundingClientRect()
      const iconBounds = svg.getBoundingClientRect()

      return { top: iconBounds.top - rowBounds.top, bottom: rowBounds.bottom - iconBounds.bottom }
    })

    expect(top).toBeGreaterThan(0)
    expect(top).toBeCloseTo(bottom)
  }

  await checkIcon("agenda.md")
  await panel.getByRole("textbox", { name: "Find files" }).fill("minutes")
  await checkIcon("minutes.md")
})

test("retries a file filter, refreshes its results, and restores the tree on Escape", async ({ page }) => {
  const location = { directory: "/workspace/agent-plm-meeting" }
  await page.route("**/api/fs/list?*", (route) =>
    route.fulfill({ json: { location, data: [{ path: "agenda.md", type: "file" }] } }),
  )
  let attempts = 0
  await page.route("**/api/fs/find?*", (route) => {
    const params = new URL(route.request().url()).searchParams
    expect(Object.fromEntries(params)).toEqual({
      "location[directory]": location.directory,
      query: "notes",
      type: "file",
      limit: "200",
    })
    if (++attempts === 1) return route.fulfill({ status: 503, json: { message: "Index offline" } })
    return route.fulfill({ json: { location, data: [{ path: `notes-${attempts}.md`, type: "file" }] } })
  })
  await page.goto("/component-tests/session-files.html")
  const panel = page.locator('[data-slot="session-file-tree"]')
  const filter = panel.getByRole("textbox", { name: "Find files" })
  await expect(panel.getByText("agenda.md", { exact: true })).toBeVisible()
  await filter.fill(" notes ")
  await expect(panel.getByRole("alert")).toBeVisible()
  await panel.getByRole("button", { name: "Retry" }).click()
  await expect(panel.getByText("notes-2.md", { exact: true })).toBeVisible()
  await panel.getByRole("button", { name: "Refresh files" }).click()
  await expect(panel.getByText("notes-3.md", { exact: true })).toBeVisible()
  await filter.press("Escape")
  await expect(filter).toHaveValue("")
  await expect(panel.getByText("agenda.md", { exact: true })).toBeVisible()
  await expect(panel.getByText("notes-3.md", { exact: true })).toHaveCount(0)
})

test.describe("workspace references in the meeting composer", () => {
  test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

  for (const entry of ["Add to prompt", "tree drop", "@ suggestion"] as const) {
    test(`${entry} preserves the URI and mention offsets through reload and send`, async ({ page }) => {
      const { sessions, errors } = await setupSession(page)
      const location = sessions[0].location
      const path = "notes 会议 #?%.md"
      const uri = "file:///C:/Work/Agent/notes%20%E4%BC%9A%E8%AE%AE%20%23%3F%25.md"
      const text = `@${path}`
      const data = [{ type: "file", path }]
      await page.route("**/api/fs/list?*", (route) => route.fulfill({ json: { location, data } }))
      await page.route("**/api/fs/find?*", (route) => route.fulfill({ json: { location, data } }))
      await page.route("**/api/fs/read/**", (route) => route.fulfill({ body: "Meeting notes" }))
      const panel = page.locator('[data-slot="session-file-tree"]')
      const editor = page.getByRole("textbox", { name: "Message", exact: true })
      await panel.getByRole("button", { name: "Refresh files" }).click()
      const row = panel.getByRole("button", { name: path, exact: true })
      await expect(row).toBeVisible()
      if (entry === "Add to prompt") {
        await row.click()
        await page.getByRole("button", { name: entry }).click()
        await page.getByRole("button", { name: "Back to conversation" }).click()
      } else if (entry === "tree drop") {
        const transfer = await page.evaluateHandle(() => new DataTransfer())
        await row.dispatchEvent("dragstart", { dataTransfer: transfer })
        expect(
          await transfer.evaluate((data) => Array.from(data.types).map((type) => [type, data.getData(type)])),
        ).toEqual([
          ["application/x-opencode-file", path],
          ["text/plain", `file:${path}`],
          ["text/uri-list", uri],
        ])
        await editor.dispatchEvent("drop", { dataTransfer: transfer })
        await transfer.dispose()
      } else {
        await editor.fill("@notes")
        await page.getByRole("listbox", { name: "Context" }).getByRole("option", { name: path, exact: true }).click()
      }
      await expect
        .poll(() =>
          page.evaluate(
            (key) => JSON.parse(localStorage.getItem(key) ?? "{}").references,
            config.storageKeys.promptDraft,
          ),
        )
        .toMatchObject([{ type: "file", path, url: uri, content: text, start: 0, end: text.length }])
      await page.reload()
      await expect(editor.locator('[data-mention="file"]')).toHaveText(text)
      await page.route("**/api/session/ses_0/agent", (route) => route.fulfill({ status: 204 }))
      await page.route("**/api/session/ses_0/prompt", (route) => {
        const input = route.request().postDataJSON()
        return route.fulfill({
          json: {
            data: {
              id: input.id,
              sessionID: "ses_0",
              type: "user",
              delivery: "steer",
              payload: { text: input.text, files: input.files },
              time: { created: 5 },
            },
          },
        })
      })
      const sent = page.waitForRequest("**/api/session/ses_0/prompt")
      await page.getByRole("button", { name: "Send", exact: true }).click()
      expect((await sent).postDataJSON()).toMatchObject({
        text,
        files: [{ uri, name: path, mention: { text, start: 0, end: text.length } }],
      })
      expect(errors).toEqual([])
    })
  }
})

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
