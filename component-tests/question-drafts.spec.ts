import { expect, test } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

test("restores each pending question draft after switching sessions and clears it after a reply", async ({ page }) => {
  const { sessions, errors } = await setupSession(page)
  const forms = sessions.map((session) => ({
    id: "same-form-id",
    sessionID: session.id,
    title: session.title + " review",
    metadata: { kind: "question" },
    fields: [
      { key: "layout", type: "string", options: [{ value: "wide", label: "Wide" }] },
      { key: "checks", type: "multiselect", options: [{ value: "tests", label: "Tests" }] },
    ],
  }))
  const replies: unknown[] = []
  let failReply = true
  await page.route(
    (url) => url.pathname === "/api/form",
    (route) => route.fulfill({ json: { location: sessions[0].location, data: forms } }),
  )
  await page.route("**/session/ses_0/form/same-form-id/reply", (route) => {
    if (failReply) {
      failReply = false
      return route.fulfill({ status: 503, body: "Try again" })
    }
    replies.push(route.request().postDataJSON())
    return route.fulfill({ status: 204 })
  })
  await page.reload()
  const dock = page.locator('[data-component="session-question-dock"]')
  const step = dock.locator('[data-slot="question-header-title"]')
  const custom = dock.getByRole("checkbox", { name: /Type your own answer/ })
  const tests = dock.getByRole("checkbox", { name: "Tests", exact: true })
  async function open(title: string) {
    await page.getByRole("button", { name: "Recent sessions" }).click()
    await page.getByRole("option", { name: new RegExp(title) }).click()
    await expect(page.getByRole("button", { name: "Options for " + title })).toBeVisible()
    await expect(dock.getByText(title + " review", { exact: true })).toBeVisible()
  }
  await dock.getByRole("radio", { name: "Wide", exact: true }).click()
  await dock.getByRole("button", { name: "Next", exact: true }).click()
  await custom.click()
  await dock.getByRole("textbox").fill(" lint\nformat ")
  await dock.getByRole("textbox").press("Enter")
  await tests.click()
  await open("Second")
  await expect(step).toHaveText("1 of 2 questions")
  await expect(dock.getByRole("radio", { name: "Wide", exact: true })).not.toBeChecked()
  const ownLayout = dock.getByRole("radio", { name: /Type your own answer/ })
  await ownLayout.click()
  await dock.getByRole("textbox").fill("  still typing  ")
  await open("First")
  await expect(step).toHaveText("2 of 2 questions")
  await expect(tests).toBeChecked()
  await expect(custom).toBeChecked()
  await expect(custom).toContainText("lint format")
  const submit = dock.getByRole("button", { name: "Submit", exact: true })
  await submit.click()
  await expect(page.getByText(/503/)).toBeVisible()
  await open("Second")
  await expect(ownLayout).toBeChecked()
  await ownLayout.click()
  await expect(dock.getByRole("textbox")).toHaveValue("  still typing  ")
  await open("First")
  await submit.click()
  await expect(dock).toBeHidden()
  expect(replies).toEqual([{ answer: { layout: "wide", checks: ["lint\nformat", "tests"] } }])
  // The fixture advertises the same IDs again on the next activation.
  await open("Second")
  await open("First")
  await expect(step).toHaveText("1 of 2 questions")
  await expect(dock.getByRole("radio", { name: "Wide", exact: true })).not.toBeChecked()
  expect(errors).toEqual([])
})
