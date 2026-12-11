import { expect, test } from "@playwright/test"
import { mockEvents } from "./session.fixture"

test("resolves Nexus references once and reads a peer transcript without changing the parent draft", async ({
  page,
}) => {
  await mockEvents(page)
  const peer = "018f1234-5678-7000-8000-000000000001"
  let lookups = 0
  const reads: string[] = []
  await page.route("**/api/7777/**", (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const json = (value: unknown) => route.fulfill({ json: value })
    if (path.endsWith("/connection")) return json({ scope: "scope", agent: "Agent", workspace: "Workspace" })
    if (path.endsWith("/choices")) return json({ models: [], runners: [], approvals: ["ask"] })
    if (path.endsWith("/manage")) return json([])
    if (path.endsWith("/" + peer + "/options")) {
      lookups++
      return json({ title: "Earlier conversation", archived: false })
    }
    const parent = path.endsWith("/parent")
    if (!parent) reads.push(url.search)
    const prompts = parent ? [peer, "See @session:" + peer] : ["Peer message"]
    return json({
      detail: { title: parent ? "Parent" : "Earlier conversation", owned: false, writable: true },
      turns: prompts.map((prompt, i) => ({
        id: "turn" + i,
        prompt,
        text: "",
        created: 1,
        position: i,
        status: "completed",
      })),
      pending: [],
      decisions: [],
      busy: false,
    })
  })
  await page.goto("/component-tests/nexus-chat.html#/workspaces/w/conversations/parent")
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Unsent draft")
  const references = page.getByRole("button", { name: "@Earlier conversation", exact: true })
  await expect(references).toHaveCount(2)
  const copied = await page.evaluateHandle(() => {
    const values: string[] = []
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => values.push(text) } })
    return values
  })
  await references.first().click({ button: "right" })
  await page.getByRole("menuitem", { name: "Copy Session ID", exact: true }).click()
  await expect(references.first()).toBeFocused()
  await references.last().press("Shift+F10")
  await page.getByRole("menuitem", { name: "Copy Session Title", exact: true }).click()
  await expect(references.last()).toBeFocused()
  expect(await copied.jsonValue()).toEqual([peer, "Earlier conversation"])
  await page.getByText(peer, { exact: true }).click({ button: "right" })
  await expect(page.getByRole("menuitem", { name: "Open Session", exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  expect(lookups).toBe(1)
  expect(reads.filter((query) => query.includes("transcript"))).toHaveLength(0)
  await references.first().press("Enter")
  const viewer = page.getByRole("dialog", { name: "Session transcript" })
  await expect(viewer.getByText("Peer message", { exact: true })).toBeVisible()
  await expect(viewer.getByRole("textbox")).toHaveCount(0)
  expect(reads).toContain("?view=transcript")
  await page.keyboard.press("Escape")
  await expect(references.first()).toBeFocused()
  await expect(editor).toHaveText("Unsent draft")
  await expect(page).toHaveURL(/conversations\/parent$/)
})
