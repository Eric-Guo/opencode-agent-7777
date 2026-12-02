import type { SessionMessageInfo } from "@opencode/client/promise"
import { expect, test, type Page } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

const location = { directory: "C:\\Work\\Agent" }
const config = [{ type: "document", info: { experimental: { todo: true } } }]
const model = { id: "fixture", providerID: "fixture" }
const prompt = { type: "user", id: "msg_0", text: "Run the checks", time: { created: 1 } } satisfies SessionMessageInfo

function history(): SessionMessageInfo[] {
  const todos = [
    ...Array.from({ length: 14 }, (_, index) => ({ content: `Task ${index + 1}`, status: "completed" })),
    { content: "Skip migration", status: "cancelled" },
    { content: "Run tests", status: "in_progress" },
    { content: "Review results", status: "in_progress" },
    { content: "Save changes", status: "pending" },
  ]
  return [
    prompt,
    {
      id: "msg_1",
      type: "assistant",
      agent: "7777",
      model,
      time: { created: 2, completed: 6 },
      content: [
        {
          type: "tool",
          id: "call",
          name: "todowrite",
          time: { created: 3, completed: 4 },
          state: { status: "completed", input: { todos }, content: [{ type: "text", text: "Updated" }] },
        },
      ],
    },
  ]
}

const running = (page: Page) =>
  page.route("**/api/session/active", (route) => route.fulfill({ json: { data: { ses_0: { type: "running" } } } }))

function event(type: string, seq: number, data: object) {
  return (
    "data: " +
    JSON.stringify({
      id: "evt_" + seq,
      created: 10 + seq,
      type,
      location,
      durable: { aggregateID: "ses_0", seq, version: type === "session.tool.success" ? 2 : 1 },
      data: { sessionID: "ses_0", ...data },
    }) +
    "\n\n"
  )
}

test("a working plan updates in place, scrolls to the active task and retires on idle without editing the draft", async ({
  page,
}) => {
  const reads: string[] = []
  const update = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const { errors, writes } = await setupSession(page, undefined, history(), {
    async beforeOpen() {
      await running(page)
      await page.route("**/api/config?*", (route) => {
        reads.push(new URL(route.request().url()).searchParams.get("location[directory]")!)
        return route.fulfill({ json: config })
      })
      let stream = 0
      await page.route("**/api/event", async (route) => {
        const index = stream++
        await (index === 0 ? update : finish).promise
        const target = { assistantMessageID: "msg_2" }
        const tool = { ...target, id: "call_2" }
        const todos = [{ content: "Inspect output", status: "pending" }]
        const body =
          index === 0
            ? event("session.step.started", 1, { ...target, agent: "7777", model, started: 11 }) +
              event("session.tool.input.started", 2, { ...tool, name: "todowrite" }) +
              event("session.tool.called", 3, { ...tool, input: { todos }, executed: true }) +
              event("session.tool.success", 4, { ...tool, content: [{ type: "text", text: "Saved" }], executed: true })
            : event("session.execution.succeeded", 5, {})
        return route.fulfill({ contentType: "text/event-stream", body })
      })
    },
  })
  try {
    const editor = page.getByRole("textbox", { name: "Message", exact: true })
    await editor.fill("Keep this draft")
    const pill = page.locator('[data-component="session-todo-pill"] button')
    await expect(pill).toHaveAccessibleName(/14 of 18 tasks completed.*Run tests.*1 more in progress/)
    await expect(pill).toContainText("+1")
    await page.setViewportSize({ width: 360, height: 710 })
    await pill.press("Enter")
    const panel = page.getByRole("dialog", { name: "14 of 18 tasks completed" })
    await expect(panel).toBeVisible()
    await expect(panel.getByRole("listitem")).toHaveCount(18)
    await expect(panel.getByText("Run tests", { exact: true })).toBeInViewport()
    await expect(panel.getByText("Skip migration", { exact: true })).toHaveCSS("text-decoration-line", "line-through")
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.keyboard.press("Escape")
    await expect(pill).toBeFocused()
    await pill.click()
    await expect(panel).toBeVisible()
    update.resolve()
    await expect(page.getByRole("dialog", { name: "0 of 1 task completed" })).toContainText("Inspect output")
    await expect(pill).toContainText("Inspect output")
    expect(reads).toEqual([location.directory])
    finish.resolve()
    await expect(pill).toHaveCount(0)
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(editor).toHaveText("Keep this draft")
    await expect(editor).toBeFocused()
    expect(writes).toEqual([])
    expect(errors).toEqual([])
  } finally {
    update.resolve()
    finish.resolve()
  }
})

test("idle sessions and working sessions without a plan skip configuration reads", async ({ page }) => {
  const requests: string[] = []
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/config") requests.push(request.url())
  })
  const { errors } = await setupSession(page, undefined, history())
  const pill = page.locator('[data-component="session-todo-pill"]')
  await expect(page.getByText(prompt.text, { exact: true })).toBeVisible()
  await expect(pill).toHaveCount(0)
  await running(page)
  await page.route("**/api/session/ses_0/message?*", (route) => route.fulfill({ json: { data: [prompt], cursor: {} } }))
  await page.reload()
  await expect(page.locator('[data-slot="session-header"]').getByText(/^Working ·/)).toBeVisible()
  await expect(page.getByText(prompt.text, { exact: true })).toBeVisible()
  await expect(pill).toHaveCount(0)
  expect(requests).toEqual([])
  expect(errors).toEqual([])
})

test("disabled and unavailable configuration hide old plans and a directory update can enable them", async ({
  page,
}) => {
  const updates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let reads = 0
  const { errors } = await setupSession(page, undefined, history(), {
    async beforeOpen() {
      await running(page)
      await page.route("**/api/config?*", (route) => {
        reads++
        if (reads === 1) return route.fulfill({ status: 404 })
        if (reads === 2) return route.fulfill({ json: [...config, { type: "document", info: { experimental: {} } }] })
        return route.fulfill({ json: config })
      })
      let stream = 0
      await page.route("**/api/event", async (route) => {
        const index = stream++
        await updates[index]?.promise
        const event = { id: "cfg_" + index, type: "config.updated", location, created: 10 + index, data: {} }
        return route.fulfill({ contentType: "text/event-stream", body: "data: " + JSON.stringify(event) + "\n\n" })
      })
    },
  })
  try {
    const pill = page.locator('[data-component="session-todo-pill"]')
    await expect.poll(() => reads).toBe(1)
    await expect(pill).toHaveCount(0)
    updates[0].resolve()
    await expect.poll(() => reads).toBe(2)
    await expect(pill).toHaveCount(0)
    await page.getByRole("button", { name: /Switch language to/ }).click()
    updates[1].resolve()
    await expect(pill.getByRole("button")).toHaveAccessibleName(/已完成 14\/18 项任务.*Run tests.*另有 1 项正在进行/)
    expect(errors).toEqual([])
  } finally {
    for (const update of updates) update.resolve()
  }
})

test("changing sessions cancels a pending flag read without blocking the new composer", async ({ page }) => {
  const release = Promise.withResolvers<void>()
  const configRequest = (request: { url: () => string }) => new URL(request.url()).pathname === "/api/config"
  const requested = page.waitForRequest(configRequest)
  const cancelled = page.waitForEvent("requestfailed", configRequest)
  const { errors } = await setupSession(page, undefined, history(), {
    async beforeOpen() {
      await running(page)
      await page.route("**/api/config?*", async (route) => {
        await release.promise
        await route.fulfill({ json: config })
      })
    },
  })
  try {
    await requested
    const editor = page.getByRole("textbox", { name: "Message", exact: true })
    await editor.fill("Draft for First")
    await page.getByRole("button", { name: "Recent sessions" }).click()
    await page.getByRole("option").filter({ hasText: "Second" }).click()
    await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
    await editor.fill("Draft for Second")
    await cancelled
    release.resolve()
    await expect(editor).toBeFocused()
    await expect(editor).toHaveText("Draft for Second")
    await expect(page.locator('[data-component="session-todo-pill"]')).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    release.resolve()
  }
})
