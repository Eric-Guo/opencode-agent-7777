import { expect, test, type Page } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

async function chooseTranscript(page: Page, text: string) {
  const choosing = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: "Import session", exact: true }).click()
  await (await choosing).setFiles({ name: "session.json", mimeType: "application/json", buffer: Buffer.from(text) })
}

test("imports all exported messages into the active directory and preserves the unsent draft", async ({ page }) => {
  const { sessions, errors } = await setupSession(page)
  const location = sessions[0].location
  const info = { ...sessions[0], id: "ses_import", title: "Restored conversation", location: { directory: "/source" } }
  const messages = Array.from({ length: 14 }, (_, i) => ({
    type: "user",
    id: "msg_" + i,
    text: "Saved turn " + i,
    time: { created: i + 1 },
  }))
  const release = Promise.withResolvers<void>()
  const bodies: unknown[] = []
  await page.route("**/api/experimental/session/import", async (route) => {
    bodies.push(route.request().postDataJSON())
    await release.promise
    const imported = { ...info, location }
    sessions.push(imported)
    await route.fulfill({ json: { data: imported } })
  })
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Still drafting")
  await page.getByRole("button", { name: "Recent sessions" }).click()
  await chooseTranscript(page, JSON.stringify({ info, messages, location: { directory: "/elsewhere" } }))
  await expect(page.getByRole("button", { name: "Importing session…" })).toBeDisabled()
  release.resolve()
  await expect(page.getByRole("option", { name: /Restored conversation/ })).toBeVisible()
  await expect(page.getByText("Session imported", { exact: true })).toBeVisible()
  expect(bodies).toEqual([{ info, messages, location }])
  await page.keyboard.press("Escape")
  await expect(page.getByRole("button", { name: "Options for First" })).toBeVisible()
  await expect(editor).toHaveText("Still drafting")
  expect(errors).toEqual([])
})

test("rejects invalid files before upload and reports conflicts and missing parents", async ({ page }) => {
  const { sessions } = await setupSession(page)
  const bodies: unknown[] = []
  await page.route("**/api/experimental/session/import", async (route) => {
    bodies.push(route.request().postDataJSON())
    if (bodies.length === 1)
      return route.fulfill({ status: 409, json: { _tag: "ConflictError", message: "conflict", resource: "ses_0" } })
    await route.fulfill({
      status: 404,
      json: { _tag: "SessionNotFoundError", sessionID: "ses_parent", message: "missing" },
    })
  })
  await page.getByRole("button", { name: "Recent sessions" }).click()
  for (const text of ["{", JSON.stringify({ info: sessions[0] })]) {
    await chooseTranscript(page, text)
    await expect(
      page.getByText("Choose a session export JSON file with session details and a message list.").first(),
    ).toBeVisible()
  }
  expect(bodies).toEqual([])
  await chooseTranscript(page, JSON.stringify({ info: sessions[0], messages: [] }))
  await expect(page.getByText("A session with this ID already exists.")).toBeVisible()
  await chooseTranscript(
    page,
    JSON.stringify({ info: { ...sessions[0], id: "ses_child", parentID: "ses_parent" }, messages: [] }),
  )
  await expect(page.getByText("Import the parent session ses_parent first.")).toBeVisible()
  expect(bodies).toHaveLength(2)
})

test("a pending import cannot navigate or notify a different active session", async ({ page }) => {
  const { sessions } = await setupSession(page)
  const received = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const response = Promise.withResolvers<void>()
  await page.route("**/api/experimental/session/import", async (route) => {
    received.resolve()
    await release.promise
    try {
      await route.fulfill({ json: { data: { ...sessions[0], id: "ses_import", title: "Old import" } } })
    } finally {
      response.resolve()
    }
  })
  await page.getByRole("button", { name: "Recent sessions" }).click()
  await chooseTranscript(page, JSON.stringify({ info: { ...sessions[0], id: "ses_import" }, messages: [] }))
  await received.promise
  await page.getByRole("option", { name: /Second/ }).click()
  await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
  release.resolve()
  await response.promise
  await expect(page.getByText("Session imported", { exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
})
