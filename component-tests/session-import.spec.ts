import { expect, test } from "@playwright/test"
import { mockEvents } from "./session.fixture"

test("imports a Nexus export from Recent sessions and preserves the current draft", async ({ page }) => {
  await mockEvents(page)
  let imported = false
  const keys: string[] = []
  await page.route("**/api/7777/**", async (route) => {
    const path = new URL(route.request().url()).pathname
    const json = (body: unknown) => route.fulfill({ json: body })
    if (path.endsWith("/connection")) return json({ scope: "scope", agent: "Agent", workspace: "Workspace" })
    if (path.endsWith("/choices")) return json({ models: [], runners: [], approvals: ["ask"] })
    if (path.endsWith("/chats/import")) {
      const body = route.request().postDataJSON()
      expect(body.history).toMatchObject([{ prompt: "Question", content: "Answer", status: "completed" }])
      expect(route.request().headers()["x-7777-scope"]).toBe("scope")
      keys.push(body.key)
      imported = true
      return json({ id: "restored" })
    }
    if (path.endsWith("/chats"))
      return json({
        items: imported ? [{ id: "restored", title: "Recovered transcript", time: { created: 1, updated: 2 } }] : [],
      })
    if (path.endsWith("/manage"))
      return json(route.request().postDataJSON()?.action === "workspace.list" ? { items: [] } : [])
    return json({
      detail: { title: "Parent", owned: false, writable: true, archived: false },
      turns: [],
      pending: [],
      decisions: [],
      busy: false,
    })
  })
  await page.goto("/component-tests/nexus-chat.html#/workspaces/w/conversations/parent")
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep this draft")
  await page.getByRole("button", { name: "Recent sessions" }).click()
  const choose = async (data: string) => {
    const picker = page.waitForEvent("filechooser")
    await page.getByRole("button", { name: "Import session", exact: true }).click()
    await (await picker).setFiles({ name: "export.json", mimeType: "application/json", buffer: Buffer.from(data) })
  }
  await choose("[]")
  await expect(page.getByText("Choose a complete Nexus conversation export (.json).")).toBeVisible()
  const data = JSON.stringify(
    [
      { type: "export", format: "nexus.conversation.diagnostic", version: 1 },
      { type: "conversation", conversation: { public_id: "source", title: "Recovered transcript" } },
      {
        type: "turn",
        turn: {
          position: 2,
          kind: "direct_reply",
          role: "assistant",
          visibility: "visible",
          status: "completed",
          created_at: "2026-01-01T00:00:00Z",
          active_variant: { prompt_text: "Question", content: "Answer" },
        },
      },
      { type: "end", counts: { export: 1, conversation: 1, turn: 1, end: 1 } },
    ].map((r) => ({ ...r, conversation_public_id: "source" })),
  )
  await choose(data)
  await expect(page.getByRole("option", { name: /Recovered transcript/ })).toBeVisible()
  await choose(data)
  await expect.poll(() => keys.length).toBe(2)
  expect(keys[0]).toMatch(/^[a-f0-9]{64}$/)
  expect(keys[1]).toBe(keys[0])
  await page.keyboard.press("Escape")
  await expect(editor).toHaveText("Keep this draft")
  await expect(page).toHaveURL(/conversations\/parent$/)
})
