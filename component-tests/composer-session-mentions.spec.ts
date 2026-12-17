import { expect, test, type Page } from "@playwright/test"
import agentDefaults from "../src/new-session/agent-default-config.json" with { type: "json" }
import { mockEvents } from "./session.fixture"

const current = "018f1234-5678-7000-8000-000000000001"
const recent = "018f1234-5678-7000-8000-000000000002"
const older = "018f1234-5678-7000-8000-000000000003"
const scope = JSON.stringify(["fixture", "human", "shared", "agent"])

async function setup(page: Page, draft = false) {
  await mockEvents(page)
  const reads: string[] = []
  const writes: { path: string; text?: string }[] = []
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.route("**/api/7777/**", (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname.slice("/api/7777".length)
    const json = (value: unknown) => route.fulfill({ json: value })
    if (path === "/connection") return json({ scope, agent: "Agent", workspace: "Workspace" })
    if (path === "/choices") return json({ models: [], runners: [], approvals: ["ask"] })
    if (path === "/manage") return json([])
    expect(decodeURIComponent(req.headers()["x-7777-scope"])).toBe(scope)
    if (req.method() === "POST") {
      writes.push({ path, text: req.postDataJSON().text })
      return json({ ticket: "prepared" })
    }
    if (path === "/chats") {
      const after = url.searchParams.get("after")
      reads.push(after ?? "initial")
      const row = (id: string, title: string) => ({ id, title, time: { created: 1 } })
      if (after) return json({ items: [row(recent, "Launch notes"), row(older, "Launch plan")], next: null })
      return json({
        items: [
          row(current, "Launch current"),
          row(recent, "Launch notes"),
          ...[4, 5, 6, 7, 8].map((n) => row(current.slice(0, -1) + n, "Unrelated " + n)),
        ],
        next: "page 2",
      })
    }
    if (path.endsWith("/options")) {
      if (path.includes(recent)) return json({ title: "Archived", archived: true })
      return json({ title: "Launch plan", archived: false, owned: false })
    }
    const peer = path === "/chats/" + older
    if (peer) expect(url.searchParams.get("view")).toBe("transcript")
    const prompt = peer ? "Original proposal" : writes.find((item) => item.path.endsWith("/inputs"))?.text
    return json({
      detail: { title: peer ? "Launch plan" : "Current", owned: false, writable: true },
      turns: prompt ? [{ id: "turn", prompt, text: "", created: 1, position: 1, status: "completed" }] : [],
      pending: [],
      decisions: [],
      busy: false,
    })
  })
  await page.goto("/component-tests/nexus-chat.html#/workspaces/shared" + (draft ? "" : "/conversations/" + current))
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await expect(editor).toBeEditable()
  return { editor, pill: editor.locator('[data-mention="session"]'), reads, writes, errors }
}

test("Nexus pages supply multiword title suggestions and submission preserves the selected UUID through reload and recall", async ({
  page,
}) => {
  const { editor, pill, reads, writes, errors } = await setup(page)
  await editor.fill("Compare @")
  const list = page.getByRole("listbox")
  await expect(list.getByRole("option")).toHaveCount(5)
  await expect(list).not.toContainText("Launch current")
  expect(reads).toEqual(["initial"])
  await editor.pressSequentially("Lau")
  await expect(list.getByRole("option")).toHaveCount(2)
  await editor.pressSequentially(" pl")
  await expect(list.getByRole("option", { selected: true })).toContainText("Launch plan")
  expect(reads).toEqual(["initial", "page 2"])
  await editor.press("Tab")
  await expect(pill).toHaveAttribute("title", older)
  await editor.pressSequentially("today")
  await expect(editor).toHaveText("Compare @Launch plan today")
  await page.reload()
  await expect(pill).toHaveAttribute("title", older)
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(page.getByRole("button", { name: "@Launch plan", exact: true })).toBeVisible()
  const text = "Compare @session:" + older + " today"
  expect(writes).toEqual([
    { path: "/chats/" + current + "/prepare", text },
    { path: "/chats/" + current + "/inputs", text },
  ])
  await expect(editor).toHaveText("")
  await editor.press("ArrowUp")
  await expect(editor).toHaveText("Compare @Launch plan today")
  await expect(pill).toHaveAttribute("title", older)
  expect(errors).toEqual([])
})

test("direct UUID lookup rejects archived rows and opens a peer from a new draft without creating a conversation", async ({
  page,
}) => {
  const { editor, pill, writes, errors } = await setup(page, true)
  await editor.fill("@")
  await expect(page.getByRole("option", { name: /Launch notes/ })).toBeVisible()
  await editor.fill("@" + recent)
  await expect(page.getByText("No matching items", { exact: false })).toBeVisible()
  await editor.fill("Review @session:" + older)
  await page.getByRole("option", { name: /Launch plan/ }).click()
  await expect(pill).toHaveAttribute("title", older)
  await pill.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Open Session", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Session transcript" })
  await expect(dialog.getByText("Original proposal", { exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("Review @Launch plan")
  await expect(page).not.toHaveURL(/conversations\//)
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("welcome suggestions append to the draft once and keep its session mention", async ({ page }) => {
  const { editor, pill, writes, errors } = await setup(page, true)
  await editor.fill("Review @session:" + older)
  await page.getByRole("option", { name: /Launch plan/ }).click()
  await expect(pill).toHaveAttribute("title", older)

  const question = agentDefaults.suggestedQuestions[0]
  const suggestion = page.getByRole("button", { name: question, exact: true })
  await suggestion.click()
  await expect(editor).toBeFocused()
  await suggestion.click()
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("Review @Launch plan " + question)
  await expect(pill).toHaveAttribute("title", older)

  await page.reload()
  await expect(editor).toHaveText("Review @Launch plan " + question)
  await expect(pill).toHaveAttribute("title", older)
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})
