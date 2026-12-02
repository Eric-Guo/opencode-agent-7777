import type { SessionMessageInfo } from "@opencode/client/promise"
import { expect, test } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

const user = (n: number): SessionMessageInfo => ({
  type: "user",
  id: "msg_" + String(n).padStart(3, "0"),
  text: "Child prompt " + n,
  time: { created: n },
})
const notice = (id: string, n: number): SessionMessageInfo => ({
  type: "synthetic",
  id: "result_" + n,
  description: "Result from " + id,
  text: "Done",
  time: { created: n },
  metadata: { source: "subagent", agent: "explore", state: "completed", childID: id },
})
const task: SessionMessageInfo = {
  type: "assistant",
  id: "assistant",
  agent: "7777",
  model: { providerID: "fixture", id: "model" },
  time: { created: 2, completed: 3 },
  content: [
    {
      type: "tool",
      name: "subagent",
      id: "call",
      time: { created: 2, completed: 3 },
      state: {
        status: "completed",
        input: { agent: "explore", description: "Inspect the implementation" },
        metadata: { sessionID: "ses_child" },
        content: [{ type: "text", text: "Done" }],
      },
    },
  ],
}

test("opens a subagent task and nested result while preserving the parent draft, focus and nine-dialog window", async ({
  page,
}) => {
  const { sessions, writes, errors } = await setupSession(page, undefined, [user(1), task])
  const pages: (string | null)[] = []
  for (const [id, parentID] of [
    ["ses_child", "ses_0"],
    ["ses_nested", "ses_child"],
  ]) {
    await page.route("**/api/session/" + id, (route) =>
      route.fulfill({ json: { data: { ...sessions[0], id, parentID, title: id } } }),
    )
    await page.route(
      (url) => url.pathname === "/api/session/" + id + "/message",
      (route) => {
        const cursor = new URL(route.request().url()).searchParams.get("cursor")
        if (id === "ses_nested") return route.fulfill({ json: { data: [user(80)], cursor: {} } })
        pages.push(cursor)
        return route.fulfill({
          json: cursor
            ? { data: Array.from({ length: 7 }, (_, i) => user(7 - i)), cursor: {} }
            : {
                data: [notice("ses_nested", 14), ...Array.from({ length: 5 }, (_, i) => user(12 - i))],
                cursor: { next: "older" },
              },
        })
      },
    )
  }
  const draft = page.getByRole("textbox", { name: "Message", exact: true })
  await draft.fill("Keep my draft")
  await page.getByRole("button", { name: /Used 1 Agent/ }).click()
  const opener = page.getByRole("button", { name: /Inspect the implementation/ })
  await opener.focus()
  await opener.press("Enter")
  const viewer = page.getByRole("dialog", { name: "Subagent transcript" }).last()
  await expect(viewer.getByText("Child prompt 4", { exact: true })).toBeVisible()
  await expect(viewer.getByText("Child prompt 3", { exact: true })).toHaveCount(0)
  expect(pages).toEqual([null, "older"])
  const nested = viewer.getByRole("link", { name: /Result from ses_nested/ })
  await nested.click()
  await expect(viewer.getByText("Child prompt 80")).toBeVisible()
  await viewer.getByRole("button", { name: "Close", exact: true }).click()
  await expect(nested).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(opener).toBeFocused()
  await expect(draft).toHaveText("Keep my draft")
  await expect(page.getByRole("button", { name: "Jump to message (1/9)" })).toBeVisible()
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("retries failed reads locally and declines an unrelated or missing child", async ({ page }) => {
  const { sessions, errors } = await setupSession(page, undefined, [user(1), notice("ses_child", 2)])
  let attempt = 0
  let historyReads = 0
  await page.route("**/api/session/ses_child", (route) => {
    attempt++
    if (attempt === 1) return route.fulfill({ status: 503, json: { message: "temporarily unavailable" } })
    if (attempt === 3)
      return route.fulfill({
        status: 404,
        json: { _tag: "SessionNotFoundError", sessionID: "ses_child", message: "gone" },
      })
    return route.fulfill({ json: { data: { ...sessions[0], id: "ses_child", parentID: "different" } } })
  })
  await page.route(
    (url) => url.pathname === "/api/session/ses_child/message",
    (route) => {
      historyReads++
      return route.fulfill({ json: { data: [], cursor: {} } })
    },
  )
  const opener = page.getByRole("link", { name: /Result from ses_child/ })
  await opener.click()
  const viewer = page.getByRole("dialog", { name: "Subagent transcript" })
  await viewer.getByRole("button", { name: "Retry" }).click()
  await expect(viewer.getByText("This subagent session is unavailable.")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(opener).toBeFocused()
  await opener.press("Space")
  await expect(viewer.getByText("This subagent session is unavailable.")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(opener).toBeFocused()
  expect(attempt).toBe(3)
  expect(historyReads).toBe(0)
  expect(errors).toEqual([])
})

test("streams child output and handles deletion inside the viewer", async ({ page }) => {
  const { sessions, errors } = await setupSession(page, undefined, [user(1), notice("ses_child", 2)])
  const child = { ...sessions[0], id: "ses_child", parentID: "ses_0", title: "Running child" }
  await page.route("**/api/session/ses_child", (route) => route.fulfill({ json: { data: child } }))
  await page.route(
    (url) => url.pathname === "/api/session/ses_child/message",
    (route) => route.fulfill({ json: { data: [user(2)], cursor: {} } }),
  )
  const output = Promise.withResolvers<void>()
  const deletion = Promise.withResolvers<void>()
  let streams = 0
  await page.route("**/api/event", async (route) => {
    const index = streams++
    if (index > 1) return route.fulfill({ contentType: "text/event-stream", body: ": connected\n\n" })
    await (index === 0 ? output : deletion).promise
    const event = (type: string, data: object, seq: number) =>
      "data: " +
      JSON.stringify({
        id: "evt_child_" + seq,
        type,
        data: { sessionID: child.id, ...data },
        created: 10 + seq,
        location: child.location,
        durable: { aggregateID: child.id, seq, version: 2 },
      }) +
      "\n\n"
    const body =
      index === 0
        ? event(
            "session.step.started",
            {
              assistantMessageID: "answer",
              started: 11,
              agent: "explore",
              model: { id: "model", providerID: "fixture" },
            },
            1,
          ) +
          event("session.text.started", { assistantMessageID: "answer", ordinal: 0 }, 2) +
          event("session.text.delta", { assistantMessageID: "answer", ordinal: 0, delta: "Live child answer" }, 3) +
          event("session.renamed", { title: "New child title" }, 4)
        : event("session.deleted", {}, 5)
    return route.fulfill({ contentType: "text/event-stream", body })
  })
  const opener = page.getByRole("link", { name: /Result from ses_child/ })
  await opener.click()
  const viewer = page.getByRole("dialog", { name: "Subagent transcript" })
  await expect(viewer.getByText("Child prompt 2")).toBeVisible()
  await viewer.getByRole("button", { name: "Find in conversation" }).click()
  const search = viewer.getByRole("searchbox", { name: "Find in conversation" })
  await search.fill("child")
  await expect(viewer.getByText("1/1", { exact: true })).toBeVisible()
  output.resolve()
  await expect(viewer.getByText("Live child answer")).toBeVisible()
  await expect(viewer.getByText("New child title")).toBeVisible()
  await expect(viewer.getByText("1/2", { exact: true })).toBeVisible()
  await expect(search).toBeFocused()
  deletion.resolve()
  await expect(viewer.getByText("This subagent session is unavailable.")).toBeVisible()
  await expect(search).toHaveCount(0)
  await expect(viewer.getByText("Live child answer")).toHaveCount(0)
  await viewer.getByRole("button", { name: "Close" }).click()
  await expect(opener).toBeFocused()
  await expect(page.getByRole("tabpanel", { name: "Conversation" })).not.toContainText("Live child answer")
  expect(errors).toEqual([])
})

test("closing a loading transcript retires its read before reopening", async ({ page }) => {
  const { sessions, errors } = await setupSession(page, undefined, [user(1), notice("ses_child", 2)])
  let reads = 0
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const finished = Promise.withResolvers<void>()
  await page.route("**/api/session/ses_child", (route) =>
    route.fulfill({ json: { data: { ...sessions[0], id: "ses_child", parentID: "ses_0" } } }),
  )
  await page.route(
    (url) => url.pathname === "/api/session/ses_child/message",
    async (route) => {
      if (++reads > 1) return route.fulfill({ json: { data: [user(8)], cursor: {} } })
      started.resolve()
      await release.promise
      try {
        await route.fulfill({ json: { data: [user(7)], cursor: {} } })
      } finally {
        finished.resolve()
      }
    },
  )
  const opener = page.getByRole("link", { name: /Result from ses_child/ })
  const viewer = page.getByRole("dialog", { name: "Subagent transcript" })
  await opener.click()
  await started.promise
  await viewer.getByRole("button", { name: "Close" }).click()
  await expect(opener).toBeFocused()
  await opener.press("Enter")
  await expect(viewer.getByText("Child prompt 8")).toBeVisible()
  release.resolve()
  await finished.promise
  await expect(viewer.getByText("Child prompt 7")).toHaveCount(0)
  await expect(viewer.getByText("Child prompt 8")).toBeVisible()
  expect(errors).toEqual([])
})
