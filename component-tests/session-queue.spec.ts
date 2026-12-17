import { expect, test, type Page } from "@playwright/test"
import type { Snapshot } from "../src/nexus/chat"
import { mockEvents } from "./session.fixture"

async function setupQueue(page: Page, todos?: Snapshot["todos"]) {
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
  const reorders: { before: string[]; after: string[] }[] = []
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
    if (path.endsWith("/reorder-inputs")) {
      const body = route.request().postDataJSON()
      reorders.push(body)
      if (JSON.stringify(body.before) !== JSON.stringify(pending.map((item) => item.id)))
        return route.fulfill({ status: 409, json: { error: "Waiting inputs changed. Refresh and try again." } })
      const byId = new Map(pending.map((item) => [item.id, item]))
      pending.splice(0, pending.length, ...body.after.map((id: string) => byId.get(id)!))
      return json({})
    }
    if (route.request().method() === "POST") {
      unexpected.push(path)
      return json({})
    }
    return json({
      turns: [],
      todos,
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
  return { pending, writes, reorders, unexpected, editor, edit }
}

test("edits a queued message in place and restores the draft and caret", async ({ page }) => {
  const { pending, writes, unexpected, editor, edit } = await setupQueue(page)
  await editor.fill("My draft")
  await editor.press("Home")
  await editor.press("ArrowRight")
  await page
    .locator(".chat-turn")
    .getByText("Second", { exact: true })
    .click({ position: { x: 1, y: 5 } })
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("Second")
  await editor.press("Control+ArrowUp")
  await expect(edit("First")).toHaveAttribute("aria-pressed", "true")
  await editor.fill("Discard this")
  await editor.press("Escape")
  await expect(editor).toHaveText("My draft")
  await expect.poll(() => editor.evaluate(() => window.getSelection()?.anchorOffset)).toBe(1)
  await editor.press("Meta+ArrowUp")
  await expect(editor).toHaveText("First")
  await expect.poll(() => editor.evaluate(() => window.getSelection()?.anchorOffset)).toBe("First".length)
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

test("a queued reference survives editing and Escape dismisses suggestions before canceling the edit", async ({
  page,
}) => {
  const { editor, edit, writes } = await setupQueue(page)
  const id = "018f1234-5678-7000-8000-000000000003"
  await page.route("**/api/7777/chats", (route) =>
    route.fulfill({ json: { items: [{ id, title: "Launch plan", time: { created: 1 } }], next: null } }),
  )
  await page.route("**/api/7777/chats/" + id + "/options", (route) =>
    route.fulfill({ json: { title: "Launch plan", archived: false, owned: false } }),
  )
  await editor.fill("Original draft")
  await edit("First").click()
  await expect(editor).toBeFocused()
  await editor.fill("Check @session:" + id)
  await page.getByRole("option", { name: /Launch plan/ }).click()
  const pill = editor.locator('[data-mention="session"]')
  await expect(pill).toHaveText("@Launch plan")
  await editor.pressSequentially("now")
  await editor.press("Enter")
  const queued = "Check @session:" + id + " now"
  await expect(editor).toHaveText("Original draft")
  expect(writes).toEqual([{ id: "0", version: 3, text: queued }])
  await edit(queued).click()
  await expect(pill).toHaveAttribute("title", id)
  await editor.pressSequentially(" @")
  await expect(page.getByRole("listbox")).toBeVisible()
  await editor.press("Escape")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(pill).toHaveAttribute("title", id)
  await editor.press("Escape")
  await expect(editor).toHaveText("Original draft")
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

test("keyboard reorder keeps the input identity, handle focus and composer draft", async ({ page }) => {
  const { editor, reorders, unexpected, edit } = await setupQueue(page)
  const rows = page.locator('[data-component="session-queue-row"]')
  const first = page.getByRole("button", { name: "Reorder queued prompt First" })
  await editor.fill("Keep this draft")
  await edit("First").click()
  await expect(first).toHaveAttribute("tabindex", "-1")
  await editor.press("Escape")
  await first.focus()
  await expect(first).toHaveAccessibleDescription(/Press Space or Enter/)
  await first.press("Space")
  await expect(first).toHaveAttribute("aria-pressed", "true")
  await first.press("ArrowDown")
  await expect(page.getByText("Position 2 of 2", { exact: true })).toBeAttached()
  await first.press("Escape")
  expect(reorders).toEqual([])
  await first.press("Enter")
  await expect(first).toHaveAttribute("aria-pressed", "true")
  await first.press("ArrowDown")
  await expect(page.getByText("Position 2 of 2", { exact: true })).toBeAttached()
  await first.press("Space")
  await expect(rows).toHaveText(["Second", "First"])
  await expect(first).toBeFocused()
  await expect(editor).toHaveText("Keep this draft")
  expect(reorders).toEqual([{ before: ["0", "1"], after: ["1", "0"] }])
  expect(unexpected).toEqual([])
})

test("a pointer drop refreshes a changed queue and a new gesture can retry", async ({ page }) => {
  const { pending, reorders, unexpected } = await setupQueue(page)
  const rows = page.locator('[data-component="session-queue-row"]')
  const first = page.getByRole("button", { name: "Reorder queued prompt First" })
  const drop = async () => {
    const source = (await first.boundingBox())!
    const target = (await rows.nth(1).boundingBox())!
    const x = source.x + source.width / 2
    await page.mouse.move(x, source.y + source.height / 2)
    await page.mouse.down()
    await page.mouse.move(x, target.y + target.height / 2, { steps: 10 })
    await page.mouse.up()
  }
  // An input arrives on the server after the last visible snapshot.
  await page.route(
    "**/reorder-inputs",
    async (route) => {
      pending.push({ ...pending[1], id: "2", text: "Third", position: 2 })
      await route.fallback()
    },
    { times: 1 },
  )
  await drop()
  await expect(page.getByText("Waiting inputs changed. Refresh and try again.")).toBeVisible()
  await expect(rows).toHaveText(["First", "Second", "Third"])
  await drop()
  await expect(rows).toHaveText(["Second", "First", "Third"])
  expect(reorders).toEqual([
    { before: ["0", "1"], after: ["1", "0"] },
    { before: ["0", "1", "2"], after: ["1", "0", "2"] },
  ])
  expect(unexpected).toEqual([])
})

test("a queue refresh during pickup cancels the stale drop", async ({ page }) => {
  const { pending, reorders } = await setupQueue(page)
  const first = page.getByRole("button", { name: "Reorder queued prompt First" })
  await first.press("Space")
  await expect(first).toHaveAttribute("aria-pressed", "true")
  await first.press("ArrowDown")
  await expect(page.getByText("Position 2 of 2", { exact: true })).toBeAttached()
  pending.push({ ...pending[1], id: "2", text: "Third", position: 2 })
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh")))
  await expect(page.getByRole("button", { name: "Reorder queued prompt Third" })).toBeVisible()
  await first.press("Enter")
  await expect(page.getByText("The queue changed while reordering", { exact: true })).toBeVisible()
  expect(reorders).toEqual([])
})

test("quote edits persist on the right card and retire when a queue edit takes ownership", async ({ page }) => {
  const key = '7777.nexus.["fixture","human","shared","agent"].draft.chat'
  await page.addInitScript((key) => {
    if (!localStorage.getItem(key))
      localStorage.setItem(
        key,
        JSON.stringify({
          text: "Follow up",
          cards: [
            { type: "quote", text: "Excerpt" },
            { type: "quote", text: "Excerpt" },
          ],
        }),
      )
  }, key)
  const { editor, edit, unexpected, writes } = await setupQueue(page)
  const trigger = page.getByRole("button", { name: "Edit quote comment", exact: true }).nth(1)
  const dialog = page.getByRole("dialog", { name: "Edit quote comment" })
  const field = dialog.getByRole("textbox")
  await trigger.click()
  await field.fill("Discard")
  await editor.click()
  await expect(field).toHaveValue("Discard")
  await field.press("Escape")
  await expect(trigger).toBeFocused()
  await trigger.click()
  await expect(field).toBeEmpty()
  await field.fill("Saved comment")
  await field.press("Enter")
  await expect(trigger).toBeFocused()
  await expect(editor).toHaveText("Follow up")
  await page.reload()
  await trigger.click()
  await expect(field).toHaveValue("Saved comment")
  await field.fill("Unfinished")
  await edit("First").click()
  await expect(dialog).toHaveCount(0)
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("First")
  await expect.poll(() => editor.evaluate(() => window.getSelection()?.anchorOffset)).toBe("First".length)
  await editor.fill("/compact")
  await editor.press("Enter")
  await expect(editor).toHaveText("Follow up")
  await trigger.click()
  await expect(field).toHaveValue("Saved comment")
  await field.fill("")
  await dialog.getByRole("button", { name: "Save", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).cards, key)).toEqual([
    { type: "quote", text: "Excerpt" },
    { type: "quote", text: "Excerpt" },
  ])
  expect(writes).toEqual([{ id: "0", version: 3, text: "/compact" }])
  expect(unexpected).toEqual([])
})

test("file comment edits preserve the review target on reload", async ({ page }) => {
  const key = '7777.nexus.["fixture","human","shared","agent"].draft.chat'
  const card = { type: "file", path: "src/app.ts", comment: "Original", origin: "review", preview: "const x = 1" }
  await page.addInitScript(
    ({ key, card }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ text: "Follow up", cards: [card] }))
    },
    { key, card },
  )
  await setupQueue(page)
  const edit = page.getByRole("button", { name: "Edit file comment" })
  await edit.click()
  const dialog = page.getByRole("dialog", { name: "Edit file comment" })
  const field = dialog.getByRole("textbox")
  await expect(field).toHaveValue("Original")
  await field.fill(" ")
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled()
  await field.fill("  Revised  ")
  await field.press("Enter")
  await expect(edit).toBeFocused()
  await page.reload()
  await edit.click()
  await expect(field).toHaveValue("Revised")
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).cards, key)).toEqual([
    { ...card, comment: "Revised" },
  ])
})

test("active task progress expands and retires when tools finish", async ({ page }) => {
  const todos = [
    { content: "Read source", status: "completed" as const },
    { content: "Run tests", status: "in_progress" as const },
  ]
  await setupQueue(page, todos)
  const trigger = page.getByRole("button", { name: /Run tests/ })
  await expect(trigger).toContainText("1/2")
  await trigger.click()
  await expect(page.locator('[data-slot="session-todo-row"]')).toHaveCount(2)
  todos.pop()
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh")))
  await expect(trigger).toHaveCount(0)
  await expect(page.locator('[data-slot="session-todo-row"]')).toHaveCount(0)
})
