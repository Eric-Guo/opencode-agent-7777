import type { SessionInboxInfo, SessionInboxUser, SessionPromptInput } from "@opencode/client/promise"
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

async function editableQueue(page: Parameters<typeof setupSession>[0], additional: SessionInboxUser["payload"][] = []) {
  const { errors } = await setupSession(page)
  const payloads: SessionInboxUser["payload"][] = [{ text: "First queued" }, { text: "Second queued" }, ...additional]
  let inbox: SessionInboxUser[] = payloads.map((payload, index) => ({
    id: `msg_${index}`,
    sessionID: "ses_0",
    type: "user",
    delivery: "queue",
    payload,
    time: { created: index },
  }))
  const writes: string[] = []
  const posts: Omit<SessionPromptInput, "sessionID">[] = []
  const reads: SessionInboxUser[][] = []
  let reject = false
  let hold: ReturnType<typeof Promise.withResolvers<void>> | undefined
  await page.route("**/api/session/ses_0/inbox", (route) => {
    reads.push(inbox.slice())
    return route.fulfill({ json: { data: inbox } })
  })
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
    const request = route.request().postDataJSON() as Omit<SessionPromptInput, "sessionID">
    posts.push(request)
    const { id, delivery, resume, files, skills, agents, text, metadata } = request
    writes.push(`POST ${delivery} ${text}`)
    if (delivery === "queue") expect(resume).toBe(false)
    const held = hold
    hold = undefined
    if (held) await held.promise
    if (reject) {
      reject = false
      return route.fulfill({ status: 400, json: { _tag: "InvalidRequestError", message: "Fixture rejected the edit" } })
    }
    const stored = additional.find((original) => original.text === text)
    if (!stored && (files?.length || skills?.length)) throw new Error("Missing stored payload for fixture prompt")
    if (!id || !delivery) throw new Error("Missing ID or delivery on fixture prompt")
    const receipt: SessionInboxUser = {
      id,
      sessionID: "ses_0",
      time: { created: Date.now() },
      type: "user",
      payload: stored ?? { text, metadata, agents: agents?.slice(), files: files && [], skills: skills && [] },
      delivery,
    }
    inbox.push(receipt)
    return route.fulfill({ json: { data: receipt } })
  })
  await page.reload()
  const rows = page.locator('[data-component="session-queue-row"]')
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await expect(rows).toHaveCount(payloads.length)
  await expect(editor).toHaveAttribute("contenteditable", "true")
  return {
    errors,
    rows,
    editor,
    writes,
    posts,
    reads,
    inbox: () => inbox,
    append: async (text: string) => {
      inbox = [
        ...inbox,
        {
          id: "msg_added",
          sessionID: "ses_0",
          type: "user",
          delivery: "queue",
          payload: { text },
          time: { created: 99 },
        },
      ]
      await page.route(
        "**/api/event",
        (route) =>
          route.fulfill({ contentType: "text/event-stream", body: 'data: {"type":"server.connected","data":{}}\n\n' }),
        { times: 1 },
      )
    },
    handle: (text: string) => rows.getByRole("button", { name: `Reorder queued prompt ${text}`, exact: true }),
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

test("editing an annotated quote in the queue preserves its excerpt and restores the annotation on Undo", async ({
  page,
}) => {
  const { rows, edit, editor, errors, posts } = await editableQueue(page, [
    {
      text: "Queued question\n\n> Earlier reply\nExisting annotation",
      metadata: {
        displayText: "Queued question",
        comments: [{ type: "quote", text: "Earlier reply", comment: "Existing annotation" }],
      },
    },
  ])
  await editor.fill("Unsaved draft")
  await edit("Queued question").click()
  const quote = page.getByRole("button", { name: "Edit quote comment", exact: true })
  await quote.click()
  const field = page.getByRole("textbox", { name: "Edit quote comment", exact: true })
  await expect(field).toHaveValue("Existing annotation")
  await field.fill("Updated annotation")
  await field.press("Enter")
  await expect(quote).toBeFocused()
  expect(posts).toEqual([])
  await editor.press("Enter")
  await expect(editor).toHaveText("Unsaved draft")
  expect(posts[0]?.text).toBe("Queued question\n\n> Earlier reply\nUpdated annotation")
  expect(posts[0]?.metadata).toMatchObject({
    displayText: "Queued question",
    comments: [{ type: "quote", text: "Earlier reply", comment: "Updated annotation" }],
  })
  await rows.filter({ hasText: "Queued question" }).getByRole("button", { name: "Undo" }).click()
  await expect(editor).toHaveText(/Unsaved draft\s+Queued question/)
  await quote.click()
  await expect(field).toHaveValue("Updated annotation")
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

const THIRD_PROMPT = {
  text: "Third queued",
  files: [{ name: "note.txt", mime: "text/plain", data: "aGk=", source: { type: "inline" }, description: "A note" }],
  metadata: { opaque: { enabled: true } },
} satisfies SessionInboxUser["payload"]

function rowOrder(queue: Awaited<ReturnType<typeof editableQueue>>) {
  return queue.rows.locator('[data-action="session-queue-edit"]')
}

test("dragging a handle persists the queue order and keeps files and the draft", async ({ page }) => {
  const queue = await editableQueue(page, [THIRD_PROMPT])
  await queue.editor.fill("Keep this draft")
  const source = queue.handle("Third queued")
  const target = queue.handle("Second queued")
  const from = (await source.boundingBox())!
  const to = (await target.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 10 })
  await expect(source).toHaveAttribute("aria-pressed", "true")
  await page.mouse.up()
  await expect(rowOrder(queue)).toHaveText(["First queued", "Third queued", "Second queued"])
  await expect
    .poll(() => queue.reads.at(-1)?.map((item) => item.payload.text))
    .toEqual(["First queued", "Third queued", "Second queued"])
  expect(queue.inbox().map((item) => item.payload)).toEqual([
    { text: "First queued" },
    THIRD_PROMPT,
    { text: "Second queued" },
  ])
  expect(queue.posts).toEqual([
    {
      id: expect.any(String),
      delivery: "queue",
      resume: false,
      text: "Third queued",
      files: [
        { uri: "data:text/plain;base64,aGk=", source: { type: "inline" }, name: "note.txt", description: "A note" },
      ],
      metadata: THIRD_PROMPT.metadata,
    },
    { id: expect.any(String), delivery: "queue", resume: false, text: "Second queued" },
  ])
  expect(queue.inbox().map((item) => item.id)).toEqual(["msg_0", ...queue.posts.map(({ id }) => id)])
  expect(queue.writes).toEqual(["POST queue Third queued", "POST queue Second queued", "DELETE msg_2", "DELETE msg_1"])
  await expect(queue.editor).toHaveText("Keep this draft")
  await queue.rows.filter({ hasText: "Third queued" }).getByRole("button", { name: "Remove" }).click()
  await expect(rowOrder(queue)).toHaveText(["First queued", "Second queued"])
  expect(queue.writes.at(-1)).toBe(`DELETE ${queue.posts[0].id}`)
  expect(queue.errors).toEqual([])
})

test("a keyboard drop retains the handle through settlement and refresh", async ({ page }) => {
  const queue = await editableQueue(page, [{ text: "Third queued" }])
  const handle = queue.handle("Second queued")
  const held = queue.holdNext()
  await handle.focus()
  const original = await handle.evaluateHandle((element) => element)
  await expect(handle).toHaveAccessibleDescription(/Press Space or Enter/)
  await page.keyboard.press("Space")
  await expect(handle).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("ArrowDown")
  await expect(page.getByText("Position 3 of 3", { exact: true })).toHaveCount(1)
  try {
    await page.keyboard.press("Enter")
    await expect.poll(() => queue.posts.length).toBe(1)
    await expect(handle).toBeFocused()
  } finally {
    held.resolve()
  }
  await expect(rowOrder(queue)).toHaveText(["First queued", "Third queued", "Second queued"])
  await expect
    .poll(() => queue.reads.at(-1)?.map((item) => item.payload.text))
    .toEqual(["First queued", "Third queued", "Second queued"])
  await expect(handle).toBeFocused()
  expect(await original.evaluate((element) => element === document.activeElement)).toBe(true)
  expect(queue.writes).toEqual(["POST queue Third queued", "POST queue Second queued", "DELETE msg_2", "DELETE msg_1"])
  expect(queue.errors).toEqual([])
})

test("sub-threshold motion, a same-position drop, and Escape make no queue writes", async ({ page }) => {
  const queue = await editableQueue(page, [{ text: "Third queued" }])
  const handle = queue.handle("Second queued")
  const box = (await handle.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 3)
  await expect(handle).toHaveAttribute("aria-pressed", "false")
  await page.mouse.up()
  await handle.focus()
  await page.keyboard.press("Enter")
  await expect(handle).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("Space")
  await expect(handle).toHaveAttribute("aria-pressed", "false")
  await page.keyboard.press("Space")
  await expect(handle).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("ArrowUp")
  await expect(page.getByText("Position 1 of 3", { exact: true })).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(handle).toHaveAttribute("aria-pressed", "false")
  await expect(rowOrder(queue)).toHaveText(["First queued", "Second queued", "Third queued"])
  expect(queue.inbox().map((item) => item.id)).toEqual(["msg_0", "msg_1", "msg_2"])
  expect(queue.writes).toEqual([])
  expect(queue.errors).toEqual([])
})

test("refreshing the queue during a drag invalidates the captured drop", async ({ page }) => {
  const queue = await editableQueue(page, [{ text: "Third queued" }])
  const handle = queue.handle("Second queued")
  await handle.focus()
  await page.keyboard.press("Space")
  await expect(handle).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("ArrowUp")
  await expect(page.getByText("Position 1 of 3", { exact: true })).toHaveCount(1)
  await queue.append("Newly queued")
  await expect(rowOrder(queue)).toHaveText(["First queued", "Second queued", "Third queued", "Newly queued"])
  await page.keyboard.press("Space")
  await expect(handle).toHaveAttribute("aria-pressed", "false")
  await expect(page.getByText("The queue changed while reordering", { exact: true })).toBeVisible()
  expect(queue.inbox().map((item) => item.id)).toEqual(["msg_0", "msg_1", "msg_2", "msg_added"])
  expect(queue.writes).toEqual([])
  expect(queue.errors).toEqual([])
})

test("a failed reorder restores the queue and permits another gesture without stealing focus", async ({ page }) => {
  const queue = await editableQueue(page, [{ text: "Third queued" }])
  await queue.editor.fill("Keep this draft")
  const handle = queue.handle("Second queued")
  await handle.focus()
  queue.rejectNext()
  await page.keyboard.press("Space")
  await expect(handle).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("ArrowDown")
  await expect(page.getByText("Position 3 of 3", { exact: true })).toHaveCount(1)
  await page.keyboard.press("Space")
  await expect(page.getByText("Could not reorder queued prompts", { exact: true })).toBeVisible()
  await expect(rowOrder(queue)).toHaveText(["First queued", "Second queued", "Third queued"])
  await expect(handle).toBeFocused()
  expect(queue.writes).toEqual(["POST queue Third queued"])

  const held = queue.holdNext()
  try {
    await page.keyboard.press("Enter")
    await expect(handle).toHaveAttribute("aria-pressed", "true")
    await page.keyboard.press("ArrowDown")
    await expect(page.getByText("Position 3 of 3", { exact: true })).toHaveCount(1)
    await page.keyboard.press("Enter")
    await expect.poll(() => queue.posts.length).toBe(2)
    await page.keyboard.press("Tab")
    await expect(handle).not.toBeFocused()
    await queue.editor.focus()
  } finally {
    held.resolve()
  }
  await expect
    .poll(() => queue.reads.at(-1)?.map((item) => item.payload.text))
    .toEqual(["First queued", "Third queued", "Second queued"])
  await expect(rowOrder(queue)).toHaveText(["First queued", "Third queued", "Second queued"])
  await expect(queue.editor).toBeFocused()
  await expect(queue.editor).toHaveText("Keep this draft")
  expect(queue.writes).toEqual([
    "POST queue Third queued",
    "POST queue Third queued",
    "POST queue Second queued",
    "DELETE msg_2",
    "DELETE msg_1",
  ])
  expect(queue.errors).toEqual([])
})
