import type { SessionMessageInfo } from "@opencode/client/promise"
import { expect, test, type Page } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

const findName = "Find in conversation"
const barSelector = '[data-component="timeline-search-bar"]'

function activeMatches(page: Page) {
  return page.evaluate(() => Array.from(CSS.highlights.get("oc-7777-find-active") ?? [], (range) => String(range)))
}

function prompt(index: number, text: string): Extract<SessionMessageInfo, { type: "user" }> {
  return { type: "user", id: `prompt-${index}`, text, time: { created: index * 2 } }
}

function reply(index: number, text: string): SessionMessageInfo {
  const created = index * 2 + 1
  return {
    type: "assistant",
    id: `reply-${index}`,
    agent: "7777",
    model: { id: "fixture", providerID: "fixture" },
    content: [{ type: "text", text }],
    time: { created, completed: created },
  }
}

test("find searches the visible nine dialogs and moves a single highlight without reading or writing history", async ({
  page,
}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "Win32" }))
  const history = Array.from({ length: 11 }, (_, index) => [
    index === 2
      ? { ...prompt(index, "Private model context"), metadata: { displayText: "Ledger entry", comments: [] } }
      : prompt(index, index === 1 ? "Outside the history window" : `Prompt ${index}`),
    reply(index, index === 10 ? "Read the **ledger** `entry` here." : "A paragraph of filler.\n\n".repeat(6)),
  ]).flat()
  const { errors, writes } = await setupSession(page, undefined, history)
  const header = page.locator('[data-slot="session-header"]')
  const opener = header.getByRole("button", { name: findName })
  const viewport = page.locator('[data-slot="session-message-scroller"] [data-scrollable]').first()
  const bar = page.locator(barSelector)
  const search = bar.getByRole("searchbox", { name: findName })
  const expectCount = (count: string) => expect(bar.getByText(count, { exact: true })).toBeVisible()
  const requests: string[] = []
  await expect(header.getByRole("button", { name: "Jump to message (9/9)" })).toBeVisible()
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith("/api/") && (request.method() !== "GET" || path.endsWith("/message"))) requests.push(path)
  })

  await opener.press("Control+f")
  await expect(search).toBeFocused()
  for (const hidden of ["private model context", "outside the history window", "**ledger**"]) {
    await search.fill(hidden)
    await expectCount("0/0")
    await expect.poll(() => activeMatches(page)).toEqual([])
  }
  await search.fill("LEDGER ENTRY")
  await expectCount("1/2")
  await expect.poll(() => activeMatches(page)).toEqual(["Ledger entry"])
  await expect(viewport.getByText("Ledger entry", { exact: true })).toBeInViewport()
  await search.press("Enter")
  await expectCount("2/2")
  await expect.poll(() => activeMatches(page)).toEqual(["ledger entry"])
  await expect(viewport.getByText("ledger", { exact: true })).toBeInViewport()
  for (const [key, count] of [
    ["ArrowDown", "1/2"],
    ["Shift+Enter", "2/2"],
    ["ArrowUp", "1/2"],
  ]) {
    await search.press(key)
    await expectCount(count)
  }
  await bar.getByRole("button", { name: "Previous match" }).click()
  await expectCount("2/2")
  await bar.getByRole("button", { name: "Next match" }).click()
  await expectCount("1/2")

  await search.press("Escape")
  await expect(bar).toBeHidden()
  await expect(opener).toBeFocused()
  await expect.poll(() => activeMatches(page)).toEqual([])
  await viewport.press("Control+f")
  await expect(search).toBeFocused()
  await bar.getByRole("button", { name: "Close search" }).click()
  await expect(bar).toBeHidden()
  await expect(viewport).toBeFocused()
  await opener.click()
  await search.fill("ledger entry")
  await expect.poll(() => activeMatches(page)).toHaveLength(1)
  expect(requests).toEqual([])

  await page.getByRole("button", { name: "Recent sessions", exact: true }).click()
  await page.getByRole("option", { name: /Second/ }).click()
  await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
  await expect(bar).toBeHidden()
  await expect.poll(() => activeMatches(page)).toEqual([])
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("the find shortcut respects the composer and searches only the open subagent transcript", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "MacIntel" }))
  const { sessions, errors } = await setupSession(page, undefined, [
    prompt(1, "Parent result"),
    {
      type: "synthetic",
      id: "result",
      description: "Inspection result",
      text: "Done",
      time: { created: 3 },
      metadata: { source: "subagent", agent: "explore", state: "completed", childID: "ses_child" },
    },
  ])
  await page.route("**/api/session/ses_child", (route) =>
    route.fulfill({ json: { data: { ...sessions[0], id: "ses_child", parentID: "ses_0", title: "Child" } } }),
  )
  await page.route(
    (url) => url.pathname === "/api/session/ses_child/message",
    (route) =>
      route.fulfill({
        json: { data: [reply(1, "[Child result](https://example.com/)"), prompt(1, "Inspect")], cursor: {} },
      }),
  )
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep my draft")
  await editor.press("Meta+f")
  await expect(page.locator(barSelector)).toBeHidden()
  await expect(editor).toBeFocused()

  const parent = page.getByRole("main").getByRole("searchbox", { name: findName })
  await page.getByRole("button", { name: findName }).click()
  await parent.fill("parent")
  await expect.poll(() => activeMatches(page)).toEqual(["Parent"])
  await page.getByRole("link", { name: /Inspection result/ }).click()
  const viewer = page.getByRole("dialog", { name: "Subagent transcript" })
  const opener = viewer.getByRole("button", { name: findName })
  const link = viewer.getByRole("link", { name: "Child result" })
  const bar = viewer.locator(barSelector)
  const search = bar.getByRole("searchbox", { name: findName })

  await link.press("Meta+f")
  await expect(search).toBeFocused()
  await search.fill("result")
  await expect(bar.getByText("1/1", { exact: true })).toBeVisible()
  await expect.poll(() => activeMatches(page)).toEqual(["Parent", "result"])
  await search.press("Escape")
  await expect(bar).toBeHidden()
  await expect(link).toBeFocused()
  await expect(viewer).toBeVisible()
  await opener.click()
  await expect(search).toBeFocused()
  await search.fill("child")
  await expect.poll(() => activeMatches(page)).toEqual(["Parent", "Child"])
  await viewer.getByRole("button", { name: "Close", exact: true }).click()
  await expect(viewer).toBeHidden()
  await expect(parent).toHaveValue("parent")
  await expect.poll(() => activeMatches(page)).toEqual(["Parent"])
  await parent.press("Escape")
  await expect.poll(() => activeMatches(page)).toEqual([])
  await expect(editor).toHaveText("Keep my draft")
  expect(errors).toEqual([])
})

test("a narrow Find bar reveals matches inside unwrapped code without scrolling the page", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const { errors } = await setupSession(page, undefined, [
    prompt(1, "Review the output"),
    reply(1, "```text\n" + "0123456789".repeat(50) + "needle\n```"),
  ])
  const code = page.locator('[data-component="markdown-code"] > pre')
  await expect(code).toHaveCSS("white-space", "pre")
  await page.getByRole("button", { name: findName }).click()
  const search = page.getByRole("searchbox", { name: findName })
  await search.fill("needle")
  await expect(search).toBeFocused()
  await expect(page.getByRole("button", { name: "Close search" })).toBeInViewport({ ratio: 1 })
  await expect.poll(() => code.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
  await expect.poll(() => activeMatches(page)).toEqual(["needle"])
  expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0])
  expect(errors).toEqual([])
})
