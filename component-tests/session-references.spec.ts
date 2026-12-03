import type { SessionMessageInfo } from "@opencode/client/promise"
import { expect, test, type Page } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

const older = "ses_" + "a".repeat(26)
const nested = "ses_" + "b".repeat(26)
const elsewhere = "ses_" + "c".repeat(26)
const user = (text: string): SessionMessageInfo => ({ type: "user", id: "question", text, time: { created: 1 } })
const answer = (text: string): SessionMessageInfo => ({
  type: "assistant",
  id: "answer",
  agent: "7777",
  model: { id: "test", providerID: "test" },
  content: [{ type: "text", text }],
  time: { created: 2, completed: 3 },
})

async function references(page: Page, text: string) {
  const history: SessionMessageInfo[] = []
  const fixture = await setupSession(page, undefined, history)
  history.push(user(older), answer(text))
  const record = { ...fixture.sessions[1], id: older, title: "Previous discussion" }
  return { ...fixture, record }
}

test("opens older references from both message types and returns from nested transcripts to the parent draft", async ({
  page,
}) => {
  const { record, writes, errors } = await references(page, "See @session:" + older + " for details.")
  let reads = 0
  let historyReads = 0
  await page.route("**/api/session/" + older, (route) => {
    reads++
    return route.fulfill({ json: { data: record } })
  })
  await page.route(
    (url) => url.pathname === "/api/session/" + older + "/message",
    (route) => {
      historyReads++
      return route.fulfill({ json: { data: [user("Read " + nested)], cursor: {} } })
    },
  )
  await page.route("**/api/session/" + nested, (route) =>
    route.fulfill({ json: { data: { ...record, id: nested, title: "Nested reference" } } }),
  )
  await page.route(
    (url) => url.pathname === "/api/session/" + nested + "/message",
    (route) => route.fulfill({ json: { data: [user("Return to " + older)], cursor: {} } }),
  )
  await page.reload()
  const links = page.getByRole("button", { name: "@Previous discussion", exact: true })
  await expect(links).toHaveCount(2)
  expect(reads).toBe(1)
  expect(historyReads).toBe(0)
  const draft = page.getByRole("textbox", { name: "Message", exact: true })
  await draft.fill("Keep this draft")
  await links.last().press("Enter")
  const viewer = page.getByRole("dialog", { name: "Session transcript", exact: true }).last()
  const next = viewer.getByRole("button", { name: "@Nested reference" })
  await next.click()
  await expect(viewer.getByText("Return to", { exact: false }).first()).toBeVisible()
  await expect(viewer.getByText(older, { exact: true })).toBeVisible()
  await expect(viewer.getByRole("button", { name: "@Previous discussion" })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(next).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(links.last()).toBeFocused()
  expect(reads).toBe(2)
  expect(historyReads).toBe(1)
  await links.first().press("Enter")
  await expect(next).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(links.first()).toBeFocused()
  await expect(draft).toHaveText("Keep this draft")
  await expect(page.getByRole("button", { name: "Jump to message (1/9)" })).toBeVisible()
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("copies and quotes the original reference even when selection ends inside its title", async ({ page }) => {
  const { record } = await references(page, "See @session:" + older + " for details.")
  await page.route("**/api/session/" + older, (route) => route.fulfill({ json: { data: record } }))
  await page.reload()
  const paragraph = page.locator('[data-slot="text-part-body"] p')
  const link = paragraph.getByRole("button", { name: "@Previous discussion" })
  await expect(link).toBeVisible()
  await paragraph.evaluate((p) => {
    const range = document.createRange()
    range.setStart(p.firstChild!, 0)
    range.setEnd(p.querySelector("button")!.firstChild!, 6)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  const quoted = "See @session:" + older
  const copied = await paragraph.evaluate((p) => {
    const clipboardData = new DataTransfer()
    p.dispatchEvent(new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }))
    return clipboardData.getData("text/plain")
  })
  expect(copied).toBe(quoted)
  await page.getByRole("button", { name: "Quote in follow-up" }).click()
  await expect(page.locator('[data-slot="composer-attachments"]')).toContainText(quoted)
})

test("rejects other directories at discovery and again before opening history", async ({ page }) => {
  const archived = "ses_" + "d".repeat(26)
  const mismatch = "ses_" + "e".repeat(26)
  const { record } = await references(page, [elsewhere, archived, mismatch].join(" and "))
  let opens = 0
  let historyReads = 0
  await page.route("**/api/session/" + older, (route) =>
    route.fulfill({ json: { data: ++opens === 1 ? record : { ...record, location: { directory: "/elsewhere" } } } }),
  )
  await page.route("**/api/session/" + elsewhere, (route) =>
    route.fulfill({
      json: { data: { ...record, id: elsewhere, title: "Outside", location: { directory: "/elsewhere" } } },
    }),
  )
  await page.route(
    (url) => url.pathname === "/api/session/" + older + "/message",
    (route) => {
      historyReads++
      return route.fulfill({ json: { data: [], cursor: {} } })
    },
  )
  await page.route("**/api/session/" + archived, (route) =>
    route.fulfill({
      json: {
        data: { ...record, id: archived, title: "Archived", time: { ...record.time, archived: 12 } },
      },
    }),
  )
  await page.route("**/api/session/" + mismatch, (route) =>
    route.fulfill({ json: { data: { ...record, title: "Wrong ID" } } }),
  )
  const ineligible = [elsewhere, archived, mismatch].map((id) =>
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/session/" + id),
  )
  await page.reload()
  await Promise.all(ineligible)
  for (const id of [elsewhere, archived, mismatch]) await expect(page.getByText(id, { exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: /^@(Outside|Archived|Wrong ID)$/ })).toHaveCount(0)
  await page.getByRole("button", { name: "@Previous discussion" }).click()
  await expect(page.getByRole("dialog").getByText("This session is unavailable.")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("button", { name: "@Previous discussion" })).toHaveCount(0)
  expect(historyReads).toBe(0)
})

test("a rename updates resolved links and deletion wins over a pending title lookup", async ({ page }) => {
  const { record, errors } = await references(page, nested)
  const pending = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route("**/api/session/" + older, (route) => route.fulfill({ json: { data: record } }))
  await page.route("**/api/session/" + nested, async (route) => {
    pending.resolve()
    await release.promise
    return route.fulfill({ json: { data: { ...record, id: nested, title: "Deleted discussion" } } })
  })
  await page.reload()
  await pending.promise
  await expect(page.getByRole("button", { name: "@Previous discussion" })).toBeVisible()
  await page.route(
    "**/api/event",
    async (route) => {
      const events = [
        { type: "session.deleted", data: { sessionID: nested } },
        { type: "session.renamed", data: { sessionID: older, title: "Updated discussion" } },
      ].map(
        (event, index) =>
          "data: " +
          JSON.stringify({
            ...event,
            id: "evt_reference_" + index,
            created: 10 + index,
            location: record.location,
            durable: { aggregateID: event.data.sessionID, seq: index + 1, version: 1 },
          }) +
          "\n\n",
      )
      return route.fulfill({ contentType: "text/event-stream", body: events.join("") })
    },
    { times: 1 },
  )
  await expect(page.getByRole("button", { name: "@Updated discussion" })).toBeVisible()
  const completed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/session/" + nested)
  release.resolve()
  await (await completed).finished()
  await page.getByRole("button", { name: "@Updated discussion" }).click()
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Session transcript" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByText(nested, { exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "@Deleted discussion" })).toHaveCount(0)
  expect(errors).toEqual([])
})
