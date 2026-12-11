import type { SessionMessageInfo, SessionPromptInput } from "@opencode/client/promise"
import { expect, test } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

const recentID = "ses_" + "a".repeat(26)
const olderID = "ses_" + "b".repeat(26)

test("a multiword session mention retains its ID across editing, reload, sending and history recall", async ({
  page,
}) => {
  const history: SessionMessageInfo[] = []
  const { sessions, errors } = await setupSession(page, undefined, history)
  const recent = { ...sessions[1], id: recentID, title: "Launch notes" }
  const older = { ...sessions[1], id: olderID, title: "Launch plan" }
  sessions.push(recent)
  const searches: string[] = []
  const sent: SessionPromptInput[] = []
  await page.route(/\/api\/session\?.*search=/, (route) => {
    const params = new URL(route.request().url()).searchParams
    expect(params.get("directory")).toBe(sessions[0].location.directory)
    expect(params.get("archived")).toBe("false")
    searches.push(params.get("search")!)
    return route.fulfill({ json: { data: [recent, older], cursor: {} } })
  })
  await page.route("**/api/session/" + olderID, (route) => route.fulfill({ json: { data: older } }))
  await page.route("**/api/session/ses_0/agent", (route) => route.fulfill({ status: 204 }))
  await page.route("**/api/session/ses_0/prompt", (route) => {
    const input = route.request().postDataJSON()
    sent.push(input)
    const { id, text, delivery } = input
    history.push({ id, type: "user", text, time: { created: 1 } })
    return route.fulfill({
      json: { data: { id, sessionID: "ses_0", delivery, type: "user", payload: { text }, time: { created: 1 } } },
    })
  })
  await page.reload()
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  const suggestions = page.getByRole("listbox")
  const pill = editor.locator('[data-mention="session"]')
  await editor.fill("Compare @")
  await expect(suggestions.getByRole("option", { name: /Launch notes/ })).toBeVisible()
  expect(searches).toEqual([])
  await editor.pressSequentially("Lau")
  await expect(suggestions.getByRole("option", { name: /Launch plan/ })).toBeVisible()
  await expect(suggestions.getByRole("option", { name: /Launch notes/ })).toHaveCount(1)
  await editor.pressSequentially(" pl")
  const active = suggestions.getByRole("option", { selected: true })
  await expect(active).toContainText("Launch plan")
  await expect(suggestions.getByRole("option", { name: /Launch notes/ })).toHaveCount(0)
  expect(searches).toEqual(["Lau"])
  await editor.press("Enter")
  await expect(pill).toHaveText("@Launch plan")
  await expect(pill).toHaveAttribute("title", olderID)
  await expect(suggestions).toHaveCount(0)
  await editor.pressSequentially("today")
  await expect(editor).toHaveText("Compare @Launch plan today")
  await page.reload()
  await expect(pill).toHaveText("@Launch plan")
  await expect(pill).toHaveAttribute("title", olderID)
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(page.getByRole("button", { name: "@Launch plan", exact: true })).toBeVisible()
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({ text: "Compare @session:" + olderID + " today", files: [] })
  await expect(editor).toHaveText("")
  await editor.press("ArrowUp")
  await expect(editor).toHaveText("Compare @Launch plan today")
  await expect(pill).toHaveAttribute("title", olderID)
  expect(errors).toEqual([])
})

test("file matches survive a pending session read and a fresh exact lookup replaces stale results", async ({
  page,
}) => {
  const { sessions, errors, writes } = await setupSession(page)
  const release = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<void>()
  await page.route(/\/api\/session\?.*search=spec/, async (route) => {
    pending.resolve()
    await release.promise
    await route.fulfill({ json: { data: [{ ...sessions[1], id: recentID, title: "Spec stale" }], cursor: {} } })
  })
  await page.route("**/api/fs/find?**", (route) => {
    const query = new URL(route.request().url()).searchParams.get("query")
    const data = query === "spec" ? [{ path: "spec.md", type: "file" }] : []
    return route.fulfill({ json: { location: sessions[0].location, data } })
  })
  await page.route("**/api/session/" + olderID, (route) =>
    route.fulfill({ json: { data: { ...sessions[1], id: olderID, title: "Resolved by ID" } } }),
  )
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("@spec")
  await pending.promise
  await expect(page.getByRole("option", { name: "spec.md" })).toBeVisible()
  await editor.fill("@session:" + olderID)
  await expect(page.getByRole("option", { name: "spec.md" })).toHaveCount(0)
  const match = page.getByRole("option", { name: /Resolved by ID/ })
  await expect(match).toBeVisible()
  release.resolve()
  await match.click()
  await expect(editor.locator('[data-mention="session"]')).toHaveText("@Resolved by ID")
  await expect(editor).toBeFocused()
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("a new draft can inspect a selected session without creating or switching sessions", async ({ page }) => {
  const { sessions, errors, writes } = await setupSession(page)
  sessions.push({ ...sessions[1], id: recentID, title: "Design review" })
  await page.route("**/api/session/" + recentID + "/message?**", (route) =>
    route.fulfill({
      json: { data: [{ type: "user", id: "earlier", text: "Original design", time: { created: 1 } }], cursor: {} },
    }),
  )
  await page.getByRole("button", { name: "New session", exact: true }).click()
  await expect(page.locator("header")).toContainText("0/9")
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Review @")
  await page.getByRole("option", { name: /Design review/ }).click()
  const pill = editor.locator('[data-mention="session"]')
  await expect(editor).toBeFocused()
  await pill.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Open Session", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Session transcript" })
  await expect(dialog.getByText("Original design")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("Review @Design review")
  await expect(pill).toHaveAttribute("title", recentID)
  await expect(page.locator("header")).toContainText("0/9")
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})
