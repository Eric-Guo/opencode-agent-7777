import type { SessionInboxInfo } from "@opencode/client/promise"
import { expect, test } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

test("a refreshed queue keeps the focused action on its inbox item", async ({ page }) => {
  const { errors } = await setupSession(page)
  const target = {
    id: "msg_target",
    sessionID: "ses_0",
    type: "user",
    delivery: "queue",
    payload: { text: "Original preview" },
    time: { created: 2 },
  } satisfies SessionInboxInfo
  let inbox: SessionInboxInfo[] = [target]
  const writes: string[] = []
  await page.route("**/api/session/ses_0/inbox", (route) => route.fulfill({ json: { data: inbox } }))
  await page.route("**/api/session/ses_0/inbox/*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").pop()
    writes.push(`${route.request().method()} ${id}`)
    inbox = inbox.filter((item) => item.id !== id)
    return route.fulfill({ status: 204 })
  })
  await page.reload()
  const rows = page.locator('[data-component="session-queue-row"]')
  const remove = rows.filter({ hasText: "Original preview" }).getByRole("button", { name: "Remove" })
  await remove.focus()
  const originalButton = await remove.evaluateHandle((button) => button)
  inbox = [
    { ...target, id: "msg_neighbor", time: { created: 1 }, payload: { text: "Neighbor" } },
    {
      ...target,
      payload: {
        text: "Full prompt",
        metadata: { displayText: "Updated preview", comments: [{ type: "quote", text: "Earlier reply" }] },
      },
    },
  ]
  await page.route(
    "**/api/event",
    (route) =>
      route.fulfill({ contentType: "text/event-stream", body: 'data: {"type":"server.connected","data":{}}\n\n' }),
    { times: 1 },
  )
  const updated = rows.filter({ hasText: "Updated preview" })
  await expect(updated).toBeVisible()
  expect(await originalButton.evaluate((button) => button === document.activeElement)).toBe(true)
  await expect(updated).toContainText("1 attachment")
  await page.keyboard.press("Enter")
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText("Neighbor")
  expect(writes).toEqual(["DELETE msg_target"])
  expect(errors).toEqual([])
})

test("a waiting steer moves to the queue, back to the transcript, and can be withdrawn", async ({ page }) => {
  const { errors } = await setupSession(page, undefined, [
    { id: "msg_idle", type: "idle", outcome: "succeeded", time: { created: 10 } },
  ])
  const id = "msg_waiting"
  const text = "Waiting follow-up"
  let item: SessionInboxInfo | undefined = {
    id,
    sessionID: "ses_0",
    type: "user",
    delivery: "steer",
    payload: { text },
    time: { created: 5 },
  }
  const writes: string[] = []
  await page.route("**/api/session/ses_0/inbox", (route) => route.fulfill({ json: { data: item ? [item] : [] } }))
  await page.route("**/api/session/ses_0/inbox/msg_waiting", (route) => {
    const request = route.request()
    if (request.method() === "DELETE") {
      writes.push("DELETE")
      item = undefined
    } else {
      const { delivery } = request.postDataJSON()
      writes.push(`${request.method()} ${delivery}`)
      if (item) item = { ...item, delivery }
    }
    return route.fulfill({ status: 204 })
  })
  await page.reload()
  const row = page.locator(`[data-timeline-row="UserMessage"][data-message-id="${id}"]`)
  const panel = page.locator('[data-component="session-queue-row"]').filter({ hasText: text })
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep this draft")
  await expect(row.getByText("Pending", { exact: true })).toBeVisible()
  await row.locator('[data-slot="user-message-text"]').hover()
  await row.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Move to queue" }).click()
  await expect(panel).toHaveCount(1)
  await expect(row).toHaveCount(0)
  await panel.getByRole("button", { name: "Send", exact: true }).click()
  await expect(row).toHaveCount(1)
  await expect(panel).toHaveCount(0)
  await row.getByRole("button", { name: "More actions" }).press("ArrowDown")
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click()
  await expect(row).toHaveCount(0)
  await expect(panel).toHaveCount(0)
  await expect(editor).toHaveText("Keep this draft")
  expect(writes).toEqual(["PATCH queue", "PATCH steer", "DELETE"])
  expect(errors).toEqual([])
})

test("Send and Undo publish queue receipts while an older inbox read is in flight", async ({ page }) => {
  const { errors } = await setupSession(page)
  let pending: SessionInboxInfo[] = ["Send this", "Restore this"].map((text, index) => ({
    id: "msg_" + index,
    sessionID: "ses_0",
    type: "user",
    delivery: "queue",
    payload: {
      text,
      ...(index === 1
        ? { files: [{ name: "example.json", mime: "text/plain", data: "e30=", source: { type: "inline" as const } }] }
        : {}),
    },
    time: { created: index + 1 },
  }))
  const release = Promise.withResolvers<void>()
  let holdNextRead = false
  let held = false
  await page.route("**/api/session/ses_0/inbox", async (route) => {
    let data = pending
    if (holdNextRead) {
      holdNextRead = false
      held = true
      await release.promise
    } else if (held) {
      data = pending.map((item) =>
        item.type === "user" && item.id === "msg_0" ? { ...item, payload: { text: "Confirmed send" } } : item,
      )
    }
    await route.fulfill({ json: { data } })
  })
  await page.route("**/api/session/ses_0/inbox/msg_0", (route) => {
    expect(route.request().method()).toBe("PATCH")
    expect(route.request().postDataJSON()).toEqual({ delivery: "steer" })
    pending = pending.map((item) => (item.id === "msg_0" ? { ...item, delivery: "steer" } : item))
    holdNextRead = true
    return route.fulfill({ status: 204 })
  })
  await page.route("**/api/session/ses_0/inbox/msg_1", (route) => {
    expect(route.request().method()).toBe("DELETE")
    pending = pending.filter((item) => item.id !== "msg_1")
    return route.fulfill({ status: 204 })
  })
  await page.reload()
  const rows = page.locator('[data-component="session-queue-row"]')
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  const timeline = page.locator('[data-slot="session-message-timeline"]')
  await expect(rows).toHaveCount(2)
  await editor.fill("Keep my draft")
  try {
    await rows.filter({ hasText: "Send this" }).getByRole("button", { name: "Send", exact: true }).click()
    await expect(timeline.getByText("Send this", { exact: true })).toHaveCount(1)
    await expect.poll(() => held).toBe(true)
    await rows.filter({ hasText: "Restore this" }).getByRole("button", { name: "Undo" }).click()
    await expect(rows).toHaveCount(0)
    await expect(editor).toContainText("Restore this")
  } finally {
    release.resolve()
  }
  await expect(timeline.getByText("Confirmed send", { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(0)
  await expect(editor).toHaveText(/Keep my draft\s+Restore this/)
  await expect(timeline.getByText("Send this", { exact: true })).toHaveCount(0)
  await expect(timeline.getByText("Restore this", { exact: true })).toHaveCount(0)
  const file = { name: "example.json", mimeType: 'application/json;profile="a,b"', buffer: Buffer.from("{}") }
  const picker = page.locator('input[type="file"]')
  await picker.setInputFiles(file)
  await expect(page.getByText("This file has already been uploaded", { exact: true })).toBeVisible()
  await expect(page.getByText(file.name, { exact: true })).toHaveCount(1)
  await picker.setInputFiles({ ...file, buffer: Buffer.from('{"edited":true}') })
  await expect(page.getByText(file.name, { exact: true })).toHaveCount(2)
  await picker.setInputFiles({ ...file, name: "copy.json" })
  await expect(page.getByText("copy.json", { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

async function editableQueue(page: Parameters<typeof setupSession>[0]) {
  const { errors } = await setupSession(page)
  let inbox: SessionInboxInfo[] = ["First queued", "Second queued"].map((text, index) => ({
    id: `msg_${index}`,
    sessionID: "ses_0",
    type: "user",
    delivery: "queue",
    payload: { text },
    time: { created: index },
  }))
  const writes: string[] = []
  let reject = false
  let hold: ReturnType<typeof Promise.withResolvers<void>> | undefined
  await page.route("**/api/session/ses_0/inbox", (route) => route.fulfill({ json: { data: inbox } }))
  await page.route("**/api/session/ses_0/inbox/*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1)
    expect(route.request().method()).toBe("DELETE")
    writes.push(`DELETE ${id}`)
    inbox = inbox.filter((item) => item.id !== id)
    return route.fulfill({ status: 204 })
  })
  await page.route("**/api/session/ses_0/message/*", (route) =>
    route.fulfill({
      status: 404,
      json: { _tag: "MessageNotFoundError", message: "Message not found" },
    }),
  )
  await page.route("**/api/session/ses_0/prompt", async (route) => {
    const { id, delivery, resume, ...payload } = route.request().postDataJSON()
    writes.push(`POST ${delivery} ${payload.text}`)
    if (delivery === "queue") expect(resume).toBe(false)
    if (hold) await hold.promise
    if (reject) {
      reject = false
      return route.fulfill({ status: 400, json: { _tag: "InvalidRequestError", message: "Fixture rejected the edit" } })
    }
    const item = { id, sessionID: "ses_0", time: { created: Date.now() }, type: "user", payload, delivery } as const
    inbox.push(item)
    return route.fulfill({ json: { data: item } })
  })
  await page.reload()
  const rows = page.locator('[data-component="session-queue-row"]')
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await expect(rows).toHaveCount(2)
  await expect(editor).toHaveAttribute("contenteditable", "true")
  return {
    errors,
    rows,
    editor,
    writes,
    edit: (text: string) => rows.getByRole("button", { name: `Edit queued prompt ${text}`, exact: true }),
    rejectNext: () => (reject = true),
    holdNext: () => (hold = Promise.withResolvers<void>()),
  }
}

test("click and Mod+Up edit queued rows and Escape restores the draft and caret", async ({ page }) => {
  const { editor, edit, writes, errors } = await editableQueue(page)
  const picker = page.locator('input[type="file"]')
  await editor.fill("Keep my draft")
  await picker.setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("saved") })
  await expect(page.getByText("draft.txt", { exact: true })).toBeVisible()
  await editor.press("Home")
  await editor.press("ArrowRight")
  await edit("Second queued").click()
  await expect(edit("Second queued")).toHaveAttribute("aria-pressed", "true")
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("Second queued")
  await expect(page.getByText("draft.txt", { exact: true })).toHaveCount(0)
  await editor.press("Control+ArrowUp")
  await expect(edit("First queued")).toHaveAttribute("aria-pressed", "true")
  await expect(editor).toHaveText("First queued")
  await editor.fill("Discard this change")
  await editor.press("Escape")
  await expect(edit("First queued")).toHaveAttribute("aria-pressed", "false")
  await expect(editor).toHaveText("Keep my draft")
  await expect(page.getByText("draft.txt", { exact: true })).toBeVisible()
  await expect.poll(() => editor.evaluate(() => window.getSelection()?.anchorOffset)).toBe(1)
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("Enter keeps an edited prompt queued and Mod+Enter steers an edit", async ({ page }) => {
  const { editor, rows, edit, writes, errors } = await editableQueue(page)
  await editor.fill("Keep this draft")
  await edit("First queued").click()
  await expect(editor).toBeFocused()
  await editor.fill("/literal edit")
  await editor.press("Enter")
  await expect(editor).toHaveText("Keep this draft")
  await expect(rows.nth(0)).toContainText("/literal edit")
  await expect(rows.nth(1)).toContainText("Second queued")
  expect(writes).toEqual(["POST queue /literal edit", "POST queue Second queued", "DELETE msg_1", "DELETE msg_0"])
  await edit("Second queued").click()
  await expect(editor).toBeFocused()
  await editor.fill("Steered edit")
  await editor.press("Control+Enter")
  await expect(editor).toHaveText("Keep this draft")
  await expect(rows).toHaveCount(1)
  await expect(page.locator('[data-slot="session-message-timeline"]').getByText("Steered edit")).toBeVisible()
  expect(writes.slice(4)).toEqual(["POST steer Steered edit", expect.stringMatching(/^DELETE msg_/)])
  expect(errors).toEqual([])
})

test("a rejected edit stays editable and a late result cannot change the next session draft", async ({ page }) => {
  const { editor, edit, writes, rejectNext, holdNext, errors } = await editableQueue(page)
  await editor.fill("First session draft")
  await edit("First queued").click()
  await expect(editor).toBeFocused()
  await editor.fill("Keep this edit")
  rejectNext()
  await editor.press("Enter")
  await expect(page.getByText("Fixture rejected the edit")).toBeVisible()
  await expect(editor).toHaveText("Keep this edit")
  await expect(edit("First queued")).toHaveAttribute("aria-pressed", "true")
  expect(writes).toEqual(["POST queue Keep this edit"])
  const held = holdNext()
  try {
    await editor.press("Enter")
    await expect.poll(() => writes.length).toBe(2)
    await page.getByRole("button", { name: "Recent sessions" }).click()
    await page.getByRole("option", { name: /Second/ }).click()
    await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
    await expect(editor).toHaveText("")
    await editor.fill("Second session draft")
  } finally {
    held.resolve()
  }
  await expect.poll(() => writes.length).toBe(3)
  expect(writes[2]).toMatch(/^DELETE msg_/)
  await expect(editor).toHaveText("Second session draft")
  expect(errors).toEqual([])
})
