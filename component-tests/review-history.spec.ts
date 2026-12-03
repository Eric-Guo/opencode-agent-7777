import { expect, test } from "@playwright/test"
import { mockEvents } from "./session.fixture"

test("narrows recorded Nexus patches and returns a line comment to the conversation draft", async ({ page }) => {
  await mockEvents(page)
  await page.route("**/api/7777/**", (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const json = (value: unknown) => route.fulfill({ json: value })
    if (path.endsWith("/connection")) return json({ scope: "scope", agent: "Agent", workspace: "Workspace" })
    if (path.endsWith("/choices")) return json({ models: [], runners: [], approvals: ["ask"] })
    if (path.endsWith("/manage")) return json([])
    if (path.endsWith("/review")) {
      const variant = url.searchParams.get("variant")
      return json([
        {
          source: "checkpoint",
          root: "project",
          runner: "runner",
          base: "base",
          run: variant + "-run",
          restoreTasks: [],
          files: [
            {
              path: variant + ".ts",
              state: "text",
              status: "added",
              additions: 1,
              deletions: 0,
              patch: "@@ -0,0 +1 @@\n+added line\n",
            },
          ],
        },
      ])
    }
    return json({
      turns: ["First", "Second"].map((prompt, i) => ({
        id: "turn" + i,
        prompt,
        text: "Done",
        variant: "v" + i,
        review: true,
        created: 1,
        position: i,
        status: "completed",
      })),
      detail: { title: "Parent", writable: true },
      pending: [],
      decisions: [],
      busy: false,
    })
  })
  await page.goto("/component-tests/nexus-chat.html#/workspaces/w/conversations/parent")
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Existing draft")
  await page.getByRole("button", { name: "Session history" }).click()
  const dialog = page.getByRole("dialog", { name: "Session history" })
  await expect(dialog.getByText("v0.ts", { exact: true })).toBeVisible()
  await dialog.getByRole("button", { name: /From prompt/ }).click()
  await page.getByRole("option", { name: /Second/ }).click()
  await expect(dialog.getByText("v0.ts", { exact: true })).toHaveCount(0)
  await dialog.getByText("v1.ts", { exact: true }).click()
  await dialog.locator('[data-line-type="change-addition"][data-column-number]').click()
  const comment = dialog.getByRole("textbox")
  await comment.fill("Check this patch")
  await comment.press("Enter")
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-slot="composer-attachments"]')).toContainText("Check this patch")
  await expect(editor).toHaveText("Existing draft")
  await expect(editor).toBeFocused()
  const cards = await page.evaluate(() => JSON.parse(localStorage.getItem("7777.nexus.scope.draft.parent")!).cards)
  expect(cards[0].nexus).toMatchObject({
    run: "v1-run",
    turn: "turn1",
    variant: "v1",
    root: "project",
    runner: "runner",
    base: "base",
  })
})
