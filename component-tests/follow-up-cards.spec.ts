import type { SessionMessageInfo } from "@opencode/client/promise"
import { expect, test, type Page } from "@playwright/test"
import config from "../src/new-session/agent-default-config.json" with { type: "json" }
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

function history(): SessionMessageInfo[] {
  return [
    { id: "msg_question", type: "user", text: "First question", time: { created: 1 } },
    {
      id: "msg_answer",
      type: "assistant",
      agent: "7777",
      model: { id: "test", providerID: "test" },
      content: [{ type: "text", text: "One paragraph.\n\nAnother paragraph." }],
      time: { created: 2, completed: 3 },
    },
    { id: "msg_idle", type: "idle", outcome: "succeeded", time: { created: 4 } },
  ]
}

const editor = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true })
const chips = (page: Page) => page.locator('[data-slot="composer-attachments"] [data-slot="attachment-card-title"]')
const editQuote = (page: Page) => page.getByRole("button", { name: "Edit quote comment", exact: true })
const quoteComment = (page: Page) => page.getByRole("dialog", { name: "Edit quote comment" })

async function selectAnswer(page: Page) {
  const body = page.locator('[data-slot="text-part-body"]').filter({ hasText: "One paragraph." })
  await expect(body).toBeVisible()
  await body.click()
  return body.evaluate((element) => {
    const range = document.createRange()
    range.setStart(element.querySelector("p")!.firstChild!, 4)
    range.setEnd(element.querySelectorAll("p")[1]!.firstChild!, 7)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    return selection.toString()
  })
}

test("edited quote and deleted-line comments survive reload, admission and history recall", async ({ page }) => {
  const messages = history()
  const { errors } = await setupSession(page, undefined, messages)
  const timeline = page.locator('[data-slot="session-message-timeline"]')
  await editor(page).fill("Please explain")
  const text = await selectAnswer(page)
  expect(text).toMatch(/paragraph\.\s*\n\s*Another/)
  const add = page.getByRole("button", { name: "Quote in follow-up" })
  await expect(add).toBeVisible()
  await page.keyboard.press("ControlOrMeta+c")
  await expect(chips(page)).toHaveCount(0)
  await page.keyboard.press("Tab")
  await expect(add).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(chips(page)).toHaveCount(1)
  await expect(editor(page)).toBeFocused()
  await expect(editor(page)).toHaveText("Please explain")
  await editQuote(page).click()
  await quoteComment(page).getByRole("textbox").fill("Explain this transition")
  await quoteComment(page).getByRole("button", { name: "Save", exact: true }).click()
  await expect(editQuote(page)).toBeFocused()
  await expect(chips(page)).toHaveText(["Explain this transition"])
  await page.route("**/api/session/ses_0/diff?**", (route) =>
    route.fulfill({
      json: {
        data: [
          {
            file: "src/old.ts",
            patch: "@@ -42,1 +41,0 @@\n-removed code\n",
            additions: 0,
            deletions: 1,
            status: "modified",
          },
        ],
      },
    }),
  )
  await page.getByRole("button", { name: "Review turn changes" }).click()
  const review = page.getByRole("dialog")
  const file = review.getByRole("button", { name: /old\.ts/ }).first()
  await expect(file).toBeVisible()
  if ((await file.getAttribute("aria-expanded")) !== "true") await file.click()
  await review.locator('[data-column-number="42"]').click()
  const comment = review.getByRole("textbox")
  await comment.fill("Why remove this?")
  await comment.press("Enter")
  await expect(review).toHaveCount(0)
  await expect(editor(page)).toBeFocused()
  await expect(chips(page)).toHaveText(["Explain this transition", "Why remove this?"])
  const editFile = page.getByRole("button", { name: "Edit file comment", exact: true })
  const fileComment = page.getByRole("dialog", { name: "Edit file comment" })
  const field = fileComment.getByRole("textbox")
  const save = fileComment.getByRole("button", { name: "Save", exact: true })
  await editFile.click()
  await expect(field).toBeFocused()
  await expect(field).toHaveValue("Why remove this?")
  await expect(fileComment.getByText("removed code", { exact: true })).toBeVisible()
  await field.fill(" ")
  await expect(save).toBeDisabled()
  await field.press("Enter")
  await expect(fileComment).toBeVisible()
  await field.press("Escape")
  await expect(fileComment).toHaveCount(0)
  await expect(editFile).toBeFocused()
  await expect(chips(page)).toHaveText(["Explain this transition", "Why remove this?"])

  const editedComment = "Which caller still needs the removed code?"
  await editFile.click()
  await field.fill(editedComment)
  await save.click()
  await expect(editFile).toBeFocused()
  await page.reload()
  await expect(chips(page)).toHaveText(["Explain this transition", editedComment])
  await expect(editor(page)).toHaveText("Please explain")

  await page.route("**/api/session/ses_0/agent", (route) => route.fulfill({ status: 204 }))
  const received = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route("**/api/session/ses_0/prompt", async (route) => {
    const input = route.request().postDataJSON()
    const row = {
      id: input.id,
      type: "user" as const,
      text: input.text,
      metadata: input.metadata,
      time: { created: 5 },
    }
    messages.push(row)
    received.resolve()
    await release.promise
    await route.fulfill({
      json: {
        data: {
          id: input.id,
          sessionID: "ses_0",
          type: "user",
          delivery: "steer",
          payload: { text: input.text, metadata: input.metadata },
          time: row.time,
        },
      },
    })
  })
  await page.getByRole("button", { name: "Send", exact: true }).click()
  try {
    await received.promise
    const row = messages.at(-1)!
    expect(row).toMatchObject({
      metadata: {
        displayText: "Please explain",
        comments: [
          { type: "quote", text, comment: "Explain this transition" },
          {
            type: "file",
            path: "src/old.ts",
            side: "deletions",
            selection: { startLine: 42, endLine: 42 },
            preview: "removed code",
            comment: editedComment,
          },
        ],
      },
    })
    expect(row.type === "user" && row.text).toContain("Explain this transition")
    await expect(timeline.getByText(editedComment, { exact: true })).toBeVisible()
  } finally {
    release.resolve()
  }
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem("opencode.7777.prompt.history") ?? "{}").entries?.length),
    )
    .toBe(1)
  await page.reload()
  await expect(timeline.getByText(editedComment, { exact: true })).toBeVisible()
  await expect(chips(page)).toHaveCount(0)
  await editor(page).press("ArrowUp")
  await expect(chips(page)).toHaveText(["Explain this transition", editedComment])
  await expect(editor(page)).toHaveText("Please explain")
  await expect(page.locator("header")).toContainText("2/9")
  expect(errors).toEqual([])
})

test("quote comments edit one card, survive outside clicks, and retire with the draft", async ({ page }) => {
  const { errors } = await setupSession(page, undefined, history())
  const add = page.getByRole("button", { name: "Quote in follow-up" })
  const first = await selectAnswer(page)
  await add.click()
  await selectAnswer(page)
  await add.click()
  await expect(editQuote(page)).toHaveCount(2)

  const field = quoteComment(page).getByRole("textbox")
  await editQuote(page).nth(1).click()
  await expect(field).toBeFocused()
  await field.fill("Do not save")
  await editor(page).click()
  await expect(field).toHaveValue("Do not save")
  await editQuote(page).first().click()
  await expect(field).toHaveValue("Do not save")
  await field.press("Escape")
  await expect(quoteComment(page)).toHaveCount(0)
  await expect(editQuote(page).nth(1)).toBeFocused()

  await editQuote(page).nth(1).click()
  await expect(field).toBeEmpty()
  await field.fill("Keep on the second quote")
  await field.press("Enter")
  await expect(chips(page)).toHaveText([first, "Keep on the second quote"])

  await editQuote(page).nth(1).click()
  await expect(field).toHaveValue("Keep on the second quote")
  await field.fill("")
  await quoteComment(page).getByRole("button", { name: "Save", exact: true }).click()
  await expect(chips(page)).toHaveText([first, first])

  await editQuote(page).nth(1).click()
  await field.fill("Unsaved departure")
  await page.getByRole("button", { name: "Recent sessions" }).click()
  await page.getByRole("option", { name: /Second/ }).click()
  await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
  await expect(quoteComment(page)).toHaveCount(0)
  await expect(chips(page)).toHaveCount(0)

  await page.getByRole("button", { name: "Recent sessions" }).click()
  await page.getByRole("option", { name: /First/ }).click()
  await expect(page.getByRole("button", { name: "Options for First" })).toBeVisible()
  // Switching conversations replaces the tab's one active draft.
  await expect(chips(page)).toHaveCount(0)
  await selectAnswer(page)
  await add.click()
  await editQuote(page).click()
  await expect(field).toBeEmpty()
  await editor(page).click()
  await expect(quoteComment(page)).toHaveCount(0)
  await expect(editor(page)).toBeFocused()
  expect(errors).toEqual([])
})

test("VCS review adds comments from the displayed comparison to the current draft", async ({ page }) => {
  const { errors } = await setupSession(page, undefined, history())
  const file = "src/changes.ts"
  const reads: string[] = []
  await page.route("**/api/vcs/diff?**", (route) => {
    const query = new URL(route.request().url()).searchParams
    const mode = query.get("mode")
    const label = [mode, query.get("base")].filter(Boolean).join(" ")
    reads.push(label)
    const removed = mode === "branch"
    return route.fulfill({
      json: {
        location: { directory: query.get("location[directory]") },
        data: [
          {
            file,
            status: "modified",
            additions: removed ? 0 : 1,
            deletions: removed ? 1 : 0,
            patch: removed ? "@@ -42 +41,0 @@\n-" + label + "\n" : "@@ -41,0 +42 @@\n+" + label + "\n",
          },
        ],
      },
    })
  })
  await editor(page).fill("Review these changes")
  const review = page.getByRole("dialog")
  const cases = [
    { mode: "Working tree", preview: "working", side: "additions" },
    { mode: "Branch changes", base: "release/one", preview: "branch release/one", side: "deletions" },
    { mode: "Committed changes", base: "release/two", preview: "committed release/two", side: "additions" },
  ]
  for (const { mode, base, preview } of cases) {
    await page.getByRole("button", { name: "Review turn changes" }).click()
    await review.getByRole("button", { name: /Changes to review/ }).click()
    await page.getByRole("option", { name: mode, exact: true }).click()
    if (base) {
      const input = review.getByRole("textbox", { name: "Base reference" })
      await input.fill(base)
      await input.press("Enter")
    }
    const change = review.getByRole("button", { name: /changes\.ts/ }).first()
    await expect(change).toBeVisible()
    if ((await change.getAttribute("aria-expanded")) !== "true") await change.click()
    await expect(review.getByText(preview, { exact: true })).toBeVisible()
    await review.locator('[data-column-number="42"]').click()
    const comment = review.getByPlaceholder("Add comment", { exact: true })
    await expect(comment).toBeVisible()
    await comment.fill("Check " + mode)
    await comment.press("Enter")
    await expect(review).toHaveCount(0)
    await expect(editor(page)).toBeFocused()
  }
  await page.reload()
  await expect(editor(page)).toHaveText("Review these changes")
  await expect(chips(page)).toHaveCount(3)
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), config.storageKeys.promptDraft)
  expect(saved.cards).toEqual(
    cases.map(({ mode, side, preview }) => ({
      type: "file",
      origin: "review",
      path: file,
      side,
      preview,
      comment: "Check " + mode,
      selection: { startLine: 42, endLine: 42, startChar: 0, endChar: 0 },
    })),
  )
  expect(reads).toEqual(["working", "branch", "branch release/one", "committed", "committed release/two"])
  expect(errors).toEqual([])
})

test("a quote returns with its selected text after scrolling, unless dismissed", async ({ page }) => {
  const messages = history()
  const answer = messages[1]
  if (answer.type !== "assistant") throw new Error("Expected assistant fixture")
  answer.content = [{ type: "text", text: "Earlier paragraph.\n\n".repeat(80) + "OriginalExcerpt" }]
  await setupSession(page, undefined, messages)
  await editor(page).fill("Keep my draft")
  const excerpt = page.getByText("OriginalExcerpt", { exact: true })
  const action = page.getByRole("button", { name: "Quote in follow-up" })
  const selection = () => page.evaluate(() => window.getSelection()?.toString())
  const selectExcerpt = () => excerpt.dblclick({ position: { x: 12, y: 8 } })
  await selectExcerpt()
  await expect(action).toBeVisible()

  const scrollAwayAndBack = async () => {
    await page.mouse.wheel(0, -2000)
    await expect(excerpt).not.toBeInViewport()
    await expect(action).toHaveCount(0)
    await page.mouse.wheel(0, 2000)
    await expect(excerpt).toBeInViewport()
    expect(await selection()).toBe("OriginalExcerpt")
  }
  await scrollAwayAndBack()
  await expect(action).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(action).toHaveCount(0)
  // A new selectionchange with the same range must respect Escape.
  await page.evaluate(async () => {
    const selection = window.getSelection()!
    const range = selection.getRangeAt(0)
    const changed = new Promise<void>((resolve) =>
      document.addEventListener("selectionchange", () => resolve(), { once: true }),
    )
    selection.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset)
    await changed
  })
  await scrollAwayAndBack()
  await expect(action).toHaveCount(0)

  await excerpt.click()
  await expect.poll(selection).toBe("")
  await selectExcerpt()
  await expect(action).toBeVisible()
  await scrollAwayAndBack()
  await expect(action).toBeVisible()
  await page.keyboard.press("Tab")
  await expect(action).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(chips(page)).toHaveText(["OriginalExcerpt"])
  await expect(editor(page)).toBeFocused()
  await expect(editor(page)).toHaveText("Keep my draft")
})

test("server command failure and success both retain a quote-only follow-up", async ({ page }) => {
  const { sessions, errors } = await setupSession(page, undefined, history())
  await page.route("**/api/command?**", (route) =>
    route.fulfill({
      json: {
        location: sessions[0].location,
        data: [{ name: "report", description: "Make a report" }],
      },
    }),
  )
  await page.route("**/api/session/ses_0/agent", (route) => route.fulfill({ status: 204 }))
  const sent: unknown[] = []
  await page.route("**/api/session/ses_0/command", (route) => {
    sent.push(route.request().postDataJSON())
    return route.fulfill({ status: sent.length === 1 ? 503 : 204 })
  })
  await page.reload()
  await selectAnswer(page)
  await page.getByRole("button", { name: "Quote in follow-up" }).click()
  await editor(page).fill("/report argument")
  const send = page.getByRole("button", { name: "Send", exact: true })
  await send.click()
  await expect.poll(() => sent.length).toBe(1)
  await expect(editor(page)).toHaveText("/report argument")
  await expect(chips(page)).toHaveCount(1)
  await send.click()
  await expect.poll(() => sent.length).toBe(2)
  for (const request of sent) expect(request).toMatchObject({ name: "report", text: "argument", files: [] })
  await page.reload()
  await expect(editor(page)).toHaveText("")
  await expect(chips(page)).toHaveCount(1)
  await expect(send).toBeEnabled()
  const remove = page.locator('[data-slot="composer-attachments"]').getByRole("button", { name: /remove/i })
  await remove.click()
  await expect(send).toBeDisabled()
  expect(errors).toEqual([])
})

test("a selection stays within one assistant answer and retires on navigation", async ({ page }) => {
  const messages = history()
  const answer = messages[1]
  if (answer.type !== "assistant") throw new Error("Expected assistant fixture")
  answer.content.push({ type: "text", text: "More in the same answer." })
  await setupSession(page, undefined, messages)
  const action = page.getByRole("button", { name: "Quote in follow-up" })
  const timeline = page.locator('[data-slot="session-message-timeline"]')
  await timeline.getByText("First question", { exact: true }).dblclick()
  await expect(action).toHaveCount(0)
  await expect(timeline.getByText("More in the same answer.")).toBeVisible()
  await timeline.evaluate((root) => {
    const parts = root.querySelectorAll('[data-slot="text-part-body"] p')
    const range = document.createRange()
    range.setStart(parts[1].firstChild!, 0)
    range.setEnd(parts[2].firstChild!, 4)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await expect(action).toBeVisible()
  const oldAction = await action.elementHandle()
  await page.getByRole("button", { name: "Recent sessions" }).click()
  await page.getByRole("option", { name: /Second/ }).click()
  await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
  await oldAction!.evaluate((button) => (button as HTMLButtonElement).click())
  await expect(action).toHaveCount(0)
  await expect(chips(page)).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled()
})

test("Undo and fork restore delivered cards and protect a card-only draft", async ({ page }) => {
  const messages = history()
  messages.push({
    id: "msg_followup",
    type: "user",
    text: "Does this still apply?\n\n> archived excerpt",
    metadata: { displayText: "Does this still apply?", comments: [{ type: "quote", text: "archived excerpt" }] },
    time: { created: 5 },
  })
  const { release, errors } = await setupSession(page, undefined, messages)
  await page.route("**/api/session/ses_0/revert/stage", (route) =>
    route.fulfill({ json: { data: { messageID: "msg_followup" } } }),
  )
  await page.route("**/api/session/ses_0/revert", (route) => route.fulfill({ status: 204 }))
  await page.getByRole("button", { name: "Undo", exact: true }).click()
  await expect(editor(page)).toHaveText("Does this still apply?")
  await expect(chips(page)).toHaveText(["archived excerpt"])
  await page.getByRole("button", { name: "Redo", exact: true }).click()
  await expect(chips(page)).toHaveCount(0)
  await selectAnswer(page)
  await page.getByRole("button", { name: "Quote in follow-up" }).click()
  const message = page.locator('[data-component="user-message"]').filter({ hasText: "Does this still apply?" })
  await message.locator('[data-slot="user-message-text"]').hover()
  await message.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Fork from here" }).click()
  const dialog = page.getByRole("dialog", { name: "Fork from here" })
  await expect(dialog).toBeVisible()
  release.resolve()
  await dialog.getByRole("button", { name: "Replace draft and fork" }).click()
  await expect(page.getByRole("button", { name: "Options for Fork" })).toBeVisible()
  await expect(editor(page)).toHaveText("Does this still apply?")
  await expect(chips(page)).toHaveText(["archived excerpt"])
  expect(errors).toEqual([])
})
