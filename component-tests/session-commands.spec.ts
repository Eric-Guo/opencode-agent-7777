import { expect, test, type Page } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

const message = { id: "msg_first", type: "user", text: "First prompt", time: { created: 1 } } as const
const editor = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true })
const send = (page: Page) => page.getByRole("button", { name: "Send", exact: true })

async function openCommands(page: Page) {
  await page.getByRole("button", { name: "Add images and files" }).click()
  await page.getByRole("menuitem", { name: /Commands/ }).click()
}

test("inline Undo and menu Redo share the header boundary and protect the restored draft", async ({ page }) => {
  const { errors } = await setupSession(page, undefined, [message])
  const writes: string[] = []
  await page.route("**/api/session/ses_0/revert/stage", (route) => {
    const { messageID } = route.request().postDataJSON()
    writes.push(messageID)
    return route.fulfill({ json: { data: { messageID } } })
  })
  await page.route("**/api/session/ses_0/revert", (route) => {
    writes.push(route.request().method())
    return route.fulfill({ status: 204 })
  })
  const input = editor(page)
  const header = page.locator("header")
  await input.fill("/undo")
  await page.getByRole("option", { name: /^\/undo / }).click()
  await expect(header).toContainText("0/9")
  await expect(input).toHaveText("First prompt")
  await expect(input).toBeFocused()
  await expect(header.getByRole("button", { name: "Redo", exact: true })).toBeEnabled()
  const confirm = page.getByRole("dialog", { name: "Redo" })
  const redo = page.getByRole("option", { name: /^\/redo / })
  await openCommands(page)
  await redo.click()
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(input).toBeFocused()
  await expect(input).toHaveText("First prompt")
  expect(writes).toEqual(["msg_first"])
  await openCommands(page)
  await redo.click()
  await confirm.getByRole("button", { name: "Redo", exact: true }).click()
  await expect(header).toContainText("1/9")
  await expect(input).toHaveText("")
  await expect(input).toBeFocused()
  await expect(header.getByRole("button", { name: "Redo", exact: true })).toBeDisabled()
  expect(writes).toEqual(["msg_first", "DELETE"])
  expect(errors).toEqual([])
})

test("Undo leaves focus on the control selected while the request was pending", async ({ page }) => {
  const { errors } = await setupSession(page, undefined, [message])
  const pending = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route("**/api/session/ses_0/revert/stage", async (route) => {
    pending.resolve()
    await release.promise
    await route.fulfill({ json: { data: { messageID: message.id } } })
  })
  const input = editor(page)
  const recent = page.getByRole("button", { name: "Recent sessions", exact: true })
  await input.fill("/undo")
  await expect(page.getByRole("option", { name: /^\/undo / })).toBeVisible()
  await input.press("Enter")
  await pending.promise
  await recent.focus()
  release.resolve()
  await expect(input).toHaveText("First prompt")
  await expect(page.getByRole("button", { name: "Redo", exact: true })).toBeEnabled()
  await expect(recent).toBeFocused()
  expect(errors).toEqual([])
})

test("New session checks for attachments before retiring the active session and waits for first send", async ({
  page,
}) => {
  const { errors } = await setupSession(page, undefined, [message])
  const writes: string[] = []
  page.on("request", (request) => {
    if (request.method() !== "GET") writes.push(new URL(request.url()).pathname)
  })
  const input = editor(page)
  await input.fill("/new")
  await page.locator('input[type="file"]').setInputFiles({
    name: "keep.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("keep"),
  })
  const file = page.getByText("keep.txt", { exact: true })
  await expect(file).toBeVisible()
  await send(page).click()
  const confirm = page.getByRole("dialog", { name: "New session" })
  await confirm.getByRole("button", { name: "Cancel" }).click()
  await expect(input).toHaveText("/new")
  await expect(file).toBeVisible()
  await send(page).click()
  await confirm.getByRole("button", { name: "New session" }).click()
  await expect(page.locator("header")).toContainText("0/9")
  await expect(page.getByRole("button", { name: "Options for First" })).toHaveCount(0)
  await expect(input).toHaveText("")
  await expect(input).toBeFocused()
  await expect(file).toHaveCount(0)
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("retiring the selected session cancels an open draft replacement", async ({ page }) => {
  const { emitEvents, errors } = await setupSession(
    page,
    [{ type: "session.deleted", data: { sessionID: "ses_0" } }],
    [message],
  )
  await editor(page).fill("My unsent draft")
  await openCommands(page)
  await page.getByRole("option", { name: /^\/undo / }).click()
  const confirm = page.getByRole("dialog", { name: "Undo" })
  await expect(confirm).toBeVisible()
  emitEvents()
  await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
  await expect(confirm).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled()
  expect(errors).toEqual([])
})

test("unavailable commands and failed history changes leave the trigger in the composer", async ({ page }) => {
  const { errors } = await setupSession(page, undefined, [message])
  const writes: string[] = []
  await page.route("**/api/session/ses_0/**", (route) => {
    if (route.request().method() === "GET") return route.fallback()
    writes.push(new URL(route.request().url()).pathname)
    return route.fulfill({ status: 400, json: { message: "Unable to rewind" } })
  })
  const input = editor(page)
  await input.fill("/redo")
  await expect(page.getByRole("status").filter({ hasText: "/redo is unavailable" })).toBeVisible()
  await send(page).click()
  await expect(input).toHaveText("/redo")
  await input.fill("/undo argument")
  await send(page).click()
  await expect(page.getByText(/\/undo does not take arguments/)).toBeVisible()
  await expect(input).toHaveText("/undo argument")
  expect(writes).toEqual([])
  await input.fill("/undo")
  await send(page).click()
  await expect.poll(() => writes).toEqual(["/api/session/ses_0/revert/stage"])
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeEnabled()
  await expect(input).toHaveText("/undo")
  expect(errors).toEqual([])
})

test("deployed commands keep their names and arguments even when a local action is unavailable", async ({ page }) => {
  const names = ["new", "undo", "redo", "model"]
  const commands: unknown[] = []
  const { errors } = await setupSession(page, undefined, [message], {
    async beforeOpen() {
      await page.route("**/api/command?**", (route) =>
        route.fulfill({
          json: {
            location: { directory: "C:\\Work\\Agent" },
            data: names.map((name) => ({ name, description: "Server " + name })),
          },
        }),
      )
      await page.route("**/api/session/ses_0/agent", (route) => route.fulfill({ status: 204 }))
      await page.route("**/api/session/ses_0/command", (route) => {
        commands.push(route.request().postDataJSON())
        return route.fulfill({ status: 204 })
      })
    },
  })
  const input = editor(page)
  await input.fill("/")
  for (const name of names)
    await expect(page.getByRole("option", { name: "/" + name + " Server " + name, exact: true })).toBeVisible()
  await input.fill("/redo server arguments")
  await send(page).click()
  await expect.poll(() => commands).toMatchObject([{ name: "redo", text: "server arguments" }])
  expect(errors).toEqual([])
})
