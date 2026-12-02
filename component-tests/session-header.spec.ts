import { expect, test } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

test("compact header actions keep their size and keyboard behavior", async ({ page }) => {
  const message = { id: "msg_first", type: "user", text: "First prompt", time: { created: 1 } } as const
  const { errors } = await setupSession(page, undefined, [message])
  await page.route("**/api/session/ses_0/revert/stage", (route) => {
    expect(route.request().postDataJSON()).toEqual({ messageID: message.id })
    return route.fulfill({ json: { data: { messageID: message.id } } })
  })
  await page.route("**/api/session/ses_0/revert", (route) => {
    expect(route.request().method()).toBe("DELETE")
    return route.fulfill({ status: 204 })
  })

  const header = page.locator('[data-slot="session-header"]')
  const action = (name: string) => header.getByRole("button", { name, exact: true })
  const undo = action("Undo")
  const redo = action("Redo")
  const review = action("Review turn changes")
  const newSession = action("New session")
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    for (const button of [undo, redo, review, newSession]) {
      await expect(button).toHaveCSS("height", "30px")
      await expect(button).toHaveCSS("width", button === newSession ? "34px" : "30px")
    }
  }
  await expect(undo).toHaveAttribute("title", "Undo the last message")
  await expect(redo).toBeDisabled()
  await expect(undo).toBeEnabled()
  await undo.press("Enter")
  await expect(editor).toHaveText(message.text)
  await expect(undo).toBeDisabled()
  await expect(redo).toBeEnabled()
  await redo.press("Space")
  await expect(header).toContainText("1/9")
  await expect(redo).toBeDisabled()

  await editor.fill("Keep this draft")
  await review.press("Enter")
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(review).toBeFocused()
  await expect(editor).toHaveText("Keep this draft")
  await newSession.press("Enter")
  await expect(header).toContainText("0/9")
  await expect(review).toBeDisabled()
  await expect(undo).toBeDisabled()
  expect(errors).toEqual([])
})
