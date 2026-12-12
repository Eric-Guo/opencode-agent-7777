import { expect, test, type Page, type Route } from "@playwright/test"
import type { ChatTurn } from "../src/nexus/chat"
import { mockEvents } from "./session.fixture"

const scope = '["fixture","human","shared","agent"]'
const draftKey = "7777.nexus." + scope + ".draft.chat"
const prompt = (): ChatTurn => ({
  id: "answer",
  position: 1,
  input: "input",
  variant: "v1",
  run: null,
  created: 1,
  prompt: "Earlier question",
  text: "Reply",
  status: "completed",
})

async function setup(page: Page, turns: ChatTurn[], compact: (route: Route) => Promise<void>) {
  await mockEvents(page)
  const writes: string[] = []
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.route("**/api/7777/**", async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const json = (body: unknown) => route.fulfill({ json: body })
    if (path.endsWith("/connection")) return json({ scope, user: "Human", agent: "OpenCode", workspace: "Shared" })
    if (path.endsWith("/choices")) return json({ models: ["model"], runners: [], approvals: ["ask"] })
    if (path.endsWith("/manage")) return json(req.postDataJSON().action === "extension.list" ? [] : { items: [] })
    if (req.method() === "POST") {
      writes.push(path)
      if (path.endsWith("/compact")) {
        expect(req.headers()["x-7777-scope"]).toBe(encodeURIComponent(scope))
        expect(req.postDataJSON()).toEqual({})
        return compact(route)
      }
      return json({})
    }
    const active = turns.find((turn) => turn.status === "running")?.id ?? null
    return json({
      turns,
      pending: turns.length ? [] : [{ id: "waiting", text: "Waiting for delivery", created: 1 }],
      busy: !!active,
      decisions: [],
      problem: null,
      detail: { title: "Saved chat", owned: false, archived: false, writable: true, active },
    })
  })
  await page.goto("/component-tests/nexus-chat.html#/workspaces/shared/conversations/chat")
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await expect(editor).toHaveAttribute("contenteditable", "true")
  return { editor, writes, errors, option: page.getByRole("option", { name: /^\/compact/ }) }
}

test("a mid-turn compact preserves the draft and blocks duplicate Send now and inline requests", async ({ page }) => {
  const release = Promise.withResolvers<void>()
  await page.addInitScript(
    (key) =>
      localStorage.setItem(
        key,
        JSON.stringify({
          text: "Keep my draft",
          cards: [{ type: "quote", text: "Excerpt" }],
          model: "model",
          modelEdited: true,
        }),
      ),
    draftKey,
  )
  const turns = [{ ...prompt(), status: "running" }]
  const { editor, option, writes, errors } = await setup(page, turns, async (route) => {
    await release.promise
    await route.fulfill({ status: 202, json: { id: "answer", position: 1 } })
  })
  await page.getByRole("button", { name: "Commands", exact: true }).click()
  await option.click()
  try {
    await expect.poll(() => writes).toEqual(["/api/7777/chats/chat/compact"])
    await expect(editor).toHaveText("Keep my draft")
    await expect(editor).toBeFocused()
    await editor.fill("/compact")
    await expect(option).toHaveCount(0)
    await page.getByRole("button", { name: "Send now", exact: true }).click()
    await expect(page.getByText("A compaction is already in progress.", { exact: true })).toBeVisible()
    await expect(editor).toHaveText("/compact")
  } finally {
    release.resolve()
  }
  await editor.fill("/compact extra")
  await editor.press("Enter")
  await expect(page.getByText("/compact does not take arguments. Your draft has been kept.")).toBeVisible()
  await expect(editor).toHaveText("/compact extra")
  await editor.fill("/compact")
  await expect(option).toHaveCount(0)
  turns[0].status = "completed"
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh")))
  await expect(option).toBeVisible()
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), draftKey)).toMatchObject({
    cards: [{ type: "quote", text: "Excerpt" }],
    model: "model",
    modelEdited: true,
  })
  expect(
    await page.evaluate((scope) => localStorage.getItem("7777.nexus." + scope + ".prompt-history"), scope),
  ).toBeNull()
  expect(writes).toHaveLength(1)
  expect(errors).toEqual([])
})

test("a waiting input cannot admit compaction or leak the command to chat", async ({ page }) => {
  const { editor, writes, option } = await setup(page, [], (route) => route.abort())
  await editor.fill("/compact")
  await expect(option).toHaveCount(0)
  await editor.press("Enter")
  await expect(
    page.getByText("Compaction needs a ready session with a delivered prompt.", { exact: true }),
  ).toBeVisible()
  await expect(editor).toHaveText("/compact")
  expect(writes).toEqual([])
})

test("a lost compact receipt reconciles a new summary without replaying the request", async ({ page }) => {
  const turns = [prompt()]
  const { editor, option, writes, errors } = await setup(page, turns, async (route) => {
    turns.push({ ...prompt(), kind: "summary", id: "summary", position: 2, prompt: null, text: "", status: "running" })
    await route.abort("failed")
  })
  await editor.fill("/comp")
  await option.click()
  await expect(editor).toHaveText("")
  await expect(page.getByText("Context summary", { exact: true })).toBeVisible()
  await editor.fill("/compact")
  await page.getByRole("button", { name: /^(Steer current work|Queue after reply)$/ }).click()
  await expect(page.getByText("A compaction is already in progress.", { exact: true })).toBeVisible()
  await expect(page.getByText("Could not compact session", { exact: true })).toHaveCount(0)
  expect(writes).toEqual(["/api/7777/chats/chat/compact"])
  expect(errors).toEqual([])
})

test("explicit refusal leaves the command available for a manual retry", async ({ page }) => {
  const { editor, option, writes } = await setup(page, [prompt()], (route) =>
    route.fulfill({ status: 409, json: { error: "Nexus: nothing_to_compact" } }),
  )
  await editor.fill("/compact")
  await editor.press("Escape")
  await editor.press("Enter")
  await expect(page.getByText("Could not compact session", { exact: true })).toBeVisible()
  await expect(page.getByText("Nexus: nothing_to_compact", { exact: true })).toBeVisible()
  await editor.fill("/compact")
  await expect(option).toBeVisible()
  expect(writes).toEqual(["/api/7777/chats/chat/compact"])
})

test("a late compaction failure stays with its conversation", async ({ page }) => {
  const release = Promise.withResolvers<void>()
  const { editor, writes, errors } = await setup(page, [prompt()], async (route) => {
    await release.promise
    await route.fulfill({ status: 409, json: { error: "Late refusal" } })
  })
  await editor.fill("/compact")
  await editor.press("Enter")
  try {
    await expect.poll(() => writes).toEqual(["/api/7777/chats/chat/compact"])
    await page.getByRole("button", { name: "New session", exact: true }).click()
    await expect(page.getByRole("button", { name: "Options for Saved chat" })).toHaveCount(0)
    await editor.fill("Next draft")
  } finally {
    release.resolve()
  }
  await expect(editor).toHaveText("Next draft")
  await expect(page.getByText("Could not compact session", { exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})
