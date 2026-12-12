import type { SessionInboxCompaction, SessionMessageInfo } from "@opencode/client/promise"
import { expect, test, type Page } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

const prompt = {
  id: "msg_prompt",
  type: "user",
  text: "Earlier question",
  time: { created: 1 },
} satisfies SessionMessageInfo
const admission = (id: string): SessionInboxCompaction => ({
  id,
  sessionID: "ses_0",
  delivery: "steer",
  type: "compaction",
  payload: {},
  time: { created: 30 },
})
const editor = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true })
const send = (page: Page) => page.getByRole("button", { name: /^(Send|Steer)$/ })

async function enterCompact(page: Page) {
  const input = editor(page)
  await input.focus()
  await input.press("ControlOrMeta+A")
  await page.keyboard.insertText("/compact")
  await expect(input).toHaveText("/compact")
  await send(page).click()
}

test("the command menu submits one compaction during an ordinary turn and does not touch the draft or history", async ({
  page,
}) => {
  const release = Promise.withResolvers<void>()
  const writes: { path: string; body?: unknown }[] = []
  let pending: SessionInboxCompaction[] = []
  const { errors } = await setupSession(page, undefined, [prompt], {
    async beforeOpen() {
      await page.route("**/api/session/active", (route) => route.fulfill({ json: { data: { ses_0: true } } }))
      await page.route("**/api/session/ses_0/**", async (route) => {
        const request = route.request()
        const path = new URL(request.url()).pathname
        if (path.endsWith("/inbox") && request.method() === "GET") return route.fulfill({ json: { data: pending } })
        if (request.method() === "GET") return route.fallback()
        const body = request.postDataJSON()
        writes.push({ path, body })
        if (!path.endsWith("/compact")) return route.fulfill({ status: 204 })
        await release.promise
        pending = [admission(body.id)]
        await route.fulfill({ json: { data: pending[0] } })
      })
    },
  })
  const oldHistory = await page.evaluate(() => localStorage.getItem("opencode.7777.prompt.history"))
  await editor(page).fill("Keep the draft")
  await page.getByRole("button", { name: "Add images and files" }).click()
  await page.getByRole("menuitem", { name: /Commands/ }).click()
  await page.getByRole("option", { name: /^\/compact / }).click()
  try {
    await expect.poll(() => writes).toEqual([{ path: "/api/session/ses_0/compact", body: { id: expect.any(String) } }])
    await expect(editor(page)).toHaveText("Keep the draft")
    await expect(editor(page)).toBeFocused()
    await enterCompact(page)
    await expect(page.getByText("A compaction is already in progress.", { exact: true })).toBeVisible()
    await expect(editor(page)).toHaveText("/compact")
    expect(await page.evaluate(() => localStorage.getItem("opencode.7777.prompt.history"))).toBe(oldHistory)
    expect(writes).toHaveLength(1)
    expect(errors).toEqual([])
  } finally {
    release.resolve()
  }
})

test("a waiting steer cannot satisfy the delivered-prompt guard for compact", async ({ page }) => {
  const writes: string[] = []
  const { errors } = await setupSession(page, undefined, [], {
    async beforeOpen() {
      await page.route("**/api/session/ses_0/**", (route) => {
        if (new URL(route.request().url()).pathname.endsWith("/inbox") && route.request().method() === "GET") {
          return route.fulfill({
            json: {
              data: [
                {
                  id: "msg_waiting",
                  sessionID: "ses_0",
                  type: "user",
                  delivery: "steer",
                  payload: { text: "Still waiting for delivery" },
                  time: { created: 2 },
                },
              ],
            },
          })
        }
        if (route.request().method() === "GET") return route.fallback()
        writes.push(new URL(route.request().url()).pathname)
        return route.fulfill({ status: 204 })
      })
    },
  })
  await expect(page.getByText("Still waiting for delivery", { exact: true })).toBeVisible()
  await enterCompact(page)
  await expect(
    page.getByText("Compaction needs a ready session with a delivered prompt.", { exact: true }),
  ).toBeVisible()
  await expect(editor(page)).toHaveText("/compact")
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("a staged revert keeps the compact trigger and the existing history intact", async ({ page }) => {
  const laterPrompt = { ...prompt, id: "msg_reverted", text: "Undone question", time: { created: 2 } }
  const { sessions, errors } = await setupSession(page, undefined, [prompt, laterPrompt])
  const writes: string[] = []
  await page.route("**/api/session/ses_0/**", (route) => {
    if (route.request().method() === "GET") return route.fallback()
    writes.push(new URL(route.request().url()).pathname)
    return route.fulfill({ status: 204 })
  })
  await page.route("**/api/session/ses_0", (route) =>
    route.fulfill({ json: { data: { ...sessions[0], revert: { messageID: laterPrompt.id } } } }),
  )
  await page.reload()
  await expect(page.getByText(prompt.text, { exact: true })).toBeVisible()
  await editor(page).fill("/compact")
  await expect(page.getByRole("option", { name: /^\/compact / })).toHaveCount(0)
  await expect(page.getByRole("status").filter({ hasText: "Redo all undone messages" })).toBeVisible()
  await editor(page).press("Enter")
  await expect(
    page.getByText("Redo all undone messages before compacting this session.", { exact: true }),
  ).toBeVisible()
  await expect(editor(page)).toHaveText("/compact")
  await expect(page.getByText(laterPrompt.text, { exact: true })).toHaveCount(0)
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("a queued prompt containing the trigger stays literal when its edit is saved", async ({ page }) => {
  const writes: string[] = []
  const { errors } = await setupSession(page, undefined, [prompt], {
    async beforeOpen() {
      await page.route("**/api/session/ses_0/**", (route) => {
        const request = route.request()
        const path = new URL(request.url()).pathname
        if (path.endsWith("/inbox") && request.method() === "GET") {
          return route.fulfill({
            json: {
              data: [
                {
                  id: "msg_queued",
                  sessionID: "ses_0",
                  type: "user",
                  delivery: "queue",
                  payload: { text: "/compact" },
                  time: { created: 2 },
                },
              ],
            },
          })
        }
        if (request.method() === "GET") return route.fallback()
        writes.push(path)
        return route.fulfill({ status: 204 })
      })
    },
  })
  await editor(page).fill("Unsent draft")
  const edit = page.getByRole("button", { name: "Edit queued prompt /compact", exact: true })
  await edit.click()
  await expect(editor(page)).toHaveText("/compact")
  await editor(page).press("Enter")
  await expect(editor(page)).toHaveText("Unsent draft")
  await expect(edit).toHaveAttribute("aria-pressed", "false")
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("an unknown response reconciles the inbox and offers an explicit retry after a missing admission", async ({
  page,
}) => {
  let requests = 0
  let readsAfterFailure = 0
  const { errors } = await setupSession(page, undefined, [prompt], {
    async beforeOpen() {
      await page.route("**/api/session/ses_0/inbox", (route) => {
        if (requests) readsAfterFailure++
        return route.fulfill({ json: { data: [] } })
      })
      await page.route("**/api/session/ses_0/compact", (route) => {
        requests++
        return route.abort("failed")
      })
    },
  })
  await expect(page.getByText(prompt.text, { exact: true })).toBeVisible()
  await editor(page).fill("/compact")
  await expect(page.getByRole("option", { name: /^\/compact / })).toBeVisible()
  await editor(page).press("Enter")
  await expect(editor(page)).toHaveText("")
  await expect(page.getByText("Could not compact session", { exact: true })).toBeVisible()
  expect(readsAfterFailure).toBeGreaterThan(0)
  expect(requests).toBe(1)
  await enterCompact(page)
  await expect.poll(() => requests).toBe(2)
  expect(errors).toEqual([])
})

test("an inbox admission recovered after transport loss still blocks a duplicate", async ({ page }) => {
  const writes: string[] = []
  const { errors } = await setupSession(page, undefined, [prompt], {
    async beforeOpen() {
      await page.route("**/api/session/ses_0/inbox", (route) =>
        route.fulfill({ json: { data: writes.length ? [admission(writes[0])] : [] } }),
      )
      await page.route("**/api/session/ses_0/compact", (route) => {
        writes.push(route.request().postDataJSON().id)
        return route.abort("failed")
      })
    },
  })
  await expect(page.getByText(prompt.text, { exact: true })).toBeVisible()
  await enterCompact(page)
  await expect.poll(() => writes.length).toBe(1)
  await enterCompact(page)
  await expect(page.getByText("A compaction is already in progress.", { exact: true })).toBeVisible()
  await expect(page.getByText("Could not compact session", { exact: true })).toHaveCount(0)
  await expect(editor(page)).toHaveText("/compact")
  expect(writes).toHaveLength(1)
  expect(errors).toEqual([])
})

test("a late compact failure does not overwrite the next session's draft or show an error", async ({ page }) => {
  const requested = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<void>()
  const { emitEvents, errors } = await setupSession(
    page,
    [{ type: "session.deleted", data: { sessionID: "ses_0" } }],
    [prompt],
    {
      async beforeOpen() {
        await page.route("**/api/session/ses_0/compact", async (route) => {
          requested.resolve()
          await reply.promise
          await route.abort("failed")
        })
      },
    },
  )
  try {
    await expect(page.getByText(prompt.text, { exact: true })).toBeVisible()
    await enterCompact(page)
    await requested.promise
    emitEvents()
    await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
    await editor(page).fill("Next session draft")
    reply.resolve()
    await expect(editor(page)).toHaveText("Next session draft")
    await expect(page.getByText("Could not compact session", { exact: true })).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    reply.resolve()
  }
})

test("a deployed compact command receives its arguments and takes priority", async ({ page }) => {
  const commandBodies: unknown[] = []
  let attempts = 0
  const { errors } = await setupSession(page, undefined, [prompt], {
    async beforeOpen() {
      await page.route("**/api/command?**", (route) =>
        route.fulfill({
          json: {
            location: { directory: "C:\\Work\\Agent" },
            data: [{ name: "compact", description: "Server compact" }],
          },
        }),
      )
      await page.route("**/api/session/ses_0/agent", (route) => route.fulfill({ status: 204 }))
      await page.route("**/api/session/ses_0/command", (route) => {
        commandBodies.push(route.request().postDataJSON())
        return route.fulfill({ status: 204 })
      })
      await page.route("**/api/session/ses_0/compact", (route) => {
        attempts++
        return route.fulfill({ status: 400 })
      })
    },
  })
  await editor(page).fill("/compact deployment arguments")
  await send(page).click()
  await expect.poll(() => commandBodies).toMatchObject([{ name: "compact", text: "deployment arguments" }])
  expect(attempts).toBe(0)
  expect(errors).toEqual([])
})
