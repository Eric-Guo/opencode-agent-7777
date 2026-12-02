import { expect, test } from "@playwright/test"
import { MODEL_SELECTION_KEY } from "../src/constants/session"
import { enableModelManager, setupProviderSession } from "./provider-connect.fixture"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 provider fixture Electron/44", locale: "en-US" })
if (process.env.PROVIDER_TEST_DIST_URL) test.use({ baseURL: process.env.PROVIDER_TEST_DIST_URL })

test("connects from the empty composer catalog and selects a model published after the save", async ({ page }) => {
  const f = await setupProviderSession(page, [
    { id: "example", name: "Example Cloud", methods: [{ type: "key", label: "API key" }], connections: [] },
    { id: "mcp", name: "MCP only", metadata: { source: "mcp" }, methods: [], connections: [] },
  ])
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep this draft")
  const dialog = await f.open()
  const search = dialog.getByRole("combobox", { name: "Search providers" })
  await expect(search).toBeFocused()
  await expect(dialog.getByRole("option", { name: "Example Cloud" })).toBeVisible()
  await expect(dialog.getByRole("option", { name: "MCP only" })).toHaveCount(0)
  await search.fill("Example")
  await expect(dialog.getByRole("option", { name: /Example Cloud/ })).toBeVisible()
  await search.press("ArrowDown")
  await search.press("Enter")
  await f.button("API key").click()
  const key = dialog.getByLabel("API key", { exact: true })
  await f.button("Save").click()
  await expect(dialog.getByText("Enter a value to continue.")).toBeVisible()
  expect(f.writes).toEqual([])
  await key.fill("fixture-only-key")
  await f.button("Save").click()
  await expect(f.button("Refresh models")).toBeVisible()
  expect(f.writes).toEqual(["key"])
  f.publishModel()
  await f.button("Refresh models").click()
  await expect(dialog.getByRole("button", { name: "Fixture model" })).toBeVisible()
  const storedChoice = () =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), MODEL_SELECTION_KEY)
  expect(await storedChoice()).toBeNull()
  await dialog.getByRole("button", { name: /Fixture model/ }).click()
  expect(await storedChoice()).toEqual({ providerID: "workspace-fixture", modelID: "catalog-test" })
  await expect(f.model).toHaveText("Fixture model")
  await expect(editor).toHaveText("Keep this draft")
  await expect(editor).toBeFocused()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  expect(f.writes).toEqual(["key"])
  expect(f.errors).toEqual([])
})

test("retains manager search and returns focus through both dialog layers", async ({ page }) => {
  const f = await setupProviderSession(page, [
    { id: "env", name: "Environment provider", methods: [{ type: "env", names: ["FIXTURE_ENV"] }], connections: [] },
  ])
  await f.model.click()
  await f.button("Manage models").click()
  const manager = page.getByRole("dialog", { name: "Manage models" })
  const search = manager.getByRole("searchbox")
  await search.fill("preserve")
  await f.button("Connect provider").click()
  const child = page.getByRole("dialog", { name: "Connect provider" })
  await expect(child.getByText("Environment provider")).toBeVisible()
  await page.getByRole("button", { name: "Switch language to 中文", includeHidden: true }).dispatchEvent("click")
  await expect(page.getByRole("combobox", { name: "搜索服务提供商" })).toBeVisible()
  await page.getByRole("button", { name: /English/, includeHidden: true }).dispatchEvent("click")
  await child.getByRole("option", { name: "Environment provider" }).click()
  await expect(child.getByRole("listitem").filter({ hasText: "FIXTURE_ENV" })).toContainText("Not configured")
  await expect(child.getByRole("button", { name: "Add account" })).toHaveCount(0)
  await f.button("Back").click()
  await child.getByRole("combobox").press("Escape")
  await expect(f.button("Connect provider")).toBeFocused()
  await expect(search).toHaveValue("preserve")
  await f.button("Connect provider").press("Escape")
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeFocused()
  expect(f.writes).toEqual([])
})

for (const { session, dismiss } of [
  { session: "First", dismiss: false },
  { session: "First", dismiss: true },
  { session: "Second", dismiss: false },
]) {
  test(`delayed manager in ${session} keeps the draft with Rename ${dismiss ? "closed" : "open"}`, async ({ page }) => {
    const { errors, writes } = await setupSession(page, undefined, [], {
      apiBasePath: "/component-tests",
      beforeOpen: () => enableModelManager(page),
    })
    const managerModule = /\/(?:src\/providers\/models\/manage\.tsx|assets\/manage-[^/]+\.js)(?:\?.*)?$/
    const release = Promise.withResolvers<void>()
    await page.route(managerModule, async (route) => {
      await release.promise
      await route.continue()
    })
    try {
      await page.getByRole("button", { name: "Model", exact: true }).click()
      const loading = page.waitForRequest(managerModule)
      await page.getByRole("button", { name: "Manage models" }).click()
      const request = await loading
      if (session === "Second") {
        await page.getByRole("button", { name: "Recent sessions", exact: true }).click()
        await page.getByRole("option", { name: /Second/ }).click()
      }
      const options = page.getByRole("button", { name: `Options for ${session}` })
      await expect(options).toBeVisible()
      const editor = page.getByRole("textbox", { name: "Message", exact: true })
      await editor.fill("Keep this draft")
      await options.click()
      await page.getByRole("menuitem", { name: "Rename session" }).click()
      const field = page.getByRole("textbox", { name: "Rename session" })
      await expect(field).toBeFocused()
      if (dismiss) {
        await field.press("Escape")
        await editor.focus()
      }
      release.resolve()
      // Join the original module evaluation before checking its deferred dialog open.
      await page.evaluate(async (url) => {
        await import(url)
        await new Promise<number>((resolve) => requestAnimationFrame(resolve))
      }, request.url())
      await expect(dismiss ? editor : field).toBeFocused()
      await expect(page.getByRole("dialog", { name: "Manage models" })).toHaveCount(0)
      if (!dismiss) await field.press("Escape")
      await expect(editor).toHaveText("Keep this draft")
      expect(writes).toEqual([])
      expect(errors).toEqual([])
    } finally {
      release.resolve()
    }
  })
}

test("lets the user correct a rejected key without retaining the prior secret", async ({ page }) => {
  const f = await setupProviderSession(page, [
    {
      id: "example",
      name: "Example Cloud",
      methods: [{ type: "key" }],
      connections: [],
    },
  ])
  const dialog = await f.open()
  await dialog.getByRole("option", { name: /Example Cloud/ }).click()
  await f.button("API key").click()
  const key = dialog.getByLabel("API key", { exact: true })
  f.rejectKey(true)
  await key.fill("invalid-fixture-only-key")
  await key.press("Enter")
  await expect(dialog.getByRole("alert")).toContainText("rejected")
  await expect(key).toHaveValue("")
  f.rejectKey(false)
  await key.fill("fixture-only-key")
  await key.press("Enter")
  await expect(f.button("Done")).toBeVisible()
  expect(f.writes).toEqual(["key", "key"])
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("fixture-only-key")
})

test("confirms account changes by ID and describes the remaining environment connection", async ({ page }) => {
  const f = await setupProviderSession(page, [
    {
      id: "example",
      name: "Example Cloud",
      methods: [{ type: "key" }, { type: "env", names: ["FIXTURE_ENV"] }],
      connections: [
        { type: "credential", id: "a", label: "First account", method: "key" },
        { type: "credential", id: "b", label: "Second account", method: "key" },
        { type: "env", name: "FIXTURE_ENV" },
      ],
    },
  ])
  const dialog = await f.open()
  await dialog.getByRole("option", { name: /Example Cloud/ }).click()
  const row = (label: string) => dialog.getByRole("listitem").filter({ has: page.getByText(label, { exact: true }) })
  await row("Second account").getByRole("button", { name: "Activate" }).click()
  await f.button("Activate").click()
  await expect(row("Second account")).toContainText("Active")
  await row("Second account").getByRole("button", { name: "Rename" }).click()
  await dialog.getByLabel("Account name").fill("Work account")
  await f.button("Rename").click()
  await row("First account").getByRole("button", { name: "Remove" }).click()
  await f.button("Cancel").click()
  expect(f.writes).toEqual(["POST b", "PATCH b"])
  for (const account of ["First account", "Work account"]) {
    await row(account).getByRole("button", { name: "Remove" }).click()
    if (account === "Work account") await expect(dialog.getByText(/last saved account/)).toBeVisible()
    await f.button("Remove").click()
    await expect(row(account)).toHaveCount(0)
  }
  await expect(row("FIXTURE_ENV")).toContainText("Configured")
  await f.button("Add account").click()
  await expect(dialog.getByText("API key", { exact: true }).first()).toBeVisible()
  expect(f.writes).toEqual(["POST b", "PATCH b", "DELETE a", "DELETE b"])
})

for (const mode of ["auto", "code"] as const) {
  test(`settles ${mode} authorization through its server attempt`, async ({ page }) => {
    const f = await setupProviderSession(page, [
      {
        id: "example",
        name: "Example OAuth",
        methods: [{ type: "oauth", id: mode, label: "Fixture OAuth" }],
        connections: [],
      },
    ])
    const dialog = await f.open()
    await dialog.getByRole("option", { name: /Example OAuth/ }).click()
    await f.button("Fixture OAuth").click()
    await expect(dialog.getByRole("link", { name: "Open authorization page" })).toHaveAttribute(
      "href",
      "https://example.invalid/authorize",
    )
    const value = mode === "code" ? "example-code" : "http://localhost/callback?code=example"
    const input =
      mode === "code"
        ? dialog.getByLabel("Authorization code", { exact: true })
        : dialog.getByLabel("Redirect URL", { exact: true })
    await input.fill(value)
    await input.press("Enter")
    await expect(f.button("Refresh models")).toBeVisible()
    expect(f.pasted).toEqual([value])
    expect(f.writes).toEqual(["oauth", "complete"])
    expect(f.errors).toEqual([])
  })
}

test("cancels a pending command when leaving its method", async ({ page }) => {
  const f = await setupProviderSession(page, [
    {
      id: "example",
      name: "Example command",
      methods: [{ type: "command", label: "Command sign-in", id: "cli", command: ["fixture"] }],
      connections: [],
    },
  ])
  const dialog = await f.open()
  await dialog.getByRole("option", { name: /Example command/ }).click()
  await f.button("Command sign-in").click()
  await expect(dialog.getByText("Waiting for fixture command")).toBeVisible()
  await f.button("Back").click()
  await expect.poll(() => f.writes).toEqual(["command", "cancel"])
  expect(f.errors).toEqual([])
})

test("validates the external method form and submits typed conditional answers", async ({ page }) => {
  const f = await setupProviderSession(page, [
    {
      id: "example",
      name: "Example external",
      methods: [
        {
          type: "external",
          id: "account",
          label: "External account",
          form: [
            { key: "region", type: "string", title: "Region", required: true, minLength: 2 },
            {
              key: "count",
              type: "integer",
              title: "Count",
              default: 0,
              when: [{ key: "region", op: "eq", value: "eu" }],
            },
            { key: "ack", type: "external", title: "External setup", url: "https://example.invalid/setup" },
          ],
        },
      ],
      connections: [],
    },
  ])
  const dialog = await f.open()
  await dialog.getByRole("option", { name: /Example external/ }).click()
  await f.button("External account").click()
  await f.button("Continue").click()
  await expect(dialog.getByText("This field is required.", { exact: true }).first()).toBeVisible()
  await dialog.getByLabel("Region", { exact: true }).fill("eu")
  await expect(dialog.getByLabel("Count", { exact: true })).toHaveValue("0")
  await dialog.getByText("I completed this step", { exact: true }).click()
  await f.button("Continue").click()
  await expect(f.button("Refresh models")).toBeVisible()
  expect(f.writes).toEqual(["external"])
})

for (const kind of ["oauth", "command"] as const) {
  test(`finishes a pending ${kind} attempt when the server reports success`, async ({ page }) => {
    const method =
      kind === "oauth"
        ? { type: "oauth" as const, id: "auto", label: "Sign in" }
        : { type: "command" as const, id: "cli", label: "Sign in", command: ["fixture"] }
    const f = await setupProviderSession(
      page,
      [{ id: "example", name: "Example provider", methods: [method], connections: [] }],
      { paste: false },
    )
    const dialog = await f.open()
    await dialog.getByRole("option", { name: "Example provider" }).click()
    await f.button("Sign in").click()
    if (kind === "oauth") {
      await expect(dialog.getByRole("link", { name: "Open authorization page" })).toBeVisible()
      await expect(dialog.getByLabel("Redirect URL", { exact: true })).toHaveCount(0)
    } else await expect(dialog.getByText("Waiting for fixture command")).toBeVisible()
    f.finishAttempt()
    await expect(f.button("Refresh models")).toBeVisible()
    expect(f.writes).toEqual([kind])
    expect(f.errors).toEqual([])
  })
}

test("adding an account keeps the earlier server credential available", async ({ page }) => {
  const f = await setupProviderSession(page, [
    {
      id: "example",
      name: "Example provider",
      methods: [{ type: "key" }],
      connections: [{ type: "credential", id: "existing", label: "Existing account", method: "key" }],
    },
  ])
  const dialog = await f.open()
  await dialog.getByRole("option", { name: "Example provider" }).click()
  await f.button("Add account").click()
  await f.button("API key").click()
  await dialog.getByLabel("API key", { exact: true }).fill("fixture-only-key")
  await f.button("Save").click()
  await f.button("Done").click()
  await expect(f.button("Connect provider")).toBeFocused()
  await f.button("Connect provider").click()
  await dialog.getByRole("option", { name: "Example provider" }).click()
  await expect(dialog.getByText("Existing account", { exact: true })).toBeVisible()
  await expect(dialog.getByText("Added account", { exact: true })).toBeVisible()
  expect(f.writes).toEqual(["key"])
  expect(f.errors).toEqual([])
})
