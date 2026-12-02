import { expect, test, type Page } from "@playwright/test"
import type { SessionMessageInfo } from "@opencode/client/promise"
import { readFile } from "node:fs/promises"
import config from "../src/new-session/agent-default-config.json" with { type: "json" }
import { dropFiles, setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

test("Copy uses the selected session and restores focus without changing the conversation", async ({ page }) => {
  const { writes, errors } = await setupSession(page, [])
  const copied = await page.evaluateHandle(() => {
    const values: string[] = []
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => values.push(text) } })
    return values
  })
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep my draft")
  const active = page.getByRole("button", { name: "Options for First" })
  const recent = page.getByRole("button", { name: "Recent sessions", exact: true })
  const item = (name: string) => page.getByRole("menuitem", { name, exact: true })
  const requests: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith("/api/")) requests.push(path)
  })
  await active.click()
  await item("Copy").press("ArrowRight")
  await expect(item("Session ID")).toBeFocused()
  requests.length = 0
  await page.keyboard.press("Enter")
  await expect(active).toBeFocused()
  expect(await copied.jsonValue()).toEqual(["ses_0"])
  expect(requests).toEqual([])

  for (const name of ["Project ID", "Title", "Session ID"]) {
    await recent.click()
    await page.getByRole("option", { name: /Second/ }).click({ button: "right" })
    await item("Copy").click()
    await expect(item(name)).toBeVisible()
    requests.length = 0
    await item(name).click()
    await expect(recent).toBeFocused()
    await expect(page.getByRole("combobox")).toHaveCount(0)
    expect(requests).toEqual([])
  }
  expect(await copied.jsonValue()).toEqual(["ses_0", "project_1", "Second", "ses_1"])
  await expect(active).toBeVisible()
  await expect(editor).toHaveText("Keep my draft")
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("Copy omits a generated title and reports an unavailable clipboard", async ({ page }) => {
  const { sessions, writes, errors } = await setupSession(page)
  sessions[1].title = "New session - 2026-12-02T00:00:00.000Z"
  const attempts = await page.evaluateHandle(() => {
    const values: string[] = []
    Object.defineProperty(navigator, "clipboard", { value: undefined })
    document.execCommand = (command) => {
      const area = document.activeElement
      if (command !== "copy" || !(area instanceof HTMLTextAreaElement)) throw new Error("Expected clipboard fallback")
      values.push(area.value.slice(area.selectionStart, area.selectionEnd))
      return false
    }
    return values
  })
  const recent = page.getByRole("button", { name: "Recent sessions", exact: true })
  await recent.click()
  await page.getByRole("button", { name: "Options for New session" }).click()
  await page.getByRole("menuitem", { name: "Copy", exact: true }).press("ArrowRight")
  await expect(page.getByRole("menuitem", { name: "Title", exact: true })).toHaveCount(0)
  await page.getByRole("menuitem", { name: "Project ID" }).click()
  await expect(page.getByText("Could not copy to clipboard", { exact: true })).toBeVisible()
  await expect(recent).toBeFocused()
  expect(await attempts.jsonValue()).toEqual(["project_1"])
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("Changed files loads completed visible turns by default, remembers opt-out and retries the selected turn", async ({
  page,
}) => {
  const history: SessionMessageInfo[] = []
  for (let i = 0; i < 11; i++) {
    const created = 4 * i
    history.push(
      { id: `user-${i}`, type: "user", text: `Turn ${i}`, time: { created } },
      {
        id: `step-${i}`,
        type: "assistant",
        agent: "7777",
        model: { id: "fixture", providerID: "fixture" },
        content: [{ type: "text", text: `Answer ${i}` }],
        snapshot: { start: "before", end: "after", files: [0, 9, 10].includes(i) ? [`turn-${i}.txt`] : [] },
        time: { created: created + 1, completed: created + 2 },
      },
    )
    if (i !== 10) history.push({ id: `idle-${i}`, type: "idle", outcome: "succeeded", time: { created: created + 3 } })
  }
  const reads: URL[] = []
  page.on("request", (req) => {
    const url = new URL(req.url())
    if (url.pathname.endsWith("/diff")) reads.push(url)
  })
  const { errors } = await setupSession(page, undefined, history)
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep my draft")
  const header = page.locator("header")
  await expect(header).toContainText("9/9", { useInnerText: false })
  const diffs = page.locator('[data-slot="session-turn-diffs"]')
  const expected = { from: "user-9", context: "3" }
  const queries = () => reads.map((url) => Object.fromEntries(url.searchParams))
  await expect.poll(queries).toEqual([expected])

  const settings = page.getByRole("button", { name: "Follow-up behavior" })
  const setting = page.getByRole("menuitemcheckbox", { name: "Changed files" })
  await settings.click()
  await expect(setting).toBeChecked()
  await setting.click()
  await page.reload()
  await expect(header).toContainText("9/9", { useInnerText: false })
  await expect(diffs).toHaveCount(0)
  await settings.click()
  await expect(setting).not.toBeChecked()
  expect(queries()).toEqual([expected])
  const patch = {
    file: "turn-9.txt",
    patch: "@@ -1 +1 @@\n-old\n+new\n",
    additions: 1,
    deletions: 1,
    status: "modified",
  }
  await page.route("**/api/session/ses_0/diff?**", (route) => route.fulfill({ json: { data: [patch] } }))
  await page.route("**/api/session/ses_0/diff?**", (route) => route.fulfill({ status: 503 }), { times: 1 })
  await setting.click()
  await expect(diffs).toHaveCount(1)
  await expect(diffs).toContainText("turn-9.txt")
  await diffs.getByRole("button", { name: "Retry" }).click()
  await expect(diffs).toContainText("+1")
  await expect(diffs.getByRole("button", { name: "Retry" })).toHaveCount(0)
  await diffs.getByRole("button", { name: /turn-9\.txt/ }).click()
  await expect(diffs.locator('[data-component="apply-patch-file-diff"]')).toBeVisible()
  expect(queries()).toEqual([expected, expected, expected])
  await expect(editor).toHaveText("Keep my draft")

  await page.reload()
  await expect(diffs).toContainText("+1")
  await settings.click()
  await expect(setting).toBeChecked()
  await setting.click()
  await expect(diffs).toHaveCount(0)
  await expect(header).toContainText("9/9", { useInnerText: false })
  expect(errors).toEqual([])
})

test("a rename in an equivalent directory refreshes the open picker", async ({ page }) => {
  const { emitEvents, writes } = await setupSession(page, [
    { type: "session.renamed", data: { sessionID: "ses_1", title: "Second renamed remotely" } },
  ])
  await page.getByRole("button", { name: "Recent sessions", exact: true }).click()
  const search = page.getByRole("combobox")
  await search.fill("Second")
  await expect(page.getByRole("option", { name: /Second/ })).toBeVisible()
  emitEvents()
  await expect(page.getByRole("option", { name: /Second renamed remotely/ })).toBeVisible()
  await expect(search).toHaveValue("Second")
  expect(writes).toEqual([])
})

test("recent-session search keeps a separate exact match through Load more", async ({ page }) => {
  const { sessions, writes, errors } = await setupSession(page)
  const id = "ses_abcdefghijklmnopqrstuvwxyz"
  const exact = { ...sessions[1], id, title: "Exact session" }
  const titles = Array.from({ length: 12 }, (_, i) => ({ ...sessions[1], id: "title-" + i, title: "Title " + i }))
  const cursors: (string | null)[] = []
  let lookups = 0
  await page.route("**/api/session/" + id, (route) => {
    lookups++
    return route.fulfill({ json: { data: exact } })
  })
  await page.route("**/api/session?**", (route) => {
    const params = new URL(route.request().url()).searchParams
    if (params.get("search") !== id) return route.fallback()
    const cursor = params.get("cursor")
    cursors.push(cursor)
    const response = cursor
      ? { data: [exact, { ...sessions[1], title: "Older result" }], cursor: {} }
      : { data: titles, cursor: { next: "older" } }
    return route.fulfill({ json: response })
  })
  const recent = page.getByRole("button", { name: "Recent sessions", exact: true })
  await recent.click()
  const search = page.getByRole("combobox")
  await search.fill(id)
  await expect(page.getByRole("option")).toHaveCount(13)
  await page.getByRole("button", { name: "Load more" }).click()
  await expect(page.getByRole("option")).toHaveCount(14)
  await expect(page.getByRole("option", { name: /Older result/ })).toHaveCount(1)
  await expect(page.getByRole("option", { name: /Exact session/ })).toHaveCount(1)
  await search.press("Escape")
  await expect(recent).toBeFocused()
  expect(cursors).toEqual([null, "older"])
  expect(lookups).toBe(1)
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("rename and delete target the chosen recent row and retain the active draft", async ({ page }) => {
  const { writes, errors } = await setupSession(page)
  const recent = page.getByRole("button", { name: "Recent sessions", exact: true })
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep my draft")
  await recent.click()
  await page.getByRole("option", { name: /Second/ }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Rename session" }).click()
  const field = page.getByRole("textbox", { name: "Rename session" })
  await expect(field).toBeFocused()
  await expect(field).toHaveValue("Second")
  await field.fill("   ")
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled()
  await field.fill("  Renamed  ")
  await field.press("Enter")
  await expect(field).toBeHidden()
  await recent.click()
  await page.getByRole("button", { name: "Options for Renamed" }).click()
  await page.getByRole("menuitem", { name: "Delete session" }).click()
  const confirm = page.getByRole("dialog", { name: "Delete session" })
  await expect(confirm).toContainText('Delete session "Renamed"?')
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused()
  await confirm.getByRole("button", { name: "Cancel" }).click()
  await expect(recent).toBeFocused()
  expect(writes).toEqual(["rename ses_1"])
  await recent.click()
  await page.getByRole("button", { name: "Options for Renamed" }).click()
  await page.getByRole("menuitem", { name: "Delete session" }).click()
  await confirm.getByRole("button", { name: "Delete session" }).click()
  await expect(confirm).toBeHidden()
  await recent.click()
  await expect(page.getByRole("option")).toHaveCount(0)
  await expect(editor).toHaveText("Keep my draft")
  expect(writes).toEqual(["rename ses_1", "delete ses_1"])
  expect(errors).toEqual([])
})

test("active rename retries a failure and confirmed deletion opens a neighbor or a fresh draft", async ({ page }) => {
  const { writes, errors } = await setupSession(page)
  await page.getByRole("button", { name: "Options for First" }).click()
  await page.getByRole("menuitem", { name: "Rename session" }).click()
  const field = page.getByRole("textbox", { name: "Rename session" })
  await field.fill("My title")
  await page.route("**/api/session/ses_0", (route) => route.fulfill({ status: 503, body: "Unavailable" }), { times: 1 })
  await field.press("Enter")
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(field).toHaveValue("My title")
  await field.press("Enter")
  for (const title of ["My title", "Second"]) {
    await page.getByRole("button", { name: `Options for ${title}` }).click()
    await page.getByRole("menuitem", { name: "Delete session" }).click()
    await page.getByRole("dialog", { name: "Delete session" }).getByRole("button", { name: "Delete session" }).click()
  }
  await expect(page.getByRole("button", { name: "View context usage" })).toBeHidden()
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), config.storageKeys.sessionID)).toBeNull()
  expect(writes).toEqual(["rename ses_0", "delete ses_0", "delete ses_1"])
  expect(errors).toEqual([])
})

test("regenerates the active session title after a 204 without an event", async ({ page }) => {
  const { sessions, writes, errors } = await setupSession(page)
  const requests: unknown[] = []
  const release = Promise.withResolvers<void>()
  await page.route("**/api/session/ses_0", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback()
    requests.push(route.request().postDataJSON())
    await release.promise
    sessions[0].title = "First regenerated"
    return route.fulfill({ status: 204 })
  })
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  const options = page.getByRole("button", { name: "Options for First", exact: true })
  const recent = page.getByRole("button", { name: "Recent sessions", exact: true })
  await editor.fill("Keep my draft")
  await options.click()
  await page.getByRole("menuitem", { name: "Regenerate title", exact: true }).click()
  try {
    await expect(options).toBeFocused()
    await expect.poll(() => requests).toEqual([{ title: "" }])
    await options.click()
    const pending = page.getByRole("menuitem", { name: "Generating title…" })
    await expect(pending).toBeDisabled()
    await expect(page.getByRole("menuitem", { name: "Rename session", exact: true })).toBeDisabled()
    await expect(page.getByRole("menuitem", { name: "Export session", exact: true })).toBeEnabled()
    await page.keyboard.press("Escape")
    await recent.click()
    await expect(page.getByRole("combobox")).toBeVisible()
  } finally {
    release.resolve()
  }
  await expect(page.getByRole("button", { name: "Options for First regenerated" })).toBeVisible()
  await expect(page.getByRole("combobox")).toBeVisible()
  await expect(page.getByText("Session title updated", { exact: true })).toBeVisible()
  await expect(editor).toHaveText("Keep my draft")
  expect(requests).toEqual([{ title: "" }])
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("regenerates the selected recent title and refreshes a reopened search", async ({ page }) => {
  const { sessions, writes, errors } = await setupSession(page)
  const selected = sessions[1]
  selected.title = "New session - 2026-12-02T00:00:00.000Z"
  const requests: unknown[] = []
  const release = Promise.withResolvers<void>()
  await page.route(`**/api/session/${selected.id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback()
    requests.push(route.request().postDataJSON())
    await release.promise
    selected.title = "New session regenerated"
    return route.fulfill({ status: 204 })
  })
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  const recent = page.getByRole("button", { name: "Recent sessions", exact: true })
  await editor.fill("Keep my draft")
  await recent.click()
  await page.getByRole("option", { name: /New session/ }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Regenerate title", exact: true }).click()
  try {
    await expect(recent).toBeFocused()
    await expect.poll(() => requests).toEqual([{ title: "" }])
    await page.getByRole("button", { name: "Options for First", exact: true }).click()
    await expect(page.getByRole("menuitem", { name: "Rename session", exact: true })).toBeEnabled()
    await page.keyboard.press("Escape")
    await recent.click()
    await page.getByRole("combobox").fill("New session")
    await expect(page.getByRole("button", { name: "Options for New session", exact: true })).toBeVisible()
  } finally {
    release.resolve()
  }
  await expect(page.getByRole("option", { name: /New session regenerated/ })).toBeVisible()
  await expect(page.getByRole("combobox")).toHaveValue("New session")
  await expect(page.getByRole("button", { name: "Options for First", exact: true })).toBeVisible()
  await expect(editor).toHaveText("Keep my draft")
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("a shared loading notice stays visible until both title regenerations finish", async ({ page }) => {
  const { sessions, errors } = await setupSession(page)
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  const started: string[] = []
  for (const [session, pending] of [[sessions[0], first], [sessions[1], second]] as const) {
    await page.route(`**/api/session/${session.id}`, async (route) => {
      if (route.request().method() !== "PATCH") return route.fallback()
      started.push(session.id)
      await pending.promise
      session.title += " regenerated"
      return route.fulfill({ status: 204 })
    })
  }
  const regenerate = page.getByRole("menuitem", { name: "Regenerate title", exact: true })
  const loading = page.getByText("Generating title…", { exact: true })
  try {
    await page.getByRole("button", { name: "Options for First", exact: true }).click()
    await regenerate.click()
    await expect.poll(() => started).toEqual(["ses_0"])
    await page.getByRole("button", { name: "Recent sessions", exact: true }).click()
    await page.getByRole("button", { name: "Options for Second", exact: true }).click()
    await regenerate.click()
    await expect.poll(() => started).toEqual(["ses_0", "ses_1"])
    await expect(loading).toHaveCount(1)

    first.resolve()
    await expect(page.getByRole("button", { name: "Options for First regenerated", exact: true })).toBeVisible()
    await expect(page.getByText("Session title updated", { exact: true })).toBeVisible()
    await expect(loading).toBeVisible()

    second.resolve()
    await expect(loading).toHaveCount(0)
    await page.getByRole("button", { name: "Recent sessions", exact: true }).click()
    await expect(page.getByRole("button", { name: "Options for Second regenerated", exact: true })).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    first.resolve()
    second.resolve()
  }
})

test("regeneration reports a failure and lets an unchanged title be retried", async ({ page }) => {
  const { errors } = await setupSession(page)
  const statuses = [503, 204]
  let reads = 0
  await page.route("**/api/session/ses_0", (route) => {
    if (route.request().method() === "PATCH") return route.fulfill({ status: statuses.shift() })
    reads++
    return route.fallback()
  })
  const options = page.getByRole("button", { name: "Options for First", exact: true })
  const regenerate = page.getByRole("menuitem", { name: "Regenerate title", exact: true })
  await options.click()
  await regenerate.click()
  await expect(page.getByText("Could not regenerate title", { exact: true })).toBeVisible()
  await options.click()
  await regenerate.click()
  await expect(page.getByText("Title unchanged", { exact: true })).toBeVisible()
  expect(reads).toBe(1)
  await options.click()
  await expect(regenerate).toBeEnabled()
  expect(errors).toEqual([])
})

test("regeneration follows its saved session across navigation during the title read", async ({ page }) => {
  const { sessions, writes, errors } = await setupSession(page)
  const selected = sessions[1]
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let verify = false
  await page.route(`**/api/session/${selected.id}`, async (route) => {
    if (route.request().method() === "PATCH") {
      verify = true
      return route.fulfill({ status: 204 })
    }
    if (!verify) return route.fallback()
    verify = false
    started.resolve()
    await release.promise
    selected.title = "Second regenerated"
    return route.fulfill({ json: { data: selected } })
  })
  const recent = page.getByRole("button", { name: "Recent sessions", exact: true })
  await recent.click()
  await page.getByRole("button", { name: "Options for Second", exact: true }).click()
  await page.getByRole("menuitem", { name: "Regenerate title", exact: true }).click()
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  try {
    await started.promise
    await recent.click()
    await page.getByRole("option", { name: /Second/ }).click()
    await expect(page.getByRole("button", { name: "Options for Second", exact: true })).toBeVisible()
    await editor.fill("Draft written after navigation")
  } finally {
    release.resolve()
  }
  await expect(page.getByRole("button", { name: "Options for Second regenerated", exact: true })).toBeVisible()
  await expect(editor).toHaveText("Draft written after navigation")
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("regeneration does not replace a newer rename received during its title read", async ({ page }) => {
  const { sessions, emitEvents, errors } = await setupSession(page, [
    { type: "session.renamed", data: { sessionID: "ses_0", title: "First renamed remotely" } },
  ])
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let verify = false
  await page.route("**/api/session/ses_0", async (route) => {
    if (route.request().method() === "PATCH") {
      verify = true
      return route.fulfill({ status: 204 })
    }
    if (!verify) return route.fallback()
    verify = false
    started.resolve()
    await release.promise
    return route.fulfill({ json: { data: { ...sessions[0], title: "First generated" } } })
  })
  await page.getByRole("button", { name: "Options for First", exact: true }).click()
  await page.getByRole("menuitem", { name: "Regenerate title", exact: true }).click()
  const options = page.getByRole("button", { name: "Options for First renamed remotely", exact: true })
  try {
    await started.promise
    emitEvents()
    await expect(options).toBeVisible()
  } finally {
    release.resolve()
  }
  await expect(page.getByText("Generating title…", { exact: true })).toHaveCount(0)
  await expect(options).toBeVisible()
  await expect(page.getByText("First generated", { exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})

test("regeneration reconciles a committed title after the PATCH times out", async ({ page }) => {
  const { sessions, errors } = await setupSession(page)
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route("**/api/session/ses_0", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback()
    started.resolve()
    await release.promise
    return route.fulfill({ status: 204 })
  })
  await page.clock.install()
  await page.getByRole("button", { name: "Options for First", exact: true }).click()
  await page.getByRole("menuitem", { name: "Regenerate title", exact: true }).click()
  try {
    await started.promise
    sessions[0].title = "First committed"
    await page.clock.fastForward(60_001)
    await expect(page.getByRole("button", { name: "Options for First committed" })).toBeVisible()
    await expect(page.getByText("Session title updated", { exact: true })).toBeVisible()
    await expect(page.getByText("Could not regenerate title", { exact: true })).toHaveCount(0)
  } finally {
    release.resolve()
  }
  expect(errors).toEqual([])
})

test("regeneration reconciles a committed title after losing the PATCH response", async ({ page }) => {
  const { sessions, errors } = await setupSession(page)
  const requests: string[] = []
  await page.route("**/api/session/ses_0", (route) => {
    const method = route.request().method()
    requests.push(method)
    if (method !== "PATCH") return route.fallback()
    sessions[0].title = "First committed"
    return route.abort("connectionreset")
  })
  await page.getByRole("button", { name: "Options for First", exact: true }).click()
  await page.getByRole("menuitem", { name: "Regenerate title", exact: true }).click()
  await expect(page.getByRole("button", { name: "Options for First committed", exact: true })).toBeVisible()
  await expect(page.getByText("Session title updated", { exact: true })).toBeVisible()
  await expect(page.getByText("Could not regenerate title", { exact: true })).toHaveCount(0)
  expect(requests).toEqual(["PATCH", "GET"])
  expect(errors).toEqual([])
})

test("deleting a recent session retires its pending title regeneration", async ({ page }) => {
  const { writes, errors } = await setupSession(page)
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const response = Promise.withResolvers<void>()
  await page.route("**/api/session/ses_1", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback()
    started.resolve()
    await release.promise
    return route.fulfill({ status: 204 }).finally(response.resolve)
  })
  const recent = page.getByRole("button", { name: "Recent sessions", exact: true })
  const openSecondMenu = async () => {
    await recent.click()
    await page.getByRole("button", { name: "Options for Second", exact: true }).click()
  }
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep my draft")
  await openSecondMenu()
  await page.getByRole("menuitem", { name: "Regenerate title", exact: true }).click()
  try {
    await started.promise
    await openSecondMenu()
    await page.getByRole("menuitem", { name: "Delete session" }).click()
    const confirm = page.getByRole("dialog", { name: "Delete session" })
    await confirm.getByRole("button", { name: "Delete session" }).click()
    await expect(confirm).toBeHidden()
    await expect(page.getByText("Generating title…", { exact: true })).toHaveCount(0)
  } finally {
    release.resolve()
  }
  await response.promise
  await recent.click()
  await expect(page.getByRole("option")).toHaveCount(0)
  await expect(page.getByText("Session title updated", { exact: true })).toHaveCount(0)
  await expect(editor).toHaveText("Keep my draft")
  expect(writes).toEqual(["delete ses_1"])
  expect(errors).toEqual([])
})

test("a retired regeneration response leaves the replacement pending", async ({ page }) => {
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window)
    let ignoreAbort = true
    window.fetch = (input, init) => {
      const request = new Request(input, init)
      if (ignoreAbort && request.method === "PATCH" && new URL(request.url).pathname === "/api/session/ses_1") {
        ignoreAbort = false
        // Allow the retired network request to receive its late response.
        return fetch(request, { signal: null })
      }
      return fetch(request)
    }
  })
  const { sessions, emitEvents, errors } = await setupSession(page, [
    { type: "session.deleted", data: { sessionID: "ses_1" } },
  ])
  const selected = sessions[1]
  const first = Promise.withResolvers<void>()
  const replacement = Promise.withResolvers<void>()
  let patches = 0
  let reads = 0
  await page.route("**/api/session/ses_1", async (route) => {
    if (route.request().method() !== "PATCH") {
      reads++
      return route.fallback()
    }
    if (++patches === 1) {
      await first.promise
      return route.fulfill({ status: 204 })
    }
    await replacement.promise
    selected.title = "Second regenerated"
    return route.fulfill({ status: 204 })
  })
  const recent = page.getByRole("button", { name: "Recent sessions", exact: true })
  const openSecondMenu = async () => {
    await recent.click()
    await page.getByRole("button", { name: "Options for Second", exact: true }).click()
  }
  const regenerate = page.getByRole("menuitem", { name: "Regenerate title", exact: true })
  const loading = page.getByText("Generating title…", { exact: true })
  try {
    await openSecondMenu()
    await regenerate.click()
    await expect.poll(() => patches).toBe(1)
    await expect(loading).toBeVisible()
    // Keep the record available in the fixture so the same ID can be selected after retirement.
    emitEvents()
    await expect(loading).toHaveCount(0)
    await openSecondMenu()
    await regenerate.click()
    await expect.poll(() => patches).toBe(2)
    await expect(loading).toBeVisible()

    const staleResponse = page.waitForResponse(
      (response) => response.url().endsWith("/api/session/ses_1") && response.request().method() === "PATCH",
    )
    first.resolve()
    await (await staleResponse).finished()
    await openSecondMenu()
    await expect(page.getByRole("menuitem", { name: "Generating title…" })).toBeDisabled()
    await expect(page.getByText("Session title updated", { exact: true })).toHaveCount(0)
    expect(reads).toBe(0)
    await page.keyboard.press("Escape")
    replacement.resolve()
    await expect(page.getByText("Session title updated", { exact: true })).toBeVisible()
    expect(reads).toBe(1)
    expect(errors).toEqual([])
  } finally {
    first.resolve()
    replacement.resolve()
  }
})

test("context and session menus share export admission and download the selected transcript", async ({ page }) => {
  const { exports, release, errors } = await setupSession(page)
  await page.getByRole("button", { name: "View context usage" }).click()
  const details = page.getByRole("dialog", { name: "Context usage" })
  const button = details.getByRole("button", { name: "Export session" })
  const downloading = page.waitForEvent("download")
  await button.click()
  await expect(button).toBeDisabled()
  await details.getByRole("button", { name: "Close" }).click()
  await page.getByRole("button", { name: "Options for First" }).click()
  await expect(page.getByRole("menuitem", { name: "Export session" })).toBeDisabled()
  release.resolve()
  const download = await downloading
  expect(download.suggestedFilename()).toBe("first.json")
  expect(JSON.parse(await readFile((await download.path())!, "utf8")).info.id).toBe("ses_0")
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Recent sessions" }).click()
  await page.getByRole("button", { name: "Options for Second" }).click()
  const other = page.waitForEvent("download")
  await page.getByRole("menuitem", { name: "Export session" }).click()
  expect((await other).suggestedFilename()).toBe("second.json")
  expect(exports).toEqual(["ses_0", "ses_1"])
  expect(errors).toEqual([])
})

test("a deletion event releases the dialog and write lock before HTTP finishes", async ({ page }) => {
  const { release, writes, errors } = await setupSession(page, [
    { type: "session.deleted", data: { sessionID: "ses_0" } },
  ])
  await page.getByRole("button", { name: "Options for First" }).click()
  await page.getByRole("menuitem", { name: "Delete session" }).click()
  const confirm = page.getByRole("dialog", { name: "Delete session" })
  await confirm.getByRole("button", { name: "Delete session" }).click()
  try {
    await expect(confirm).toBeHidden()
    await page.getByRole("button", { name: "Options for Second" }).click()
    await expect(page.getByRole("menuitem", { name: "Rename session" })).toBeEnabled()
  } finally {
    release.resolve()
  }
  expect(writes).toEqual(["delete ses_0"])
  expect(errors).toEqual([])
})

test("delete retries a mismatched not-found response and accepts one for the selected session", async ({ page }) => {
  await setupSession(page)
  const missing = ["ses_1", "ses_0"]
  await page.route("**/api/session/ses_0", (route) => {
    if (route.request().method() !== "DELETE") return route.fallback()
    return route.fulfill({
      status: 404,
      json: { _tag: "SessionNotFoundError", sessionID: missing.shift(), message: "Session not found" },
    })
  })
  await page.getByRole("button", { name: "Options for First" }).click()
  await page.getByRole("menuitem", { name: "Delete session" }).click()
  const dialog = page.getByRole("dialog", { name: "Delete session" })
  const remove = dialog.getByRole("button", { name: "Delete session" })
  await remove.click()
  await expect(dialog.getByRole("alert")).toContainText("Session not found")
  await remove.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
  expect(missing).toEqual([])
})

test("a matching rename event releases the dialog before HTTP finishes", async ({ page }) => {
  const { release, writes } = await setupSession(page, [
    { type: "session.renamed", data: { sessionID: "ses_0", title: "New" } },
  ])
  try {
    await page.getByRole("button", { name: "Options for First" }).click()
    await page.getByRole("menuitem", { name: "Rename session" }).click()
    const field = page.getByRole("textbox", { name: "Rename session" })
    await field.fill("New")
    await field.press("Enter")
    await expect(field).toBeHidden()
    await page.getByRole("button", { name: "Options for New" }).click()
    await expect(page.getByRole("menuitem", { name: "Delete session" })).toBeEnabled()
    expect(writes).toEqual(["rename ses_0"])
  } finally {
    release.resolve()
  }
})

test("other rename events keep the save pending, and its response preserves a newer title", async ({ page }) => {
  const { release, writes } = await setupSession(page, [
    { type: "session.renamed", data: { sessionID: "ses_1", title: "Requested" } },
    { type: "session.renamed", data: { sessionID: "ses_0", title: "Newer" } },
  ])
  try {
    await page.getByRole("button", { name: "Options for First" }).click()
    await page.getByRole("menuitem", { name: "Rename session" }).click()
    const field = page.getByRole("textbox", { name: "Rename session" })
    await field.fill("Requested")
    await field.press("Enter")
    await expect(page.locator('[aria-label="Options for Newer"]')).toBeAttached()
    await expect(field).toBeDisabled()
  } finally {
    release.resolve()
  }
  await expect(page.getByRole("dialog", { name: "Rename session" })).toBeHidden()
  await expect(page.getByRole("button", { name: "Options for Newer" })).toBeVisible()
  expect(writes).toEqual(["rename ses_0"])
})

test("a stalled delete keeps the session and requires a fresh confirmation to retry", async ({ page }) => {
  const { writes } = await setupSession(page)
  await page.clock.install()
  const options = page.getByRole("button", { name: "Options for First" })
  await options.click()
  await page.getByRole("menuitem", { name: "Delete session" }).click()
  const dialog = page.getByRole("dialog", { name: "Delete session" })
  const remove = dialog.getByRole("button", { name: "Delete session" })
  const arrived = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route(
    "**/api/session/ses_0",
    async (route) => {
      arrived.resolve()
      await release.promise
      await route.abort()
    },
    { times: 1 },
  )
  try {
    await remove.click()
    await arrived.promise
    await expect(remove).toBeDisabled()
    await page.clock.fastForward(15_100)
    await expect(dialog.getByRole("alert")).toContainText("timed out")
    await expect(remove).toBeEnabled()
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await expect(options).toBeVisible()
    expect(writes).toEqual([])
  } finally {
    release.resolve()
  }
})

const forkHistory: SessionMessageInfo[] = Array.from({ length: 11 }, (_, index) => ({
  type: "user",
  id: `msg_${String(index).padStart(2, "0")}`,
  text: index === 2 ? "Review @agent" : `Prompt ${index}`,
  ...(index === 2
    ? {
        agents: [{ name: "agent", mention: { text: "@agent", start: 7, end: 13 } }],
        files: [{ name: "notes.txt", mime: "text/plain", data: "aGk=", source: { type: "inline" as const } }],
      }
    : {}),
  time: { created: index + 1 },
}))

async function selectFork(page: Page) {
  const message = page.locator('[data-component="user-message"]').filter({ hasText: "Review @agent" })
  await message.locator('[data-slot="user-message-text"]').hover()
  await message.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Fork from here" }).click()
}

test("the fork command searches the visible prompts and forks once from an attachment-only message", async ({
  page,
}) => {
  const history: SessionMessageInfo[] = [...forkHistory]
  history[3] = {
    id: "msg_03",
    type: "user",
    time: { created: 4 },
    text: "",
    files: [{ name: "diagram.txt", mime: "text/plain", data: "aGk=", source: { type: "inline" } }],
  }
  history[4] = {
    id: "msg_04",
    type: "shell",
    shellID: "shell_1",
    command: "pwd",
    status: "exited",
    time: { created: 5 },
  }
  history[5] = {
    id: "msg_05",
    type: "user",
    text: "Model-only note",
    metadata: { displayText: "Displayed question", comments: [] },
    time: { created: 6 },
  }
  const { writes, release, errors } = await setupSession(page, undefined, history)
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  const dialog = page.getByRole("dialog", { name: "Fork from message" })
  const search = dialog.getByRole("combobox")
  const reads: string[] = []
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/message")) reads.push(request.url())
  })
  await editor.fill("Keep this draft")
  await page.getByRole("button", { name: "Add", exact: true }).click()
  await page.getByRole("menuitem", { name: /Commands/ }).click()
  await page.getByRole("option", { name: /^\/fork / }).click()
  await expect(search).toBeFocused()
  await expect(dialog.getByRole("option")).toHaveText([
    "Prompt 10",
    "Prompt 9",
    "Prompt 8",
    "Prompt 7",
    "Prompt 6",
    "Displayed question",
    "diagram.txt",
    "Review @agent",
  ])
  await search.fill("Model-only note")
  await expect(dialog.getByText("No messages found")).toBeVisible()
  await search.press("Escape")
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText("Keep this draft")
  await editor.fill("/fork")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await search.fill("DIAGRAM")
  await expect(dialog.getByRole("option")).toHaveText(["diagram.txt"])
  expect(reads).toEqual([])
  try {
    await search.press("Enter")
    await expect.poll(() => writes).toEqual(["fork msg_03"])
    await expect(editor).toHaveText("")
    release.resolve()
    await expect(page.getByRole("button", { name: "Options for Fork" })).toBeVisible()
    await expect(page.getByText("diagram.txt", { exact: true })).toBeVisible()
    expect(writes).toEqual(["fork msg_03"])
    expect(errors).toEqual([])
  } finally {
    release.resolve()
  }
})

test("the fork picker closes when its session retires", async ({ page }) => {
  const { emitEvents, writes, errors } = await setupSession(
    page,
    [{ type: "session.deleted", data: { sessionID: "ses_0" } }],
    forkHistory,
  )
  await page.getByRole("button", { name: "Add images and files" }).click()
  await page.getByRole("menuitem", { name: /Commands/ }).click()
  await page.getByRole("option", { name: /^\/fork / }).click()
  const picker = page.getByRole("dialog", { name: "Fork from message" })
  await picker.getByRole("combobox").fill("Review")
  await expect(picker.getByRole("option")).toHaveText(["Review @agent"])

  emitEvents()
  await expect(page.getByRole("button", { name: "Options for Second" })).toBeVisible()
  await expect(picker).toHaveCount(0)
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("typing /fork keeps attached files and excludes pending and reverted prompts", async ({ page }) => {
  // A steer lives in the inbox until delivered. A matching transcript row acknowledges delivery.
  const { sessions, writes } = await setupSession(page, undefined, [forkHistory[0], forkHistory[2], forkHistory[3]])
  await page.route("**/api/session/ses_0", (route) =>
    route.fulfill({ json: { data: { ...sessions[0], revert: { messageID: "msg_03" } } } }),
  )
  await page.route("**/api/session/ses_0/inbox", (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: "msg_01",
            sessionID: "ses_0",
            delivery: "steer",
            type: "user",
            payload: { text: "Prompt 1" },
            time: { created: 2 },
          },
        ],
      },
    }),
  )
  await page.reload()
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await expect(page.locator('[data-component="user-message"]').getByText("Prompt 1", { exact: true })).toBeVisible()
  await dropFiles(page, {
    name: "unsent.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("draft"),
  })
  const attachment = page.getByText("unsent.txt", { exact: true })
  await expect(attachment).toBeVisible()
  await editor.fill("/fork")
  await page.getByRole("option", { name: /^\/fork / }).click()
  const picker = page.getByRole("dialog", { name: "Fork from message" })
  await expect(picker.getByRole("option")).toHaveText(["Review @agent", "Prompt 0"])
  await picker.getByRole("option", { name: "Prompt 0" }).click()
  const confirmation = page.getByRole("dialog", { name: "Fork from here" })
  await confirmation.getByRole("button", { name: "Cancel" }).click()
  await expect(editor).toHaveText("")
  await expect(attachment).toBeVisible()
  expect(writes).toEqual([])
})

test("an unresolved fork trigger retains the draft and a deployed command receives its arguments", async ({ page }) => {
  const { sessions, writes, errors } = await setupSession(page, undefined, forkHistory)
  const catalog = Promise.withResolvers<void>()
  await page.route("**/api/command?**", async (route) => {
    await catalog.promise
    await route.fulfill({
      json: { location: sessions[0].location, data: [{ name: "fork", description: "Server fork" }] },
    })
  })
  const commands: object[] = []
  await page.route("**/api/session/ses_0/agent", (route) => route.fulfill({ status: 204 }))
  await page.route("**/api/session/ses_0/command", (route) => {
    commands.push(route.request().postDataJSON())
    return route.fulfill({ status: 204 })
  })
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  const send = page.getByRole("button", { name: "Send", exact: true })
  try {
    await page.reload()
    await editor.fill("/fork")
    await send.click()
    await expect(editor).toHaveText("/fork")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(commands).toEqual([])
    catalog.resolve()
    await page.getByRole("button", { name: "Add", exact: true }).click()
    await page.getByRole("menuitem", { name: /Commands/ }).click()
    await expect(page.getByRole("option", { name: "/fork Server fork" })).toBeVisible()
    await page.getByRole("combobox", { name: "Commands", exact: true }).press("Escape")
    await editor.fill("/fork server arguments")
    await send.click()
    await expect.poll(() => commands).toMatchObject([{ name: "fork", text: "server arguments" }])
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(writes).toEqual([])
    expect(errors).toEqual([])
  } finally {
    catalog.resolve()
  }
})

test("forks before the oldest visible prompt and restores its draft through hydration retry", async ({ page }) => {
  const { writes, release, errors } = await setupSession(page, undefined, forkHistory)
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  const header = page.locator("header")
  await expect(header).toContainText("9/9", { useInnerText: false })
  await editor.fill("Keep my draft")
  await selectFork(page)
  const dialog = page.getByRole("dialog", { name: "Fork from here" })
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(editor).toHaveText("Keep my draft")
  expect(writes).toEqual([])
  await selectFork(page)
  await dialog.getByRole("button", { name: "Replace draft and fork" }).click()
  await expect.poll(() => writes).toEqual(["fork msg_02"])
  await page.route(
    "**/api/session/ses_fork/message?**",
    (route) => route.fulfill({ status: 503, body: "History unavailable" }),
    { times: 1 },
  )
  release.resolve()
  await expect(page.getByRole("button", { name: "Options for Fork" })).toBeVisible()
  await expect(editor.locator('[data-mention="agent"]')).toHaveText("@agent")
  await expect(editor).toHaveText("Review @agent")
  await expect(page.getByText("notes.txt", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Retry", exact: true }).click()
  await expect(header).toContainText("2/9", { useInnerText: false })
  await expect(editor).toHaveText("Review @agent")
  await page.getByRole("button", { name: "Recent sessions" }).click()
  await page.getByRole("option", { name: /First/ }).click()
  await expect(header).toContainText("9/9", { useInnerText: false })
  await expect(page.getByText("Prompt 10", { exact: true })).toBeVisible()
  expect(writes).toEqual(["fork msg_02"])
  expect(errors).toEqual([])
})

for (const open of [false, true]) {
  test(`edits during a fork require confirmation before ${open ? "opening" : "keeping"} the created session`, async ({
    page,
  }) => {
    const { writes, release } = await setupSession(page, undefined, forkHistory)
    await selectFork(page)
    await expect.poll(() => writes).toEqual(["fork msg_02"])
    const other = page.locator('[data-component="user-message"]').filter({ hasText: "Prompt 10" })
    await other.locator('[data-slot="user-message-text"]').hover()
    await other.getByRole("button", { name: "More actions" }).click()
    await expect(page.getByRole("menuitem", { name: "Fork from here" })).toBeDisabled()
    await page.keyboard.press("Escape")
    const editor = page.getByRole("textbox", { name: "Message", exact: true })
    await editor.fill("Written during creation")
    release.resolve()
    const dialog = page.getByRole("dialog", { name: "Fork from here" })
    await dialog.getByRole("button", { name: open ? "Replace draft and open fork" : "Cancel" }).click()
    await expect(editor).toHaveText(open ? "Review @agent" : "Written during creation")
    await expect(page.getByRole("button", { name: open ? "Options for Fork" : "Options for First" })).toBeVisible()
    if (!open) {
      await page.getByRole("button", { name: "Recent sessions" }).click()
      await expect(page.getByRole("option", { name: /Fork/ })).toBeVisible()
    }
    expect(writes).toEqual(["fork msg_02"])
  })
}

for (const retire of ["navigation", "timeout"]) {
  test(`ignores a fork response after ${retire}`, async ({ page }) => {
    const { writes, release, forkResponded } = await setupSession(page, undefined, forkHistory)
    await page.clock.install()
    await selectFork(page)
    await expect.poll(() => writes).toEqual(["fork msg_02"])
    if (retire === "timeout") {
      await page.clock.fastForward(30_001)
      await expect(page.getByText(/operation timed out/i)).toBeVisible()
    } else {
      await page.getByRole("button", { name: "Recent sessions" }).click()
      await page.getByRole("option", { name: /Second/ }).click()
    }
    const editor = page.getByRole("textbox", { name: "Message", exact: true })
    await editor.fill("Keep this draft")
    release.resolve()
    await forkResponded
    await expect(
      page.getByRole("button", { name: retire === "timeout" ? "Options for First" : "Options for Second" }),
    ).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(editor).toHaveText("Keep this draft")
    expect(writes).toEqual(["fork msg_02"])
  })
}
