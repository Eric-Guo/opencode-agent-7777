import { expect, test, type Page } from "@playwright/test"
import { mockEvents } from "./session.fixture"

async function setupQueue(page: Page) {
  await mockEvents(page)
  const pending = ["First", "Second"].map((text, position) => ({
    id: String(position),
    created: position,
    position,
    text,
    editable: true,
    version: 3,
    delivery: "queue",
    state: "pending",
  }))
  const writes: { id: string; version: number; text: string }[] = []
  const unexpected: string[] = []
  await page.route("**/api/7777/**", async (route) => {
    const path = new URL(route.request().url()).pathname
    const json = (body: unknown) => route.fulfill({ json: body })
    if (path.endsWith("/connection"))
      return json({
        scope: JSON.stringify(["fixture", "human", "shared", "agent"]),
        user: "Human",
        agent: "OpenCode",
        workspace: "Shared",
        model: "m",
        runner: "r",
      })
    if (path.endsWith("/choices")) return json({ models: [], runners: [], approvals: ["ask"] })
    if (path.endsWith("/manage"))
      return json(route.request().postDataJSON().action === "extension.list" ? [] : { items: [] })
    if (path.endsWith("/edit-input")) {
      const body = route.request().postDataJSON()
      writes.push(body)
      const item = pending.find((item) => item.id === body.id)
      if (!item || body.version !== item.version)
        return route.fulfill({ status: 409, json: { error: "Queued message changed" } })
      item.text = body.text
      item.version++
      return json({})
    }
    if (route.request().method() === "POST") {
      unexpected.push(path)
      return json({})
    }
    return json({
      turns: [],
      pending,
      busy: true,
      decisions: [],
      problem: null,
      detail: { title: "Shared", owned: false, archived: false, writable: true },
    })
  })
  await page.goto("/component-tests/nexus-chat.html#/workspaces/shared/conversations/chat")
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  const edit = (text: string) => page.getByRole("button", { name: "Edit queued prompt " + text, exact: true })
  await expect(edit("First")).toBeVisible()
  return { pending, writes, unexpected, editor, edit }
}

test("edits a queued message in place and restores the draft and caret", async ({ page }) => {
  const { pending, writes, unexpected, editor, edit } = await setupQueue(page)
  await editor.fill("My draft")
  await editor.press("Home")
  await editor.press("ArrowRight")
  await page.getByText("Second", { exact: true }).click({ position: { x: 1, y: 5 } })
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("Second")
  await editor.press("Control+ArrowUp")
  await expect(edit("First")).toHaveAttribute("aria-pressed", "true")
  await editor.fill("Discard this")
  await editor.press("Escape")
  await expect(editor).toHaveText("My draft")
  await expect.poll(() => editor.evaluate(() => window.getSelection()?.anchorOffset)).toBe(1)
  await editor.press("Meta+ArrowUp")
  await editor.fill("/export")
  await editor.press("Control+Enter")
  await expect(page.getByText("Press Enter to save. Nexus keeps this message queued.")).toBeVisible()
  expect(writes).toEqual([])
  await editor.press("Enter")
  await expect(edit("/export")).toBeVisible()
  await expect(editor).toHaveText("My draft")
  expect(pending.map((item) => item.text)).toEqual(["/export", "Second"])
  expect(writes).toEqual([{ id: "0", version: 3, text: "/export" }])
  await edit("Second").click()
  await expect(editor).toBeFocused()
  await editor.fill("")
  await editor.press("Enter")
  await expect(editor).toHaveText("My draft")
  expect(writes).toHaveLength(1)
  expect(unexpected).toEqual([])
})

test("saving a queue edit preserves a prepared retry and its quote card", async ({ page }) => {
  const key = '7777.nexus.["fixture","human","shared","agent"].draft.chat'
  const original = {
    text: "Follow up",
    cards: [{ type: "quote", text: "Quoted answer" }],
    attempt: {
      text: "Follow up\n\n> Quoted answer",
      model: null,
      runner: "r",
      createKey: "original-create",
      inputKey: "original-send",
      ticket: "original-ticket",
    },
  }
  await page.addInitScript(({ key, original }) => localStorage.setItem(key, JSON.stringify(original)), {
    key,
    original,
  })
  const { editor, edit, unexpected } = await setupQueue(page)
  const quote = page.getByText("Quoted answer", { exact: true })
  await expect(quote).toBeVisible()
  await edit("Second").click()
  await expect(editor).toBeFocused()
  await expect(quote).toHaveCount(0)
  await editor.fill("Revised second message")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(edit("Revised second message")).toBeVisible()
  await expect(editor).toHaveText("Follow up")
  await expect(quote).toBeVisible()
  await expect(page.getByText("Retry to use the original send settings.", { exact: false })).toBeVisible()
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), key)).toMatchObject(original)
  expect(unexpected).toEqual([])
})

test("a stale edit keeps the proposed text and a conversation switch retires it", async ({ page }) => {
  const { pending, writes, unexpected, editor, edit } = await setupQueue(page)
  await editor.fill("My draft")
  await edit("First").click()
  await expect(editor).toBeFocused()
  await editor.fill("My edit")
  pending[0].version++
  pending[0].text = "Edited elsewhere"
  await editor.press("Enter")
  await expect(page.getByText("Queued message changed")).toBeVisible()
  await expect(editor).toHaveText("My edit")
  await expect(edit("Edited elsewhere")).toBeVisible()
  await page.getByRole("button", { name: "New session", exact: true }).click()
  await expect(editor).toHaveText("")
  await page.goBack()
  await expect(editor).toHaveText("My draft")
  expect(writes).toEqual([{ id: "0", version: 3, text: "My edit" }])
  expect(unexpected).toEqual([])
})
