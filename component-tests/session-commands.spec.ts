import { expect, test, type Page, type Route } from "@playwright/test"
import { mockEvents } from "./session.fixture"

const scope = '["fixture","human","shared","agent"]'
const key = "7777.nexus." + scope
const turn = (position: number, prompt: string) => ({
  id: "turn-" + position,
  position,
  prompt,
  text: "Reply " + position,
  variant: "variant-" + position,
  created: position,
  status: "completed",
})
const first = turn(1, "First prompt")
const second = turn(2, "Second prompt")

async function setup(page: Page, turns = [first], fork?: (route: Route) => Promise<void>) {
  await mockEvents(page)
  const errors: string[] = []
  const writes: string[] = []
  page.on("pageerror", (e) => errors.push(e.message))
  await page.route("**/api/7777/**", async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const json = (body: unknown) => route.fulfill({ json: body })
    if (path.endsWith("/connection")) return json({ scope, user: "Human", agent: "OpenCode", workspace: "Shared" })
    if (path.endsWith("/choices")) return json({ models: ["provider/model"], runners: [], approvals: ["ask"] })
    if (path.endsWith("/manage")) return json(req.postDataJSON().action === "extension.list" ? [] : { items: [] })
    if (req.method() !== "GET") {
      writes.push(path)
      if (fork && path.endsWith("/fork")) return fork(route)
      return json({})
    }
    return json({
      turns: path.endsWith("/branch") ? [first] : turns,
      pending: [],
      busy: false,
      decisions: [],
      hasOlder: false,
      problem: null,
      detail: { title: "Saved chat", owned: false, archived: false, writable: true, active: null },
    })
  })
  await page.goto("/component-tests/nexus-chat.html#/workspaces/shared/conversations/chat")
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  const menu = page.getByRole("button", { name: "Commands", exact: true })
  const option = (name: string) => page.getByRole("option", { name: new RegExp("^/" + name + " ") })
  await expect(editor).toHaveAttribute("contenteditable", "true")
  return { editor, menu, option, errors, writes }
}

test("Undo of the first turn and confirmed Redo use the draft without sending or deleting", async ({ page }) => {
  const { editor, menu, option, errors, writes } = await setup(page)
  await editor.fill("/undo")
  await option("undo").click()
  await expect(page.locator("header")).toContainText("0/9")
  await expect(editor).toHaveText("First prompt")
  await expect(editor).toBeFocused()
  await menu.click()
  await option("redo").click()
  const dialog = page.getByRole("dialog", { name: "Redo" })
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("First prompt")
  await menu.click()
  await option("redo").click()
  await dialog.getByRole("button", { name: "Redo" }).click()
  await expect(page.locator("header")).toContainText("1/9")
  await expect(editor).toHaveText("")
  await expect(editor).toBeFocused()
  await editor.fill("/redo")
  await editor.press("Enter")
  await expect(page.getByText(/\/redo is unavailable/).first()).toBeVisible()
  await expect(editor).toHaveText("/redo")
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("Undo forks the previous variant, keeps the trigger on refusal and leaves moved focus alone", async ({ page }) => {
  const release = Promise.withResolvers<void>()
  const requests: unknown[] = []
  const { editor, writes, errors } = await setup(page, [first, second], async (route) => {
    requests.push(route.request().postDataJSON())
    if (requests.length === 1) return route.fulfill({ status: 409, json: { error: "Cannot fork" } })
    await release.promise
    await route.fulfill({ status: 201, json: { id: "branch" } })
  })
  await editor.fill("/undo")
  await editor.press("Enter")
  await expect(page.getByText("Cannot fork", { exact: true })).toBeVisible()
  await expect(editor).toHaveText("/undo")
  const recent = page.getByRole("button", { name: "Recent sessions" })
  try {
    await editor.press("Enter")
    await expect.poll(() => requests.length).toBe(2)
    await recent.focus()
  } finally {
    release.resolve()
  }
  await expect(editor).toHaveText("Second prompt")
  await expect(page).toHaveURL(/conversations\/branch$/)
  await expect(recent).toBeFocused()
  expect(requests[1]).toEqual({ turn: "turn-1", variant: "variant-1", key: expect.any(String) })
  await editor.fill("/redo")
  await editor.press("Enter")
  await expect(page).toHaveURL(/conversations\/chat$/)
  await expect(page.locator("header")).toContainText("2/9")
  expect(writes).toEqual(Array(2).fill("/api/7777/chats/chat/fork"))
  expect(errors).toEqual([])
})

test("a late fork cannot replace edits or move to the fork", async ({ page }) => {
  const release = Promise.withResolvers<void>()
  const { editor, menu, option, writes, errors } = await setup(page, [first, second], async (route) => {
    await release.promise
    await route.fulfill({ status: 201, json: { id: "branch" } })
  })
  await editor.fill("/undo")
  await editor.press("Enter")
  try {
    await expect.poll(() => writes.length).toBe(1)
    await editor.fill("Newer draft")
    await menu.click()
    await expect(option("new")).toBeVisible()
    await expect(option("undo")).toHaveCount(0)
  } finally {
    release.resolve()
  }
  await expect(option("undo")).toBeVisible()
  await expect(editor).toHaveText("Newer draft")
  await expect(page).toHaveURL(/conversations\/chat$/)
  expect(errors).toEqual([])
})

test("a new delivery on the fork retires Redo", async ({ page }) => {
  const { editor, option, writes } = await setup(page, [first, second], (route) =>
    route.fulfill({ status: 201, json: { id: "branch" } }),
  )
  await editor.fill("/undo")
  await editor.press("Enter")
  await expect(editor).toHaveText("Second prompt")
  await expect(editor).toHaveAttribute("contenteditable", "true")
  await editor.fill("/redo")
  await expect(option("redo")).toBeVisible()
  await page.route("**/chats/branch", (route) =>
    route.fulfill({
      json: {
        turns: [first, turn(2, "New delivery")],
        pending: [],
        busy: false,
        decisions: [],
        hasOlder: false,
        problem: null,
      },
    }),
  )
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh")))
  await expect(page.locator("header")).toContainText("2/9")
  await expect(option("redo")).toHaveCount(0)
  await editor.press("Enter")
  await expect(editor).toHaveText("/redo")
  expect(writes).toEqual(["/api/7777/chats/chat/fork"])
})

test("New protects cards, parks the draft and opens Run settings from the new composer", async ({ page }) => {
  await page.addInitScript(
    (key) =>
      localStorage.setItem(
        key + ".draft.chat",
        JSON.stringify({
          text: "/new",
          cards: [{ type: "quote", text: "Preserved card" }],
        }),
      ),
    key,
  )
  const { editor, menu, option, writes, errors } = await setup(page)
  const dialog = page.getByRole("dialog", { name: "New session" })
  await editor.press("Enter")
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(editor).toHaveText("/new")
  await expect(page.getByText("Preserved card", { exact: true })).toBeVisible()
  await editor.press("Enter")
  await dialog.getByRole("button", { name: "New session" }).click()
  await expect(page.locator("header")).toContainText("0/9")
  await expect(editor).toHaveText("")
  await expect(page.getByText("Preserved card", { exact: true })).toHaveCount(0)
  await expect(editor).toBeFocused()
  await editor.fill("Keep this draft")
  await menu.click()
  await option("model").click()
  const model = page.getByRole("combobox", { name: "Model", exact: true })
  await expect(model).toBeFocused()
  await model.selectOption("provider/model")
  await page.keyboard.press("Escape")
  await expect(model).toHaveCount(0)
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("Keep this draft")
  await expect(page.getByRole("button", { name: "Run settings" })).toContainText("provider/model")
  await editor.fill("/model")
  await expect(option("model")).toBeVisible()
  await editor.press("Enter")
  await expect(model).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("")
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("unavailable history and arguments never become chat input or replace a parked draft", async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key + ".draft.", JSON.stringify({ text: "Parked" })), key)
  const { editor, writes } = await setup(page)
  await editor.fill("/undo")
  await editor.press("Enter")
  await expect(page.getByText(/Finish your new-session draft/).first()).toBeVisible()
  await expect(editor).toHaveText("/undo")
  await editor.fill("/new argument")
  await editor.press("Control+Enter")
  await expect(page.getByText(/\/new does not take arguments/)).toBeVisible()
  await expect(editor).toHaveText("/new argument")
  await editor.fill("/new")
  await editor.press("Enter")
  await expect(editor).toHaveText("Parked")
  expect(writes).toEqual([])
})
