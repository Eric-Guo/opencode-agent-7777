import { mockEvents, openSettingsSection } from "./session.fixture"
import { expect, test, type Page } from "@playwright/test"

import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { executionExtensions } from "../../nexus-runtime/src/execution-settings"
import type { NexusPreset } from "@opencode/schema/nexus-preset"
import { Configuration } from "../../nexus-runtime/src/configuration"

type Command = { action: string; [key: string]: unknown }

async function fixture(
  page: Page,
  command: (input: Command) => unknown | Promise<unknown>,
  address = "/component-tests/nexus-chat.html",
  workspace = "one",
) {
  let defaultWorkspace = "one"
  await page.route("**/api/7777/**", async (route) => {
    const url = new URL(route.request().url())

    if (url.pathname.includes("/modules/")) return route.fallback()

    if (url.pathname.endsWith("/setup"))
      return route.fulfill({
        json: {
          status: { state: "ready", origin: "https://nexus.example", error: null },
          account: { id: "human", role: "admin" },
        },
      })

    if (url.pathname.endsWith("/connection")) {
      const workspace = url.searchParams.get("workspace") ?? defaultWorkspace

      return route.fulfill({
        json: {
          scope: JSON.stringify(["https://nexus.example", "human", workspace, "agent"]),
          user: "Human",
          agent: "OpenCode",
          workspace,
          model: "provider/model",
          runner: "runner",
        },
      })
    }

    if (url.pathname.endsWith("/choices"))
      return route.fulfill({
        json: {
          models: ["provider/model"],
          runners: [{ id: "runner", name: "Local" }],
          approvals: ["ask", "rules", "bypass"],
          modes: { available: true, code_mode: true, subagent: true, code_mode_available: true },
        },
      })

    if (/\/chats\/[^/]+$/.test(url.pathname))
      return route.fulfill({
        json: {
          ...(url.searchParams.get("schedule") === "defaults" && {
            scheduleDefaults: await command({
              action: "schedule.defaults",
              workspace,
              conversation: url.pathname.split("/").at(-1),
            }),
          }),
          turns: [],
          pending: [],
          busy: false,
          decisions: [],
          problem: null,
          detail: {
            title: "Navigation chat",
            runner: "runner",
            archived: false,
            owned: false,
            active: null,
            version: 0,
          },
        },
      })

    if (url.pathname.endsWith("/stream"))
      return route.fulfill({ contentType: "text/event-stream", body: "event: ready\ndata: {}\n\n" })

    if (url.pathname.endsWith("/chats"))
      return route.fulfill({ json: { items: [{ id: "conversation", title: "Fixture" }], next: null } })

    if (url.pathname.endsWith("/settings/kernel-tools")) return route.fulfill({ json: [] })

    if (url.pathname.endsWith("/manage")) {
      const input = route.request().postDataJSON() as Command

      if (input.action === "workspace.list")
        return route.fulfill({
          json: {
            selected: defaultWorkspace,
            items: [
              { public_id: "one", name: "First workspace", dedicated: true },
              { public_id: "two", name: "Shared workspace", dedicated: false },
            ],
          },
        })

      const result = await command(input)
      if (result instanceof Error) return route.fulfill({status: 503, json: {error: result.message}})
      if (input.action === "workspace.use") defaultWorkspace = String(input.workspace)
      return route.fulfill({json: result})
    }

    return route.fulfill({ json: {} })
  })
  await page.goto(address)
  if (address.includes("/panels/")) await expect(page.getByRole("dialog")).toBeVisible()
  else await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toHaveValue(workspace)
}

test("the Workspaces list marks the current and saved default workspaces independently", async ({ page }) => {
  let refuse = true
  const writes: unknown[] = []
  await fixture(
    page,
    (input) => {
      if (input.action !== "workspace.use") return []
      writes.push(input.workspace)
      if (input.workspace === "two" && refuse) return new Error("Workspace save refused")
      return { public_id: input.workspace }
    },
    "/component-tests/nexus-chat.html#/workspaces/one/conversations/conversation",
  )
  const panel = page.getByRole("dialog", { name: "Workspaces", exact: true })
  const row = (name: string) => panel.locator('[data-component="settings-row"]').filter({ hasText: name })
  const save = (name: string) => row(name).getByRole("button", { name: "Use as default" })
  const current = (name: string) => row(name).getByText("Current workspace", { exact: true })
  const savedDefault = (name: string) => row(name).getByText("Default workspace", { exact: true })
  const picker = page.getByRole("combobox", { name: "Workspace", exact: true })

  await openSettingsSection(page, "Workspaces")
  await expect(current("First workspace")).toBeVisible()
  await expect(savedDefault("First workspace")).toBeVisible()
  await save("First workspace").click()
  await expect(panel.getByRole("status")).toHaveText("Default workspace saved.")
  await panel.getByRole("button", { name: "Back to conversation" }).click()
  await expect(page).toHaveURL(/#\/workspaces\/one\/conversations\/conversation$/)

  await openSettingsSection(page, "Workspaces")
  await save("Shared workspace").click()
  await expect(panel.getByRole("alert")).toHaveText("Workspace save refused")
  await expect(page).toHaveURL(/#\/workspaces\/one\/panels\/workspaces$/)
  await expect(current("First workspace")).toBeVisible()
  await expect(savedDefault("First workspace")).toBeVisible()

  refuse = false
  await save("Shared workspace").click()
  await expect(panel.getByRole("status")).toHaveText("Default workspace saved.")
  await expect(page).toHaveURL(/#\/workspaces\/two\/panels\/workspaces$/)
  await expect(current("Shared workspace")).toBeVisible()
  await expect(savedDefault("Shared workspace")).toBeVisible()
  await expect(current("First workspace")).toHaveCount(0)
  await expect(savedDefault("First workspace")).toHaveCount(0)
  await panel.getByRole("button", { name: "Back to conversation" }).click()
  await expect(picker).toHaveValue("two")
  await expect(page).toHaveURL(/#\/workspaces\/two$/)
  await page.reload()
  await expect(picker).toHaveValue("two")
  await picker.selectOption("one")
  await expect(picker).toHaveValue("one")
  await openSettingsSection(page, "Workspaces")
  await expect(current("First workspace")).toBeVisible()
  await expect(current("Shared workspace")).toHaveCount(0)
  await expect(savedDefault("Shared workspace")).toBeVisible()
  await expect(savedDefault("First workspace")).toHaveCount(0)

  await save("First workspace").click()
  await expect(savedDefault("First workspace")).toBeVisible()
  await expect(savedDefault("Shared workspace")).toHaveCount(0)
  expect(writes).toEqual(["one", "two", "two", "one"])
})

test("settings panels share the Plugins column, keep their headers in view and stack narrow fields", async ({ page }) => {
  await fixture(page, (input) => input.action === "extension.list" ? [] : { packages: [] })
  await openSettingsSection(page, "Plugins")
  const panel = page.getByRole("dialog")
  const header = panel.locator(".nexus-panel-header")
  const reference = await header.boundingBox()
  expect(reference).not.toBeNull()
  await openSettingsSection(page, "Workspaces")
  const workspaceHeader = await header.boundingBox()
  expect(workspaceHeader?.x).toBe(reference?.x)
  expect(workspaceHeader?.width).toBe(reference?.width)

  const field = panel.getByLabel("New dedicated workspace")
  const label = panel.getByText("New dedicated workspace", { exact: true })
  const fieldBounds = async () => {
    const [text, input] = await Promise.all([label.boundingBox(), field.boundingBox()])
    if (!text || !input) throw new Error("Workspace field is missing")
    return { text, input }
  }
  const wide = await fieldBounds()
  expect(wide.input.x).toBeGreaterThanOrEqual(wide.text.x + wide.text.width)
  await expect(field).toHaveAttribute("data-slot", "text-input-v2-input")

  await page.setViewportSize({ width: 1280, height: 320 })
  const body = panel.locator(".nexus-management-body")
  await body.evaluate((node) => node.scrollTo(0, node.scrollHeight))
  const heading = header.getByRole("heading", { name: "Workspaces", exact: true })
  await expect(heading).toBeInViewport()
  await page.setViewportSize({ width: 1280, height: 720 })

  const tabs = panel.getByRole("tablist", { name: "Settings sections" })
  const workspaces = tabs.getByRole("tab", { name: "Workspaces", exact: true })
  const bots = tabs.getByRole("tab", { name: "Bots", exact: true })
  await expect(workspaces).toHaveAttribute("aria-selected", "true")
  await workspaces.press("ArrowDown")
  await expect(bots).toBeFocused()
  await expect(workspaces).toHaveAttribute("aria-selected", "true")
  await bots.press("Enter")
  await expect(bots).toHaveAttribute("aria-selected", "true")
  await openSettingsSection(page, "Workspaces")

  await page.setViewportSize({ width: 390, height: 844 })
  const picker = panel.getByRole("button", { name: "Settings sections" })
  await expect(picker).toHaveText("Workspaces")
  await picker.click()
  await expect(page.getByRole("menuitemradio", { name: "Workspaces", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  )
  await page.keyboard.press("Escape")
  await expect(picker).toBeFocused()
  await expect(panel).toBeVisible()
  await openSettingsSection(page, "Plugins")
  await expect(picker).toHaveText("Plugins")
  await openSettingsSection(page, "Workspaces")
  const narrow = await fieldBounds()
  expect(narrow.input.x).toBe(narrow.text.x)
  expect(narrow.input.y).toBeGreaterThanOrEqual(narrow.text.y + narrow.text.height)
  expect(await body.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
})

test("opens account setup from the gear when unpaired", async ({ page }) => {
  await page.route("**/api/7777/connection*", (route) =>
    route.fulfill({ status: 503, json: { error: "Pair this agent" } }),
  )
  await page.route("**/api/7777/setup", (route) =>
    route.fulfill({ json: { status: { state: "unpaired" }, account: null } }),
  )
  await page.goto("/component-tests/nexus-chat.html")
  await expect(page.getByRole("button", { name: "Reconnect", exact: true })).toBeEnabled()
  const gear = page.getByRole("button", { name: "Settings", exact: true })
  await gear.click()
  await expect(page.getByRole("dialog", { name: "Settings & account" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Pair agent" })).toBeVisible()
  await expect(page.getByRole("tab", { name: "Workspaces", exact: true })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(gear).toBeFocused()
})

test("empty provider catalogs accept a new definition and trim API keys", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 })
  const writes: Command[] = []
  let version = 0
  const provider = () => ({
    id: "example",
    display_name: "Example",
    credentials: "api_key",
    models: 0,
    lock_version: version,
  })

  await fixture(page, (input) => {
    if (input.action !== "platform.command") return {}
    const operation = input.operation as Command

    if (operation.action === "provider.list") return version ? [provider()] : []
    if (operation.action === "provider.configuration") return { provider: provider(), models: [] }
    writes.push(operation)
    if (operation.action === "provider.definition.set") {
      if (writes.length === 1) return new Error("Definition refused")
      version++
    }
    return {}
  })
  await openSettingsSection(page, "Providers")
  await page.getByRole("button", { name: "Add provider", exact: true }).click()
  const id = page.getByRole("textbox", { name: "Provider ID" })
  const definition = page.getByRole("textbox", { name: "Provider definition" })
  const save = page.getByRole("button", { name: "Save definition" })
  await id.fill("example")
  await definition.fill('{"name":"Example"}')
  await save.click()
  await expect(page.getByText("Definition refused")).toBeVisible()
  await expect(id).toHaveValue("example")
  await expect(definition).toHaveValue(/"Example"/)
  await save.click()
  await page.getByRole("button", { name: "Configure provider" }).click()
  await definition.fill('{"name":"Edited"}')
  await save.click()
  const key = page.getByLabel("API key", { exact: true })
  const saveKey = page.getByRole("button", { name: "Save API key" })
  await key.fill("   ")
  await expect(saveKey).toBeDisabled()
  await key.fill("  fixture-key  ")
  await saveKey.click()
  await expect(key).toHaveValue("")
  expect(writes).toEqual([
    { action: "provider.definition.set", id: "example", definition: { name: "Example" }, expected_lock_version: null },
    { action: "provider.definition.set", id: "example", definition: { name: "Example" }, expected_lock_version: null },
    { action: "provider.definition.set", id: "example", definition: { name: "Edited" }, expected_lock_version: 1 },
    { action: "provider.key.install", id: "example", api_key: "fixture-key" },
  ])
})

test("connects a provider from an empty composer catalog and selects its published model", async ({ page }) => {
  let installed = false
  let published = false
  const example = () => ({
    id: "example",
    display_name: "Example",
    credentials: "api_key",
    enabled: installed,
    configured: installed,
    models: published ? 1 : 0,
    lock_version: 0,
  })
  const codex = { ...example(), id: "codex_subscription", display_name: "Codex", credentials: "oauth_tokens" }
  const writes: Command[] = []
  await fixture(page, (input) => {
    if (input.action !== "platform.command") return []
    const op = input.operation as Command
    if (op.action === "provider.list") return [codex, example()]
    if (op.action === "provider.configuration") return { provider: op.id === codex.id ? codex : example(), models: [] }
    writes.push(op)
    if (op.action === "provider.authorization.start")
      return {
        public_id: "device-session",
        progress: "awaiting_user",
        state: "pending",
        user_code: "TEST-CODE",
        verification_uri: "https://provider.example/device",
      }
    if (op.action === "provider.authorization.session")
      return {
        public_id: "device-session",
        progress: "finished",
        state: "succeeded",
        verification_uri: null,
        user_code: null,
      }
    if (op.action === "provider.key.install") {
      if (op.api_key === "rejected") return new Error("Key rejected")
      installed = true
    }
    return {}
  })
  await page.route("**/api/7777/choices", (route) =>
    route.fulfill({
      json: {
        models: installed && published ? ["example/new", "other/new"] : [],
        runners: [],
        approvals: ["ask"],
      },
    }),
  )
  await page.reload()
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep this draft")
  await page.getByRole("button", { name: "Run settings" }).click()
  await page.getByRole("button", { name: "Connect provider", exact: true }).click()
  const search = page.getByRole("searchbox", { name: "Search providers" })
  await expect(search).toBeVisible()
  await search.press("Escape")
  await expect(editor).toBeFocused()
  await page.getByRole("button", { name: "Run settings" }).click()
  await page.getByRole("button", { name: "Connect provider", exact: true }).click()
  await search.fill("codex subscription")
  const codexHeading = page.getByRole("heading", { name: "Codex", exact: true })
  await expect(codexHeading.locator("use")).toHaveAttribute("href", /#openai$/)
  const configure = page.getByRole("button", { name: "Configure provider" })
  await configure.click()
  await expect(search).toBeHidden()
  const back = page.getByRole("button", { name: "Back to providers" })
  await expect(back).toBeVisible()
  const key = page.getByLabel("API key", { exact: true })
  await expect(key).toBeHidden()
  const authorize = page.getByRole("button", { name: "Start provider authorization" })
  await authorize.click()
  const verification = page.getByRole("link", { name: "Authorize provider" })
  await expect(verification).toHaveAttribute("href", "https://provider.example/device")
  await expect(verification).toHaveAttribute("target", "_blank")
  await expect(verification).toHaveAttribute("rel", "noopener noreferrer")
  await page.getByRole("button", { name: "Check authorization" }).click()
  await expect(page.getByText("finished · succeeded")).toBeVisible()
  await expect(verification).toBeHidden()
  await back.click()
  await expect(configure).toBeFocused()
  await expect(search).toHaveValue("codex subscription")
  await search.fill("no matching provider")
  await expect(page.getByText("No providers match your search.")).toBeVisible()
  await search.fill("EXAMPLE")
  await configure.click()
  await expect(authorize).toBeHidden()
  const save = page.getByRole("button", { name: "Save API key" })
  await key.fill("rejected")
  await save.click()
  await expect(page.getByRole("alert")).toContainText("Key rejected")
  await expect(key).toHaveValue("")
  await key.fill(" fixture ")
  await save.click()
  const models = page.getByRole("combobox", { name: "Use model in conversation" })
  await expect(models).toBeDisabled()
  published = true
  await page.getByRole("button", { name: "Refresh models", exact: true }).click()
  await expect(models.locator("option")).toHaveCount(2)
  await models.selectOption("example/new")
  await expect(page.getByRole("dialog", { name: "Providers" })).toBeHidden()
  const runSettings = page.getByRole("button", { name: "Run settings" })
  await expect(runSettings).toHaveText("example/new")
  await expect(runSettings.locator('[data-component="custom-managed-provider-icon"]')).toBeVisible()
  await expect(editor).toHaveText("Keep this draft")
  await expect(editor).toBeFocused()
  expect(writes).toEqual([
    { action: "provider.authorization.start", id: codex.id },
    { action: "provider.authorization.session", id: codex.id, session: "device-session" },
    { action: "provider.key.install", id: "example", api_key: "rejected" },
    { action: "provider.key.install", id: "example", api_key: "fixture" },
  ])
})

test("uncertain package writes lock the inventory until a fresh read succeeds", async ({ page }) => {
  let listFailure = false
  let accepted = false
  let pluginEnabled = true

  await fixture(page, (command) => {
    if (command.action === "extension.list")
      return [
        {
          id: "package-fixture",
          name: "Fixture plugin",
          enabled: pluginEnabled,
          ready: true,
          diagnostics: [],
          configuration_schema: {},
          configuration: {},
          configuration_version: 0,
          tools: [],
        },
      ]
    if (command.action === "extension.configure") {
      pluginEnabled = Boolean((command.change as Command).enabled)
      return { applied: true }
    }
    const input = command.input as Command | undefined

    if (command.name !== "packages") return {}
    if (input?.action === "package.list") {
      if (listFailure) return new Error("Inventory unavailable")
      return {
        packages: [
          { name: "first", version: "1" },
          { name: "second", version: "2" },
        ],
      }
    }
    if (input?.action === "package.check") return new Error("Check unavailable")
    if (input?.action === "package.activate") {
      listFailure = true
      return accepted ? { applied: true } : new Error("Activation response lost")
    }
    return {}
  })

  await page.route("**/api/7777/manage", async (route) => {
    const command = route.request().postDataJSON() as Command
    const input = command.input as Command | undefined

    if (command.name === "packages" && input?.action === "package.rollback")
      return route.fulfill({ status: 409, json: { error: "Rollback refused" } })
    return route.fallback()
  })

  await openSettingsSection(page, "Plugins")
  const plugins = page.getByRole("dialog", { name: "Plugins", exact: true })
  const version = plugins.getByLabel("Installed version")
  const activate = plugins.getByRole("button", { name: "Activate version" })
  const refresh = plugins.getByRole("button", { name: "Refresh", exact: true })
  const check = plugins.getByRole("button", { name: "Check version" })
  const rollback = plugins.getByRole("button", { name: "Roll back" })
  const disable = plugins.getByRole("button", { name: "Disable package" })
  const install = plugins.getByRole("button", { name: "Install candidate" })

  await version.selectOption("first/1")
  await check.click()
  await expect(page.getByText("Check unavailable")).toBeVisible()
  await rollback.click()
  await expect(page.getByText("Rollback refused")).toBeVisible()
  await activate.click()
  await expect(page.getByText("Activation response lost")).toBeVisible()
  await version.selectOption("second/2")
  for (const action of [activate, check, rollback, disable, install]) await expect(action).toBeDisabled()
  const plugin = plugins.getByRole("switch", { name: "Enable Fixture plugin" })
  await expect(plugin).toBeEnabled()
  await plugin.press("Space")
  await expect(plugin).not.toBeChecked()
  expect(pluginEnabled).toBe(false)
  await expect(activate).toBeDisabled()
  await refresh.click()
  await expect(page.getByText("Inventory unavailable")).toBeVisible()
  await expect(activate).toBeDisabled()
  listFailure = false
  await refresh.click()
  await expect(activate).toBeEnabled()
  await expect(install).toBeEnabled()

  accepted = true
  await activate.click()
  await expect(page.getByText("Inventory unavailable")).toBeVisible()
  await expect(activate).toBeDisabled()
  await expect(install).toBeDisabled()
})

test("package activation clears its accepted override and preserves later edits", async ({ page }) => {
  const writes: Command[] = []
  let accept: (() => void) | undefined

  await fixture(page, async (command) => {
    if (command.action === "extension.list") return []
    const input = command.input as Command | undefined
    if (command.name !== "packages") return {}
    if (input?.action === "package.list")
      return { packages: [{ name: "demo", version: "1" }, { name: "other", version: "1" }] }
    if (input?.action !== "package.activate") return {}

    writes.push(input)
    if (writes.length === 3)
      await new Promise<void>((resolve) => {
        accept = resolve
      })
    return { applied: true }
  })

  await openSettingsSection(page, "Plugins")
  await page.getByLabel("Installed version").selectOption("demo/1")
  const config = page.getByLabel("Activation configuration")
  const activate = page.getByRole("button", { name: "Activate version" })
  await config.fill("{")
  await expect(activate).toBeDisabled()
  await page.getByLabel("Installed version").selectOption("other/1")
  await expect(config).toHaveValue("{}")
  await page.getByLabel("Installed version").selectOption("demo/1")
  await config.fill('{"initial":true}')
  await activate.click()
  await activate.click()
  await config.fill("{ }")
  await activate.click()
  await expect.poll(() => writes.length).toBe(3)
  await config.fill('{"later":true}')
  accept!()
  await activate.click()
  await expect.poll(() => writes.length).toBe(4)
  expect(writes.map((write) => write.configuration)).toEqual([{ initial: true }, undefined, {}, { later: true }])
  expect(writes[1]).not.toHaveProperty("configuration")
})

test("an unconfirmed upgrade polls after reload until the matching receipt arrives", async ({ page }) => {
  const writes: Command[] = []
  let operation: Record<string, unknown> | null = null
  const receipt = (id: string, key: unknown, release: string) => ({
    id,
    idempotency_key: key,
    target: { release },
    status: "succeeded",
    phase: "complete",
    completed_at: "2030-01-01T00:00:00Z",
  })
  await fixture(page, (input) => {
    if (input.action !== "platform.command") return {}
    const command = input.operation as Command

    if (command.action === "deployment.upgrade") {
      writes.push(command)
      operation = receipt("other", "other-key", "v1")
      return new Error("Lost upgrade response")
    }
    if (command.action === "deployment.log") return { entries: [], next_cursor: null, operation }
    return {
      supported: true,
      sources: [],
      installed: null,
      candidate: { release: "v2", images: [] },
      preflight: { ready: true, backup: true, checks: [] },
      active_operation: null,
      last_operation: operation,
    }
  })

  await openSettingsSection(page, "Updates")
  await page.getByRole("button", { name: "Check release and requirements" }).click()
  await page.getByText("Install checked release", { exact: true }).click()
  await page.getByRole("button", { name: "Confirm installation" }).click()
  await expect(page.getByText("Lost upgrade response")).toBeVisible()
  await page.reload()
  const retry = page.getByRole("button", { name: "Retry checked installation" })
  await expect(page.getByRole("heading", { name: "v1 · succeeded" })).toBeVisible()
  await expect(retry).toBeVisible()
  operation = receipt("upgrade", writes[0].key, "v2")
  await expect(page.getByRole("heading", { name: "v2 · succeeded" })).toBeVisible()
  await expect(retry).toBeHidden()
  expect(writes).toHaveLength(1)
})

test("collapsing a provider's models keeps the model draft and provider actions available", async ({ page }) => {
  const provider = { id: "example", display_name: "Example", models: 1, configured: true, enabled: true }
  await fixture(page, (input) => {
    if (input.action !== "platform.command") return {}
    const operation = input.operation as Command

    if (operation.action === "provider.list") return [provider]
    if (operation.action === "provider.configuration" && operation.id === provider.id)
      return { provider, models: [{ model: "example-model", source: "configured" }] }
    return {}
  })
  await openSettingsSection(page, "Providers")
  await page.getByRole("button", { name: "Configure provider" }).click()
  const toggle = page.getByRole("button", { name: "Models", exact: true })
  const edit = page.getByRole("button", { name: "Edit", exact: true })
  await edit.click()
  const draft = page.getByRole("textbox", { name: "Model ID" })
  await draft.fill("draft-model")
  await toggle.press("Enter")
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await expect(edit).toBeHidden()
  await expect(page.getByRole("button", { name: "Disable provider" })).toBeEnabled()
  await toggle.press("Space")
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await expect(edit).toBeVisible()
  await expect(draft).toHaveValue("draft-model")
})

test.describe("Electron header", () => {
  test.use({ userAgent: "Mozilla/5.0 Electron/44.0.0" })

  test("drags the active header while leaving the workspace picker and settings controls interactive", async ({ page }) => {
    await fixture(page, () => ({}), "/component-tests/nexus-chat.html#/workspaces/one/conversations/conversation")
    const header = page.locator('[data-slot="session-header"]')
    const workspace = header.getByRole("combobox", { name: "Workspace", exact: true })
    const gear = header.getByRole("button", { name: "Settings", exact: true })
    await expect(page.getByRole("navigation", { name: "Nexus administration" })).toHaveCount(0)
    await expect(header).toHaveCSS("app-region", "drag")
    await expect(workspace).toHaveCSS("app-region", "no-drag")
    await expect(header.getByRole("button", { name: "Navigation chat", exact: true })).toHaveCSS("app-region", "no-drag")
    await gear.click()
    const panel = page.getByRole("dialog", { name: "Conversation preferences", exact: true })
    await expect(panel.locator(".nexus-settings-top")).toHaveCSS("app-region", "drag")
    await expect(panel.getByRole("button", { name: "Back to conversation" })).toHaveCSS("app-region", "no-drag")
    await expect(header).toHaveCSS("app-region", "none")
    await page.keyboard.press("Escape")
    await expect(gear).toBeFocused()
    await expect(header).toHaveCSS("app-region", "drag")
  })
})

test("switches workspaces and retains plugin secrets until explicitly changed", async ({ page }) => {
  const writes: Command[] = []

  const extension = {
    id: "fixture",
    name: "Fixture plugin",
    description: "Test fields",
    enabled: true,
    active: true,
    ready: true,
    restart_required: false,
    configuration_version: 1,
    diagnostics: [],
    tools: [],
    configuration: { count: 2, payload: { old: true } },
    configuration_schema: {
      type: "object",
      properties: {
        token: { type: "string", writeOnly: true },
        count: { type: "integer" },
        payload: { type: "object" },
      },
    },
  }

  await fixture(page, (input) => {
    if (input.action === "extension.list") return [extension]

    if (input.action === "extension.call") return { packages: [] }
    writes.push(input)

    return { saved: true, applied: true }
  })
  await page.getByRole("combobox", { name: "Workspace", exact: true }).selectOption("two")
  await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toHaveValue("two")
  await openSettingsSection(page, "Plugins")
  const plugin = page.getByRole("button", { name: "Fixture plugin", exact: true })
  await expect(plugin).toHaveAttribute("aria-expanded", "false")
  await plugin.click()
  await expect(plugin).toHaveAttribute("aria-expanded", "true")
  await page.getByRole("spinbutton", { name: "count", exact: true }).fill("3")
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(page.getByRole("spinbutton", { name: "count", exact: true })).toHaveValue("3")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toEqual({
    action: "extension.configure",
    change: { id: "fixture", operations: [{ op: "set", path: ["count"], value: 3 }] },
  })
  await page.getByRole("textbox", { name: "token", exact: true }).fill("replacement")
  await page.getByRole("button", { name: "Discard", exact: true }).click()
  await expect(page.getByRole("textbox", { name: "token", exact: true })).toHaveValue("")
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole("button", { name: "Back to conversation" })).toBeVisible()
  expect(await page.locator(".nexus-management-body").evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
    await page.locator(".nexus-management-body").evaluate((element) => element.clientWidth),
  )
  await plugin.click()
  await expect(plugin).toHaveAttribute("aria-expanded", "false")
  await expect(page.getByRole("spinbutton", { name: "count", exact: true })).toHaveCount(0)
  await openSettingsSection(page, "Workspaces")
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await page.getByRole("combobox", { name: "Workspace", exact: true }).selectOption("one")
  await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toHaveValue("one")
})

test("clearing a nullable plugin field restores its default rather than saving null", async ({ page }) => {
  const writes: Command[] = []
  await fixture(
    page,
    (input) => {
      if (input.action === "extension.list")
        return [
          {
            id: "fixture",
            name: "Fixture plugin",
            active: true,
            enabled: true,
            ready: true,
            configuration_version: 1,
            configuration_schema: {
              type: "object",
              properties: {
                endpoint: { type: ["string", "null"], default: "inherited" },
              },
            },
            configuration: { endpoint: "custom" },
            diagnostics: [],
            tools: [],
            commands: [],
            restart_required: false,
          },
        ]
      if (input.action === "extension.configure") writes.push(input)
      return { packages: [], saved: true, applied: true }
    },
    "/component-tests/nexus-chat.html#/workspaces/one/panels/plugins/fixture",
  )
  await page.getByRole("textbox", { name: "endpoint", exact: true }).fill("")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toEqual({
    action: "extension.configure",
    change: { id: "fixture", operations: [{ op: "unset", path: ["endpoint"] }] },
  })
})

test("switching plugins replaces configuration fields and discards the previous plugin's draft", async ({ page }) => {
  const writes: Command[] = []
  await fixture(
    page,
    (input) => {
      if (input.action === "extension.list")
        return [
          { id: "first", name: "First plugin", key: "endpoint", value: "original" },
          { id: "second", name: "Second plugin", key: "directory", value: "saved" },
        ].map((row) => ({
          id: row.id,
          name: row.name,
          active: true,
          enabled: true,
          ready: true,
          configuration_version: 1,
          configuration_schema: { type: "object", properties: { [row.key]: { type: "string" } } },
          configuration: { [row.key]: row.value },
          diagnostics: [],
          tools: [],
          commands: [],
          restart_required: false,
        }))
      if (input.action === "extension.configure") writes.push(input)
      return { packages: [], saved: true, applied: true }
    },
    "/component-tests/nexus-chat.html#/workspaces/one/panels/plugins/first",
  )
  await page.getByRole("textbox", { name: "endpoint", exact: true }).fill("unsaved")
  await page.getByRole("button", { name: "Second plugin", exact: true }).click()
  await expect(page.getByRole("textbox", { name: "endpoint", exact: true })).toHaveCount(0)
  await page.getByRole("textbox", { name: "directory", exact: true }).fill("updated")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toEqual({
    action: "extension.configure",
    change: { id: "second", operations: [{ op: "set", path: ["directory"], value: "updated" }] },
  })
  await page.getByRole("button", { name: "First plugin", exact: true }).click()
  await expect(page.getByRole("textbox", { name: "endpoint", exact: true })).toHaveValue("original")
  await expect(page.getByRole("textbox", { name: "directory", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled()
})

test("plugin maps expose saved entries alongside declared properties", async ({ page }) => {
  const writes: Command[] = []
  await fixture(
    page,
    (input) => {
      if (input.action === "extension.list")
        return [
          {
            id: "fixture",
            name: "Fixture plugin",
            active: true,
            enabled: true,
            ready: true,
            configuration_version: 1,
            configuration_schema: {
              type: "object",
              properties: {
                servers: {
                  type: "object",
                  properties: { primary: { type: "string" } },
                  additionalProperties: { type: "string" },
                },
              },
            },
            configuration: { servers: { primary: "first", extra: "saved" } },
            diagnostics: [],
            tools: [],
            commands: [],
            restart_required: false,
          },
        ]
      if (input.action === "extension.configure") writes.push(input)
      return { packages: [], saved: true, applied: true }
    },
    "/component-tests/nexus-chat.html#/workspaces/one/panels/plugins/fixture",
  )
  await expect(page.getByRole("textbox", { name: "primary", exact: true })).toHaveValue("first")
  await page.getByRole("textbox", { name: "extra", exact: true }).fill("updated")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toEqual({
    action: "extension.configure",
    change: { id: "fixture", operations: [{ op: "set", path: ["servers", "extra"], value: "updated" }] },
  })
})

test("rejects invalid configuration JSON and distinguishes inherited fallback from an empty list", async ({ page }) => {
  const writes: Command[] = []
  await fixture(page, (input) => {
    if (input.action === "extension.list") return []

    if (input.action === "preset.list")
      return { presets: [], main_preset_public_id: "", default_bot_preset_public_id: "" }
    if (input.action === "preset.tools") return {tools: [], mcp_connections: []}
    writes.push(input)

    return {
      public_id: "saved",
      name: "Fixture",
      description: "Test",
      configuration: (input.value as { configuration: unknown }).configuration,
      role: null,
    }
  })
  await openSettingsSection(page, "Presets")
  await page.getByRole("button", { name: "New Preset", exact: true }).click()
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Fixture")
  await page.getByRole("textbox", { name: "Description", exact: true }).fill("Test")
  await page.getByRole("combobox", { name: "Fallback policy", exact: true }).selectOption("none")
  const advanced = page.getByRole("textbox", { name: "Advanced configuration, including MCP selections" })
  await expect(advanced).toHaveValue(/"fallback_models": \[\]/)
  await advanced.fill("{")
  await page.getByRole("button", { name: "Save Preset", exact: true }).click()
  expect(writes).toEqual([])
  await advanced.fill('{"fallback_models":[]}')
  await page.getByRole("button", { name: "Save Preset", exact: true }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect((writes[0].value as { configuration: unknown }).configuration).toEqual({ fallback_models: [] })
  await page.getByRole("combobox", { name: "Fallback policy", exact: true }).selectOption("inherit")
  await page.getByRole("button", { name: "Save Preset", exact: true }).click()
  await expect.poll(() => writes.length).toBe(2)
  expect((writes[1].value as { configuration: unknown }).configuration).toEqual({ fallback_models: null })
})

test("loads extension modules with relative imports and replaces and disables their contributions", async ({
  page,
}) => {
  let enabled = true
  let version = "v1"
  await page.route("**/api/7777/modules/**", async (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: route.request().url().endsWith("label.js")
        ? `export const label = ${JSON.stringify("Module " + version + " ready")}`
        : `import { label } from './label.js'; export function register(ui) { ui.slots.register('settings.section', { id: 'fixture' }, () => { const element = document.createElement('p'); element.textContent = label; return { element }; }); }`,
    }),
  )
  await fixture(page, (input) => {
    if (input.action === "extension.list")
      return [
        {
          id: "fixture",
          name: "Fixture plugin",
          description: "Module test",
          active: enabled,
          enabled,
          ready: true,
          configuration_version: 1,
          configuration_schema: { type: "object", properties: {} },
          configuration: {},
          diagnostics: [],
          tools: [],
          restart_required: false,
          webui: { version, entry: "index.js" },
        },
      ]

    if (input.action === "extension.configure") {
      enabled = false

      return {}
    }

    if (input.action === "extension.call") return { packages: [] }

    if (input.action === "settings.read")
      return {
        default_model: null,
        fallback_models: [],
        kernel_tools: [],
        subagent_default: true,
        adaptations: "auto",
        adaptations_dir: null,
        conversation_title_model: null,
      }

    if (input.action === "persona.read") return { content: "" }

    return {}
  })
  await openSettingsSection(page, "Plugins")
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await openSettingsSection(page, "Settings & account")
  await expect(page.getByText("Module v1 ready", { exact: true })).toBeVisible()
  version = "v2"
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await openSettingsSection(page, "Plugins")
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await openSettingsSection(page, "Settings & account")
  await expect(page.getByText("Module v2 ready", { exact: true })).toBeVisible()
  await expect(page.getByText("Module v1 ready", { exact: true })).toHaveCount(0)
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await openSettingsSection(page, "Plugins")
  const toggle = page.getByRole("switch", { name: "Enable Fixture plugin", exact: true })
  await expect(toggle).toBeEnabled()
  await expect(toggle).toBeChecked()
  await toggle.press("Space")
  await expect(toggle).not.toBeChecked()
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await openSettingsSection(page, "Settings & account")
  await expect(page.getByText("Module v2 ready", { exact: true })).toHaveCount(0)
})

test("failed browser modules stay failed until their version changes or they are re-enabled", async ({ page }) => {
  let version = "v1"
  let enabled = true
  let reads = 0
  await page.route("**/api/7777/modules/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export function register(ui) {
      document.documentElement.dataset.moduleRegistrations = String(Number(document.documentElement.dataset.moduleRegistrations ?? 0) + 1);
      ui.slots.register('sidebar.panellist', { id: 'fixture', label: 'Recovered module' }, () => ({element: document.createElement('p')}));
      ui.slots.register('main', { id: 'fixture' }, () => {
        const element = document.createElement('p'); element.textContent = 'Module content'; return { element };
      });
      ui.slots.register('conversation.header.utilities', { id: 'utility' }, (props) => {
        const element = document.createElement('button'); element.textContent = 'View module for ' + props.workspace;
        element.onclick = () => ui.navigate('fixture'); return { element };
      });
      ${version === "v1" ? "throw new Error('registration failed');" : ""}
    }`,
    }),
  )
  await fixture(
    page,
    (input) => {
      if (input.action === "extension.list") {
        reads++
        return [
          {
            id: "fixture",
            name: "Fixture plugin",
            active: enabled,
            enabled,
            ready: true,
            configuration_version: 1,
            configuration_schema: { type: "object", properties: {} },
            configuration: {},
            diagnostics: [],
            tools: [],
            commands: [],
            restart_required: false,
            webui: { version, entry: "index.js" },
          },
        ]
      }
      return { packages: [] }
    },
    "/component-tests/nexus-chat.html#/workspaces/one/panels/plugins/fixture",
  )
  const registrations = () => page.evaluate(() => Number(document.documentElement.dataset.moduleRegistrations))
  const pluginsTab = await page.getByRole("tab", { name: "Plugins", exact: true }).elementHandle()
  await expect(page.getByText("registration failed", { exact: true })).toBeVisible()
  await expect.poll(registrations).toBe(1)
  await expect(page.getByRole("tab", { name: "Recovered module", exact: true })).toHaveCount(0)
  const before = reads
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect.poll(() => reads).toBeGreaterThan(before)
  await expect.poll(registrations).toBe(1)
  enabled = false
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(page.getByText("registration failed", { exact: true })).toHaveCount(0)
  enabled = true
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect.poll(registrations).toBe(2)
  await expect(page.getByText("registration failed", { exact: true })).toBeVisible()
  version = "v2"
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(page.getByRole("tab", { name: "Recovered module", exact: true })).toBeVisible()
  expect(await pluginsTab.evaluate((element) => element.isConnected)).toBe(true)
  await expect(page.getByText("registration failed", { exact: true })).toHaveCount(0)
  await expect.poll(registrations).toBe(3)
  await openSettingsSection(page, "Conversation preferences")
  await page.getByRole("button", { name: "View module for one" }).click()
  await expect(page.getByRole("dialog", { name: "Recovered module" })).toContainText("Module content")
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await expect(page.getByRole("button", { name: "View module for one" })).toHaveCount(0)
})

test("workspace, conversation and panel links survive reload and browser history while preserving the host URL", async ({
  page,
}) => {
  const connections: string[] = []
  const scheduleScopes: unknown[] = []
  page.on("request", (request) => {
    if (request.url().includes("/api/7777/connection")) connections.push(request.url())
  })
  await fixture(
    page,
    (input) => {
      if (input.action === "schedule.list") scheduleScopes.push(input.workspace)

      return input.action === "extension.list" ? [] : { items: [], next_after: null }
    },
    "/component-tests/nexus-chat.html?debug=retained#/workspaces/two/conversations/conversation",
    "two",
  )
  await expect(page.getByRole("button", { name: "Options for Navigation chat", exact: true })).toBeVisible()
  await openSettingsSection(page, "Schedules")
  await expect(page).toHaveURL(/\?debug=retained#\/workspaces\/two\/panels\/schedules$/)
  await page.reload()
  await expect(page.getByRole("dialog", { name: "Schedules", exact: true })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole("dialog", { name: "Conversation preferences" })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/#\/workspaces\/two\/conversations\/conversation$/)
  await expect(page.getByRole("dialog", { name: "Schedules", exact: true })).not.toBeVisible()
  await page.goForward()
  await expect(page.getByRole("dialog", { name: "Conversation preferences" })).toBeVisible()
  await page.goForward()
  await expect(page.getByRole("dialog", { name: "Schedules", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await page.getByRole("button", { name: "New session" }).click()
  await expect(page).toHaveURL(/#\/workspaces\/two$/)
  await page.goBack()
  await expect(page.getByRole("button", { name: "Options for Navigation chat", exact: true })).toBeVisible()
  const before = connections.length
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))
  })
  await expect.poll(() => connections.length).toBe(before + 1)
  expect(connections.at(-1)).toContain("workspace=two")
  await openSettingsSection(page, "Schedules")
  await page.evaluate(() => {
    history.pushState(null, "", "?debug=retained#/workspaces/one/panels/schedules")
    window.dispatchEvent(new PopStateEvent("popstate"))
  })
  await expect(page).toHaveURL(/workspaces\/one\/panels\/schedules$/)
  await expect.poll(() => scheduleScopes.at(-1)).toBe("one")
  await expect(page.getByRole("dialog", { name: "Schedules", exact: true })).toBeVisible()
})

test("creating a workspace selects it without changing the runtime default", async ({ page }) => {
  const writes: Command[] = []
  await fixture(page, (input) => {
    if (input.action === "extension.list") return []
    writes.push(input)

    return { workspace: { public_id: "two" } }
  })
  await openSettingsSection(page, "Workspaces")
  await page.getByRole("textbox", { name: "New dedicated workspace" }).fill("New workspace")
  await page.getByRole("button", { name: "Create workspace", exact: true }).click()
  await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toHaveValue("two")
  await expect(page).toHaveURL(/#\/workspaces\/two$/)
  expect(writes.map((row) => row.action)).toEqual(["workspace.create"])
})

test("workspace schedules stop after five pages and open the latest child from the next page", async ({ page }) => {
  const cursors: unknown[] = []
  await fixture(page, (input) => {
    if (input.action !== "schedule.list") return []
    cursors.push(input.after)
    const index = Number(input.after ?? 1)
    return {
      items: [
        {
          public_id: "job-" + index,
          name: "Job " + index,
          prompt: "Report",
          status: "active",
          conversation_public_id: "owner",
          rule: { kind: "interval", every_seconds: 60 },
          last_execution: { status: "completed", child_conversation_public_id: "child-" + index },
        },
      ],
      next_after: index < 6 ? String(index + 1) : null,
    }
  })
  await openSettingsSection(page, "Schedules")
  const more = page.getByRole("button", { name: "Load more jobs" })
  await expect(more).toBeVisible()
  expect(cursors).toEqual([undefined, "2", "3", "4", "5"])
  await more.click()
  await expect(more).toHaveCount(0)
  expect(cursors).toEqual([undefined, "2", "3", "4", "5", "6"])
  const articles = page.locator(".nexus-management article")
  await expect(articles).toHaveCount(6)
  await articles.filter({ hasText: "Job 6" }).getByRole("button", { name: "Latest execution: completed" }).click()
  await expect(page).toHaveURL(/#\/workspaces\/one\/conversations\/child-6$/)
})

test("schedules retain execution pages, expose their clock and model, and keep finished jobs read-only", async ({
  page,
}) => {
  const writes: Command[] = []

  const job = (id: string, status: string, next: string) => ({
    public_id: id,
    name: id,
    prompt: "Scheduled prompt",
    status,
    writable: id !== "Later",
    next_run_at: next,
    conversation_public_id: "conversation",
    lock_version: 2,
    rule: { kind: "interval", starts_at: next, every_seconds: 3600 },
    model: { model: "provider/model" },
    approval_mode: "ask",
  })

  const jobs = [
    job("Later", "active", "2030-01-02T00:00:00Z"),
    {
      ...job("Earlier", "active", "2030-01-01T00:00:37.123Z"),
      approval_mode: null,
      conversation_title: "Build reports",
      last_error_code: "model_unavailable",
    },
    job("Finished", "completed", "2030-01-01T00:00:00Z"),
  ]

  await fixture(page, (input) => {
    if (input.action === "extension.list") return []

    if (input.action === "schedule.list")
      return input.after
        ? { items: jobs.slice(1), next_after: null }
        : { items: jobs.slice(0, 1), next_after: "second-page" }

    if (input.action === "schedule.executions") {
      writes.push(input)

      return {
        items: [
          {
            child_conversation_public_id: input.after ? "second" : "first",
            scheduled_for: "2029-01-01T00:00:00Z",
            status: input.after ? "failed" : "completed",
          },
        ],
        next_after: input.after ? null : "page-two",
      }
    }

    writes.push(input)

    return {}
  })
  await openSettingsSection(page, "Schedules")
  const articles = page.locator(".nexus-management article")
  await expect(articles.nth(0)).toContainText("Earlier")
  await expect(articles.nth(0)).toContainText("Build reports")
  await expect(articles.nth(0)).toContainText("model_unavailable")
  await expect(articles.nth(1)).toContainText("Later")
  await expect(articles.nth(0)).toContainText("Every 3600 seconds")
  await expect(articles.nth(1)).toContainText("Read-only conversation")
  await expect(articles.nth(1).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0)
  const finished = articles.filter({ has: page.getByText("Finished", { exact: true }) })
  await expect(finished.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0)
  await expect(finished.getByRole("button", { name: "Run now", exact: true })).toHaveCount(0)
  await finished.getByRole("button", { name: "Executions", exact: true }).click()
  await page.getByRole("button", { name: "Load more executions", exact: true }).click()
  await expect(page.getByRole("button", { name: "Open execution", exact: true })).toHaveCount(2)
  expect(writes.filter((row) => row.action === "schedule.executions").map((row) => row.after)).toEqual([
    undefined,
    "page-two",
  ])
  await articles.nth(0).getByRole("button", { name: "Edit", exact: true }).click()
  await expect(page.getByRole("combobox", { name: "Model", exact: true })).toHaveValue("provider/model")
  await page.getByRole("textbox", { name: "Prompt", exact: true }).fill("Changed prompt")
  await page.getByRole("button", { name: "Save job", exact: true }).click()
  await expect.poll(() => writes.filter((row) => row.action === "schedule.update").length).toBe(1)
  expect(writes.find((row) => row.action === "schedule.update")).toEqual({
    action: "schedule.update",
    workspace: "one",
    conversation: "conversation",
    id: "Earlier",
    version: 2,
    prompt: "Changed prompt",
  })

  await articles.nth(0).getByRole("button", { name: "Edit", exact: true }).click()
  const firstRun = page.getByLabel("First run", { exact: true })
  expect(await firstRun.inputValue()).toMatch(/:37$/)
  await page.getByLabel("Every (seconds)").fill("7200")
  await page.getByRole("button", { name: "Save job", exact: true }).click()
  await expect.poll(() => writes.filter((row) => row.action === "schedule.update").length).toBe(2)
  expect(writes.findLast((row) => row.action === "schedule.update")).toMatchObject({
    rule: { kind: "interval", every_seconds: 7200, starts_at: "2030-01-01T00:00:37.123Z" },
  })

  await articles.nth(0).getByRole("button", { name: "Edit", exact: true }).click()
  await firstRun.fill("2031-02-03T12:34:56")
  await page.route("**/api/7777/manage", async (route) => {
    const input = route.request().postDataJSON() as Command
    if (input.action !== "schedule.update") return route.fallback()

    writes.push(input)
    return route.fulfill({ status: 409, json: { error: "This job changed. Refresh to use its current version." } })
  })
  await page.getByRole("button", { name: "Save job", exact: true }).click()
  await expect(page.getByText("This job changed. Refresh to use its current version.")).toBeVisible()
  expect(await firstRun.inputValue()).toBe("2031-02-03T12:34:56")
  expect(writes.findLast((row) => row.action === "schedule.update")).toEqual({
    action: "schedule.update",
    workspace: "one",
    conversation: "conversation",
    id: "Earlier",
    version: 2,
    rule: {
      kind: "interval",
      every_seconds: 3600,
      starts_at: await page.evaluate(() => new Date("2031-02-03T12:34:56").toISOString()),
    },
  })
})

test("an unconfirmed upgrade survives reload and retries only its checked payload and key", async ({ page }) => {
  const posts: Command[] = []
  let operation: Record<string, unknown> | null = null

  const deployment = () => ({
    supported: true,
    sources: [],
    installed: null,
    candidate: { release: "v2", images: [] },
    preflight: { ready: true, backup: true, checks: [] },
    active_operation: null,
    last_operation: operation,
  })

  await fixture(page, (input) => {
    if (input.action === "extension.list") return []
    if (input.action !== "platform.command") return {}
    const command = input.operation as Command

    return command.action === "deployment.log" ? { entries: [], next_cursor: null, operation } : deployment()
  })
  await page.route("**/api/7777/manage", async (route) => {
    const input = route.request().postDataJSON() as Command
    const command = input.operation as Command | undefined

    if (input.action !== "platform.command" || command?.action !== "deployment.upgrade") return route.fallback()
    posts.push(input)

    if (posts.length === 1)
      return route.fulfill({ status: 503, body: "Lost upgrade response", contentType: "text/plain" })
    operation = {
      id: "upgrade",
      idempotency_key: command.key,
      target: { release: "v2" },
      status: "succeeded",
      phase: "complete",
      completed_at: "2030-01-01T00:00:00Z",
    }

    return route.fulfill({ json: operation })
  })
  await openSettingsSection(page, "Updates")
  await page.getByRole("button", { name: "Check release and requirements", exact: true }).click()
  await page.getByText("Install checked release", { exact: true }).click()
  await page.getByRole("button", { name: "Confirm installation", exact: true }).click()
  await expect(page.getByText("Lost upgrade response")).toBeVisible()
  await expect(page.getByRole("button", { name: "Retry checked installation", exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole("button", { name: "Retry checked installation", exact: true })).toBeVisible()
  expect(posts).toHaveLength(1)
  await expect(page.getByRole("button", { name: "Check release and requirements", exact: true })).toBeDisabled()
  await page.getByRole("button", { name: "Refresh deployment", exact: true }).click()
  expect(posts).toHaveLength(1)
  await page.getByRole("button", { name: "Retry checked installation", exact: true }).click()
  await expect.poll(() => posts.length).toBe(2)
  expect(posts[1]).toEqual(posts[0])
  await expect(page.getByRole("button", { name: "Retry checked installation", exact: true })).not.toBeVisible()
  await expect(page.getByRole("heading", { name: "v2 · succeeded" })).toBeVisible()

  await page.route("**/api/7777/manage", async (route) => {
    const input = route.request().postDataJSON() as Command
    const command = input.operation as Command | undefined

    if (input.action !== "platform.command" || command?.action !== "deployment.upgrade") return route.fallback()

    return route.fulfill({ status: 409, json: { error: { message: "Release already changed" } } })
  })
  await page.getByRole("button", { name: "Check release and requirements", exact: true }).click()
  await page.getByText("Install checked release", { exact: true }).click()
  await page.getByRole("button", { name: "Confirm installation", exact: true }).click()
  await expect(page.getByText("Release already changed")).toBeVisible()
  await expect(page.getByRole("button", { name: "Retry checked installation", exact: true })).not.toBeVisible()
})

test("Personal Desk memory and skills keep the reviewed collection and revision on conflict", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  const documents = ["speaker", "agent", "conversation", "workspace"].map((scope) => ({
    collection_public_id: scope + "-collection",
    path: scope + "/notes.md",
    public_id: scope + "-document",
    lock_version: 4,
    content: "# " + scope,
    bytesize: scope.length + 2,
  }))
  const skill = {
    collection_public_id: "agent-skill-collection",
    path: "skills/brief",
    name: "brief",
    public_id: "skill-document",
    lock_version: 9,
    description: "Write a short brief",
    content: "# Brief",
  }
  const writes: Command[] = []
  await fixture(page, (input) => {
    if (input.action === "memory.collections") return { items: [] }
    if (input.action === "memory.conversation.list") return documents
    if (input.action === "memory.conversation.read") return documents.find((doc) => doc.path === input.path)
    const operation = input.operation as Command | undefined

    if (operation?.action === "personal_desk") return { conversation: { public_id: "desk" } }
    if (operation?.action === "skills")
      return { agent: [skill], collections: { agent: { public_id: "agent-skill-collection" } } }
    if (operation?.action === "skill.show") return skill

    return []
  })
  await page.route("**/api/7777/manage", async (route) => {
    const input = route.request().postDataJSON() as Command
    const operation = input.operation as Command | undefined

    if (input.action === "memory.conversation.write" || input.action === "memory.conversation.delete") {
      writes.push(input)
      if (input.id === "agent-document")
        return route.fulfill({ status: 409, json: { error: "Memory changed after review" } })
      if (input.action === "memory.conversation.delete") {
        documents.splice(
          documents.findIndex((doc) => doc.path === input.path),
          1,
        )
        return route.fulfill({ json: null })
      }
      const doc = {
        public_id: "created",
        collection_public_id: "speaker-collection",
        lock_version: 1,
        path: String(input.path),
        content: String(input.content),
        bytesize: String(input.content).length,
      }
      documents.push(doc)

      return route.fulfill({ json: doc })
    }

    if (operation?.action === "skill.push" || operation?.action === "skill.remove") {
      writes.push(operation)
      return route.fulfill({ status: 409, json: { error: "Skill changed after review" } })
    }

    return route.fallback()
  })

  await openSettingsSection(page, "Knowledge")
  const knowledge = page.getByRole("dialog", { name: "Knowledge", exact: true })

  for (const doc of documents) {
    await knowledge.getByRole("button", { name: doc.path, exact: true }).click()
    await expect(knowledge.getByRole("heading", { name: doc.path, exact: true })).toBeVisible()
  }

  const body = knowledge.getByLabel("Document content")
  await knowledge.getByRole("button", { name: "agent/notes.md", exact: true }).click()
  await knowledge.getByRole("button", { name: "Edit", exact: true }).click()
  await body.fill("Keep this memory draft")
  await knowledge.getByRole("button", { name: "Save changes" }).click()
  await expect(knowledge.getByText("Memory changed after review")).toBeVisible()
  await knowledge.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(body).toHaveValue("Keep this memory draft")
  expect(writes[0]).toEqual({
    action: "memory.conversation.write",
    workspace: "one",
    conversation: "desk",
    collection: "agent-collection",
    path: "agent/notes.md",
    id: "agent-document",
    version: 4,
    content: "Keep this memory draft",
  })

  await knowledge.getByRole("button", { name: "New page", exact: true }).click()
  const create = page.getByRole("dialog", { name: "New memory page" })
  await create.getByLabel("Logical path").fill("speaker/new.md")
  await create.getByLabel("Markdown content").fill("# New")
  await create.getByRole("button", { name: "Create page" }).click()
  await expect(knowledge.getByRole("heading", { name: "speaker/new.md", exact: true })).toBeVisible()
  expect(writes[1]).toMatchObject({
    path: "speaker/new.md",
    collection: null,
    id: null,
    version: null,
    conversation: "desk",
  })
  await knowledge.getByRole("button", { name: "Delete", exact: true }).click()
  await knowledge.getByRole("button", { name: "Confirm delete", exact: true }).click()
  await expect(knowledge.getByRole("button", { name: "speaker/new.md", exact: true })).toHaveCount(0)
  expect(writes[2]).toMatchObject({
    action: "memory.conversation.delete",
    collection: "speaker-collection",
    id: "created",
    version: 1,
  })

  const wiki = knowledge.getByRole("button", { name: "Memory Wiki", exact: true })
  const skills = knowledge.getByRole("button", { name: "Skills", exact: true })
  await wiki.focus()
  await page.keyboard.press("ArrowRight")
  await expect(skills).toBeFocused()
  await page.keyboard.press("Enter")
  await knowledge.getByRole("button", { name: "/brief", exact: true }).click()
  await knowledge.getByRole("button", { name: "Edit", exact: true }).click()
  const edit = page.getByRole("dialog", { name: "Author or update skill" })
  await edit.getByLabel("Markdown instructions").fill("# Keep this draft")
  await edit.getByRole("button", { name: "Publish skill" }).click()
  await expect(edit.getByText("Skill changed after review")).toBeVisible()
  await expect(edit.getByLabel("Markdown instructions")).toHaveValue("# Keep this draft")
  expect(writes[3]).toMatchObject({
    action: "skill.push",
    scope: "agent",
    name: "brief",
    content: "# Keep this draft",
    reviewed: { collection: "agent-skill-collection", id: "skill-document", version: 9 },
  })
  await edit.getByRole("button", { name: "Cancel", exact: true }).click()
  await knowledge.getByRole("button", { name: "Remove", exact: true }).click()
  await knowledge.getByRole("button", { name: "Confirm remove", exact: true }).click()
  await expect(knowledge.getByText("Skill changed after review")).toBeVisible()
  expect(writes[4]).toMatchObject({
    action: "skill.remove",
    scope: "agent",
    name: "brief",
    reviewed: { collection: "agent-skill-collection", id: "skill-document", version: 9 },
  })

  for (const width of [390, 1360]) {
    await page.setViewportSize({ width, height: 800 })
    const layout = knowledge.locator(".nexus-management-body")
    await expect.poll(() => layout.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    await expect(knowledge.getByRole("button", { name: "Confirm remove" })).toBeInViewport()
  }
})

test("unavailable Bot Presets and Preset models stay visible and archived history is explicit", async ({ page }) => {
  const writes: Command[] = []
  const catalog = {
    public_id: "replacement",
    name: "Replacement",
    description: "Current preset",
    configuration: { model: "retired/model" },
  }
  const bot = {
    public_id: "bot",
    name: "bot-fixture",
    display_name: "Fixture Bot",
    description: "Original description",
    current: null,
    settings: {
      audience: "owner",
      preset_public_id: "retired-preset",
      home_workspace_public_id: "one",
      subagent: false,
      welcome_message: null,
    },
  }

  await fixture(page, (command) => {
    if (command.action === "bot.list") return [bot]
    if (command.action === "preset.list")
      return { presets: [catalog], main_preset_public_id: "replacement", default_bot_preset_public_id: "replacement" }
    if (command.action === "preset.tools") return new Error("Tool catalog unavailable")
    if (command.action === "bot.configure") {
      writes.push(command)
      bot.settings.preset_public_id = String((command.settings as Command).preset_public_id)
      return bot
    }
    if (command.action === "bot.history") {
      writes.push(command)
      return {
        items: command.archived
          ? [{ public_id: "old", workspace_public_id: "one", title: "Old conversation", archived_at: "2030-01-01" }]
          : [],
        next_after: null,
      }
    }
    if (command.action === "preset.replace") {
      writes.push(command)
      return { ...catalog, ...(command.value as object) }
    }

    return []
  })
  await openSettingsSection(page, "Bots")
  const bots = page.getByRole("dialog", { name: "Bots", exact: true })
  await bots.getByRole("button", { name: "Edit", exact: true }).click()
  const preset = bots.getByRole("combobox", { name: "Preset", exact: true })
  const save = bots.getByRole("button", { name: "Save Bot", exact: true })
  await expect(preset).toHaveValue("retired-preset")
  await expect(preset.getByRole("option", { name: "retired-preset (unavailable)" })).toBeDisabled()
  await expect(save).toBeDisabled()
  await bots.getByLabel("Description", { exact: true }).fill("Edited description")
  await preset.selectOption("replacement")
  await save.click()
  await expect
    .poll(() => writes[0])
    .toMatchObject({
      action: "bot.configure",
      description: "Edited description",
      settings: { preset_public_id: "replacement" },
    })
  await bots.getByRole("button", { name: "History", exact: true }).click()
  await bots.getByLabel("Conversation history filter").selectOption("archived")
  await expect(bots.getByText("Old conversation")).toBeVisible()
  expect(writes.slice(1)).toEqual([
    { action: "bot.history", id: "bot" },
    { action: "bot.history", id: "bot", archived: true },
  ])

  await bots.getByRole("button", { name: "Back to conversation" }).click()
  await openSettingsSection(page, "Presets")
  const presets = page.getByRole("dialog", { name: "Presets", exact: true })
  await presets.getByRole("button", { name: "Edit", exact: true }).click()
  await expect(presets.getByRole("combobox", { name: "Default model" })).toHaveValue("retired/model")
  await expect(presets.getByRole("option", { name: "retired/model (unavailable)" })).toBeDisabled()
  await expect(presets.getByText(/Tool catalog unavailable/)).toBeVisible()
  await presets.getByLabel("Description", { exact: true }).fill("Updated description")
  await presets.getByRole("button", { name: "Save Preset" }).click()
  await expect
    .poll(() => writes.at(-1))
    .toMatchObject({
      action: "preset.replace",
      value: { description: "Updated description", configuration: { model: "retired/model" } },
    })
})

test("untouched package activation omits configuration and installation controls use native commands", async ({
  page,
}) => {
  const writes: Command[] = []
  let root = "/configured"
  let runner: string | null = null
  await fixture(page, (command) => {
    if (command.action === "extension.list") return []
    if (command.action === "settings.read")
      return {
        default_model: null, fallback_models: [], kernel_tools: [], subagent_default: false,
        adaptations: "default", adaptations_dir: null, conversation_title_model: null,
      }
    if (command.action === "workspace.use") {
      writes.push(command)
      return { public_id: command.workspace, name: "Shared workspace" }
    }
    const input = command.input as Command | undefined
    if (command.name === "packages" && input?.action === "package.list")
      return { packages: [{ name: "demo", version: "2" }] }
    if (command.name === "packages" && input?.action === "package.activate") {
      writes.push(input)
      return { applied: true }
    }
    if (command.name === "runners")
      return { selection: runner, runners: [{ public_id: "remote", display_name: "Remote" }] }
    if (command.name === "runners.use") {
      runner = String(input?.runner)
      writes.push(command)
      return { selection: runner }
    }
    if (command.name === "env") {
      if (input?.root || input?.clear) {
        writes.push(command)
        root = input.clear ? "/configured" : String(input.root)
      }

      return { root, source: root === "/configured" ? "settings" : "api" }
    }

    return null
  })
  await openSettingsSection(page, "Plugins")
  const plugins = page.getByRole("dialog", { name: "Plugins", exact: true })
  await plugins.getByLabel("Installed version").selectOption("demo/2")
  const activate = plugins.getByRole("button", { name: "Activate version", exact: true })
  await activate.click()
  await expect.poll(() => writes.length).toBe(1)
  await plugins.getByLabel("Activation configuration").fill('{"setting":true}')
  await activate.click()
  await expect.poll(() => writes.length).toBe(2)
  expect(writes).toEqual([
    { action: "package.activate", name: "demo", version: "2" },
    { action: "package.activate", name: "demo", version: "2", configuration: { setting: true } },
  ])

  await plugins.getByRole("button", { name: "Back to conversation" }).click()
  await openSettingsSection(page, "Settings & account")
  const settings = page.getByRole("dialog", { name: "Settings & account", exact: true })
  await settings.getByRole("combobox", { name: "Default runner", exact: true }).selectOption("remote")
  await settings.getByRole("button", { name: "Save default runner" }).click()
  await settings.getByRole("combobox", { name: "Default workspace", exact: true }).selectOption("two")
  await settings.getByRole("button", { name: "Save default workspace" }).click()
  await expect(page).toHaveURL(/#\/workspaces\/two\/panels\/settings$/)
  await expect(settings.getByRole("combobox", { name: "Default workspace", exact: true })).toHaveValue("two")
  await expect(settings.getByRole("status")).toHaveText("Default workspace saved.")
  await settings.getByRole("textbox", { name: "Default working directory" }).fill("/scratch")
  await settings.getByRole("button", { name: "Save default directory" }).click()
  await settings.getByRole("button", { name: "Restore configured directory" }).click()
  await expect(settings.getByRole("textbox", { name: "Default working directory" })).toHaveValue("/configured")
  expect(writes.slice(2)).toEqual([
    { action: "extension.call", name: "runners.use", input: { runner: "remote" } },
    { action: "workspace.use", workspace: "two" },
    { action: "extension.call", name: "env", input: { root: "/scratch" } },
    { action: "extension.call", name: "env", input: { clear: true } },
  ])
  await settings.getByRole("button", { name: "Back to conversation" }).click()
  await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toHaveValue("two")
})

test("simulated channel intake refreshes the gate and Inbox replies steer active work", async ({ page }) => {
  const source = {
    source_key: "fixture",
    name: "Fixture source",
    kind: "manual",
    enabled: true,
    target: "desk",
    accept_mode: "observe",
    allowed_senders: [],
    allowed_bots: [],
  }
  const input: Command[] = []
  const replies: Command[] = []
  const task = {
    public_id: "conversation",
    workspace_public_id: "one",
    title: "Running task",
    reason: "working",
    is_personal_desk: false,
    has_automation: false,
    last_activity_at: "2030-01-01T00:00:00Z",
  }

  await fixture(page, (payload) => {
    const operation = payload.operation as Command | undefined
    if (operation?.action === "channels")
      return {
        channels: {
          sources: [source],
          outbox_messages: [],
          attention_policy: {},
          desks: {},
          active_adapters: [],
          observations: input.map((row) => ({
            public_id: "event",
            source_key: row.source_key,
            decision: "observed",
            matched_rules: [],
            preview: row.text,
            observed_at: "2030-01-01T00:00:00Z",
          })),
        },
      }
    if (operation?.action === "channels.ingest") {
      input.push(operation)
      return { outcome: "observed" }
    }
    if (operation?.action === "inbox")
      return {
        inbox: {
          personal_desk: null,
          sections: { running: [task], needs_you: [], snoozed: [], done: [] },
          counts: { running: 1, needs_you: 0, snoozed: 0, done: 0, skill_drafts: 0 },
        },
      }

    return []
  })
  await page.route("**/api/7777/chats/conversation/{prepare,inputs}", async (route) => {
    replies.push(route.request().postDataJSON())
    return route.fulfill({ json: { ticket: "sealed" } })
  })
  await openSettingsSection(page, "Channels")
  const channels = page.getByRole("dialog", { name: "Channels", exact: true })
  await channels.getByRole("button", { name: "Simulate event" }).click()
  const event = page.getByRole("dialog", { name: "Simulate incoming event" })
  await event.getByLabel("External event id").fill("evt-reviewed")
  await event.getByLabel("Event text").fill("Observed without manual refresh")
  await event.getByRole("button", { name: "Send event" }).click()
  await expect(channels.getByText("Observed without manual refresh")).toBeVisible()
  expect(input).toEqual([
    {
      action: "channels.ingest",
      source_key: "fixture",
      external_id: "evt-reviewed",
      thread_key: "thread-1",
      text: "Observed without manual refresh",
      addressed: true,
    },
  ])

  await channels.getByRole("button", { name: "Back to conversation" }).click()
  await openSettingsSection(page, "Inbox")
  const inbox = page.getByRole("dialog", { name: "Inbox", exact: true })
  await inbox.getByRole("button", { name: "Running (1)" }).click()
  await inbox.getByRole("button", { name: /Running task/ }).click()
  await inbox.getByPlaceholder(/Reply or steer/).fill("Change the current plan")
  await inbox.getByRole("button", { name: "Send", exact: true }).click()
  await expect(inbox.getByText("Sent to thread.")).toBeVisible()
  expect(replies).toEqual([
    { key: expect.any(String), text: "Change the current plan", model: null, delivery: "steer" },
    { ...replies[0], ticket: "sealed" },
  ])
})

test("Bot and plugin item links restore the selected editor and New Bot restores its own defaults", async ({
  page,
}) => {
  const bot = {
    public_id: "existing",
    name: "bot-existing",
    display_name: "Existing Bot",
    description: "Saved Bot",
    current: null,
    settings: {
      audience: "owner",
      preset_public_id: "other",
      home_workspace_public_id: null,
      subagent: false,
      welcome_message: null,
    },
  }

  const plugin = {
    id: "fixture",
    name: "Fixture plugin",
    description: "Fields",
    enabled: true,
    active: true,
    ready: true,
    restart_required: false,
    configuration_version: 1,
    diagnostics: [],
    tools: [],
    configuration: { count: 2 },
    configuration_schema: { type: "object", properties: { count: { type: "integer" } } },
  }

  await fixture(
    page,
    (input) => {
      if (input.action === "extension.list") return [plugin]

      if (input.action === "extension.call") return { packages: [] }

      if (input.action === "bot.list") return [bot]

      if (input.action === "bot.history") return { items: [], next_after: null }

      if (input.action === "preset.list")
        return {
          presets: [
            { public_id: "default", name: "Default", description: "", configuration: {} },
            { public_id: "other", name: "Saved preset", description: "", configuration: {} },
          ],
          default_bot_preset_public_id: "default",
        }

      return {}
    },
    "/component-tests/nexus-chat.html#/workspaces/one/panels/bots/existing",
  )
  await expect(page.getByRole("combobox", { name: "Preset", exact: true })).toHaveValue("other")
  await page.getByRole("button", { name: "History", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Conversation history", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "New Bot", exact: true }).click()
  await expect(page).toHaveURL(/\/panels\/bots\/new$/)
  await expect(page.getByRole("combobox", { name: "Preset", exact: true })).toHaveValue("default")
  await expect(page.getByRole("checkbox", { name: "Subagent", exact: true })).toBeChecked()
  await expect(page.getByRole("heading", { name: "Conversation history", exact: true })).not.toBeVisible()
  await page.goBack()
  await expect(page.getByRole("combobox", { name: "Preset", exact: true })).toHaveValue("other")
  await page.getByRole("button", { name: "Back to conversation", exact: true }).click()
  await openSettingsSection(page, "Plugins")
  await page.getByRole("button", { name: "Fixture plugin", exact: true }).click()
  await expect(page).toHaveURL(/\/panels\/plugins\/fixture$/)
  await page.reload()
  await expect(page.getByRole("spinbutton", { name: "count", exact: true })).toHaveValue("2")
})

test("Bot duplication preserves its draft and supports external and personal copies", async ({ page }) => {
  const writes: Command[] = []
  const delayed = Promise.withResolvers<void>()
  const source = {
    public_id: "existing",
    name: "bot-abcdefghijklmnopqrstuvwxyz12",
    display_name: "Long named Bot",
    description: "Saved Bot",
    current: null,
    settings: {
      audience: "external",
      preset_public_id: "default",
      home_workspace_public_id: null,
      subagent: false,
      welcome_message: "Copied welcome",
    },
  }
  const bots = [source]
  await fixture(
    page,
    async (input) => {
      if (input.action === "bot.list") return bots
      if (input.action === "platform.command") return []
      if (input.action === "preset.list")
        return {
          presets: [{ public_id: "default", name: "Default", description: "", configuration: {} }],
          default_bot_preset_public_id: "default",
        }
      if (input.action === "bot.duplicate") {
        writes.push(input)
        if (writes.length === 1) return new Error("Duplicate refused")

        if (writes.length === 4) await delayed.promise

        const bot = {
          ...source,
          public_id: "duplicate-" + writes.length,
          name: "bot-" + input.name,
          display_name: String(input.display_name ?? input.name),
          settings: { ...source.settings, audience: String(input.audience) },
        }
        bots.push(bot)
        return bot
      }
      return {}
    },
    "/component-tests/nexus-chat.html#/workspaces/one/panels/bots/existing",
  )

  const name = page.getByRole("textbox", { name: "Stable name", exact: true })
  const display = page.getByRole("textbox", { name: "Display name", exact: true })
  const audience = page.getByRole("combobox", { name: "Audience", exact: true })
  const duplicate = page.getByRole("button", { name: "Duplicate Bot", exact: true })
  const submit = page.getByRole("button", { name: "Create duplicate", exact: true })
  await expect(duplicate).toBeVisible()
  await expect(audience).toBeDisabled()
  await duplicate.click()
  await expect(name).toHaveValue("abcdefghijklmnopqrstuvw-copy")
  await expect(display).toHaveValue("Long named Bot")
  await expect(audience).toHaveValue("external")
  await expect(audience).toBeEnabled()
  await expect(name).toHaveAttribute("maxlength", "28")
  expect(writes).toEqual([])
  await name.fill("external-copy")
  await display.fill("Renamed duplicate")
  await submit.click()
  await expect(page.getByText("Duplicate refused")).toBeVisible()
  await expect(name).toHaveValue("external-copy")
  await expect(display).toHaveValue("Renamed duplicate")
  await expect(audience).toHaveValue("external")
  await submit.click()
  await expect(page.getByRole("heading", { name: "Renamed duplicate" })).toBeVisible()
  await expect(name).toHaveValue("external-copy")
  await expect(name).toBeDisabled()
  await expect(page.getByLabel("Subagent")).not.toBeChecked()
  await expect(page.getByLabel("Welcome message")).toHaveValue("Copied welcome")
  await expect(page.getByRole("combobox", { name: "Preset", exact: true })).toHaveValue("default")

  await duplicate.first().click()
  await name.fill("personal-copy")
  await display.fill("  ")
  await audience.selectOption("owner")
  await submit.click()
  await expect(page.getByRole("heading", { name: "personal-copy" })).toBeVisible()
  await expect(name).toHaveValue("personal-copy")
  expect(writes).toEqual([
    {
      action: "bot.duplicate",
      id: "existing",
      name: "external-copy",
      display_name: "Renamed duplicate",
      audience: "external",
    },
    {
      action: "bot.duplicate",
      id: "existing",
      name: "external-copy",
      display_name: "Renamed duplicate",
      audience: "external",
    },
    { action: "bot.duplicate", id: "existing", name: "personal-copy", display_name: null, audience: "owner" },
  ])
  await page.getByRole("button", { name: "New Bot", exact: true }).click()
  await name.pressSequentially("abcdefghijklmnopqrstuvwxyz123")
  await expect(name).toHaveValue("abcdefghijklmnopqrstuvwxyz12")

  await page.getByRole("button", { name: "Duplicate Bot", exact: true }).first().click()
  await submit.click()
  await expect.poll(() => writes.length).toBe(4)
  await page.getByRole("button", { name: "Back to conversation", exact: true }).click()
  await openSettingsSection(page, "Providers")
  delayed.resolve()
  await expect(page.getByRole("button", { name: "Refresh providers" })).toBeEnabled()
})

test("new chat mode controls follow runtime defaults and availability", async ({ page }) => {
  let enabled = false
  await fixture(page, (input) => (input.action === "extension.list" ? [] : {}))
  await page.route("**/api/7777/choices", (route) =>
    route.fulfill({
      json: {
        models: ["provider/model"],
        runners: [{ id: "runner", name: "Local" }],
        approvals: ["ask"],
        modes: { available: true, code_mode: enabled, subagent: enabled, code_mode_available: enabled },
      },
    }),
  )
  await page.reload()
  await page.getByRole("button", { name: "Run settings", exact: true }).click()
  await expect(page.getByRole("switch", { name: "Code mode", exact: true })).not.toBeChecked()
  await expect(page.getByRole("switch", { name: "Code mode", exact: true })).toBeDisabled()
  await expect(page.getByRole("switch", { name: "Subagent", exact: true })).not.toBeChecked()
  await page.keyboard.press("Escape")
  enabled = true
  await page.getByRole("button", { name: "New session", exact: true }).click()
  await page.getByRole("button", { name: "Run settings", exact: true }).click()
  await expect(page.getByRole("switch", { name: "Code mode", exact: true })).toBeChecked()
  await expect(page.getByRole("switch", { name: "Subagent", exact: true })).toBeChecked()
})

test("memory bindings preserve a conflicting draft, page collections and distinguish custom, disabled and automatic", async ({
  page,
}) => {
  const posts: unknown[] = []
  let selection: unknown = null
  await fixture(
    page,
    (input) => (input.action === "extension.list" ? [] : {}),
    "/component-tests/nexus-chat.html#/workspaces/one/conversations/conversation",
  )
  await page.route("**/api/7777/chats/conversation/memory*", async (route) => {
    const url = new URL(route.request().url())

    if (url.pathname.endsWith("memory-collections"))
      return route.fulfill({
        json: {
          items: [
            {
              public_id: url.searchParams.has("after") ? "second" : "first",
              name: "Project notes",
              scope: "workspace",
            },
          ],
          next_after: url.searchParams.has("after") ? null : "later",
        },
      })

    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON()
      posts.push(body)

      if (posts.length === 1)
        return route.fulfill({ status: 409, json: { error: "Selection changed; keep this draft and refresh." } })
      selection = body.selection

      return route.fulfill({ json: {} })
    }

    return route.fulfill({
      json: {
        selection,
        effective: {
          bindings: [
            {
              name: "workspace",
              scope: "workspace",
              access: "read",
              state: "ready",
              collection_public_id: selection ? "second" : "first",
            },
          ],
        },
        writable: true,
      },
    })
  })
  await page.getByRole("button", { name: "Memory bindings", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Memory bindings", exact: true })
  await expect(dialog.getByText("workspace/ · workspace · Read only · ready · first", { exact: true })).toBeVisible()
  await dialog.getByRole("combobox", { name: "Memory selection", exact: true }).selectOption("custom")

  for (const index of [4, 3, 2])
    await dialog.getByRole("button", { name: "Remove binding " + index, exact: true }).click()
  const binding = dialog.getByRole("group", { name: "Binding 1", exact: true })
  const name = binding.getByRole("textbox", { name: "Name", exact: true })
  const source = binding.getByRole("combobox", { name: "Source", exact: true })
  await name.fill("invalid name")
  await dialog.getByRole("button", { name: "Save memory bindings", exact: true }).click()
  await expect(name).toBeFocused()
  expect(await name.evaluate((field: HTMLInputElement) => field.validity.patternMismatch)).toBe(true)
  expect(posts).toEqual([])
  await name.fill("project-notes_2")
  await source.selectOption({ label: "Project notes · workspace · first" })
  await dialog.getByRole("button", { name: "Load more collections", exact: true }).click()
  await expect(source).toHaveValue("collection:first")
  await source.selectOption({ label: "Project notes · workspace · second" })
  await binding.getByRole("combobox", { name: "Access", exact: true }).selectOption("read")
  await dialog.getByRole("button", { name: "Save memory bindings", exact: true }).click()
  await expect(dialog.getByRole("alert")).toContainText("Selection changed")
  await expect(name).toHaveValue("project-notes_2")
  await dialog.getByRole("button", { name: "Save memory bindings", exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(posts).toEqual(
    Array(2).fill({
      selection: {
        bindings: [{ name: "project-notes_2", source: { collection_public_id: "second" }, access: "read" }],
      },
    }),
  )
  await page.reload()
  await page.getByRole("button", { name: "Memory bindings", exact: true }).click()
  await expect(source).toHaveValue("collection:second")
  await expect(dialog.getByText("workspace/ · workspace · Read only · ready · second", { exact: true })).toBeVisible()
  await dialog.getByRole("button", { name: "Load more collections", exact: true }).click()
  await expect(source.locator("option:checked")).toHaveText("Project notes · workspace · second")
  await dialog.getByRole("combobox", { name: "Memory selection", exact: true }).selectOption("disabled")
  await dialog.getByRole("button", { name: "Save memory bindings", exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(posts.at(-1)).toEqual({ selection: { bindings: [] } })
  await page.getByRole("button", { name: "Memory bindings", exact: true }).click()
  await dialog.getByRole("combobox", { name: "Memory selection", exact: true }).selectOption("automatic")
  await dialog.getByRole("button", { name: "Save memory bindings", exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(posts.at(-1)).toEqual({ selection: null })
})

test("independent defaults edits survive a delayed catalog, a refused save and a refresh", async ({
  page,
  context,
}) => {
  const saved = {
    default_model: "retired/default",
    conversation_title_model: "retired/title",
    fallback_models: [],
    kernel_tools: ["nexus.memory.read", "retired.tool"],
    subagent_default: true,
    adaptations: "auto",
    adaptations_dir: null,
  }
  const patches: unknown[] = []
  let refuse = true
  const command = (input: Command) => {
    if (input.action === "extension.list") return []
    if (input.action === "settings.read") return saved
    if (input.action === "settings.update") {
      patches.push(input.patch)
      if (refuse) return new Error("Refused defaults")
      return Object.assign(saved, input.patch)
    }
    return {}
  }
  const second = await context.newPage()
  await fixture(page, command)
  await fixture(second, command)
  await second.route("**/choices", (route) => route.fulfill({ status: 503, json: { error: "Models offline" } }))
  const connection = Promise.withResolvers<void>()
  await second.route("**/api/7777/connection*", async (route) => {
    await connection.promise
    await route.fallback()
  })
  await second.reload()
  const catalog = Promise.withResolvers<void>()
  await page.route("**/settings/kernel-tools", async (route) => {
    await catalog.promise
    await route.fulfill({
      json: [
        { canonical: "nexus.memory.write", name: "write" },
        { canonical: "nexus.memory.read", name: "read" },
        { canonical: "nexus.graph.spawn", name: "spawn" },
      ],
    })
  })
  await second.route("**/settings/kernel-tools", (route) => route.fulfill({ status: 503, json: { error: "offline" } }))
  for (const tab of [page, second]) await openSettingsSection(tab, "Settings & account")
  connection.resolve()

  await expect(page.getByRole("combobox", { name: "Model", exact: true })).toHaveValue("retired/default")
  await expect(second.getByRole("combobox", { name: "Automatic title model", exact: true })).toHaveValue(
    "retired/title",
  )
  await expect(second.getByText("Catalog unavailable.", { exact: false })).toBeVisible()
  await page.getByText("retired.tool", { exact: true }).click()
  catalog.resolve()
  await expect(page.getByRole("checkbox", { name: "retired.tool" })).not.toBeChecked()
  await page.getByText("nexus.graph.spawn", { exact: true }).click()
  await page.getByText("nexus.memory.write", { exact: true }).click()
  await page.getByRole("button", { name: "Save defaults" }).click()
  await expect(page.getByText("Refused defaults")).toBeVisible()
  await expect(page.getByRole("checkbox", { name: "nexus.graph.spawn" })).toBeChecked()

  refuse = false
  await second.getByLabel("Enable subagents by default").uncheck()
  await second.getByRole("button", { name: "Save defaults" }).click()
  await expect(second.getByText("Defaults saved for new conversations.")).toBeVisible()
  await page.getByRole("button", { name: "Refresh connection" }).click()
  await expect(page.getByLabel("Enable subagents by default")).not.toBeChecked()
  await expect(page.getByRole("checkbox", { name: "nexus.graph.spawn" })).toBeChecked()
  await page.getByRole("button", { name: "Save defaults" }).click()
  await expect(page.getByText("Defaults saved for new conversations.")).toBeVisible()
  const tools = { kernel_tools: ["nexus.memory.read", "nexus.memory.write", "nexus.graph.spawn"] }
  expect(patches).toEqual([tools, { subagent_default: false }, tools])
  expect(saved).toMatchObject({
    ...tools,
    subagent_default: false,
    default_model: "retired/default",
    conversation_title_model: "retired/title",
  })
})

test("member-token settings skip unavailable persona controls and reconnect the selected conversation", async ({
  page,
}) => {
  const state: { account: { id: string; role: string } | null } = { account: null }
  let persona: { content: string } | null = { content: "Saved persona" }
  const commands: string[] = []
  const connections: string[] = []
  page.on("request", (request) => {
    if (request.url().includes("/api/7777/connection")) connections.push(new URL(request.url()).search)
  })
  await fixture(
    page,
    (input) => {
      commands.push(input.action)

      if (input.action === "extension.list") return []

      if (input.action === "settings.read")
        return {
          default_model: null,
          fallback_models: [],
          kernel_tools: [],
          subagent_default: true,
          adaptations: "auto",
          adaptations_dir: null,
          conversation_title_model: null,
        }

      if (input.action === "persona.read") return persona
      if (input.action === "persona.reset") persona = null

      return {}
    },
    "/component-tests/nexus-chat.html#/workspaces/two/conversations/conversation",
    "two",
  )
  await page.route("**/api/7777/setup", (route) =>
    route.fulfill({
      json: { status: { state: "ready", origin: "https://nexus.example" }, account: state.account },
    }),
  )
  await openSettingsSection(page, "Settings & account")
  const refresh = page.getByRole("button", { name: "Refresh connection", exact: true })

  await expect(refresh).toBeEnabled()
  await expect(page.getByRole("button", { name: "Save defaults", exact: true })).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Persona instructions", exact: true })).toHaveCount(0)
  expect(commands).not.toContain("persona.read")
  await refresh.click()
  await expect.poll(() => connections.length).toBe(2)
  expect(connections.at(-1)).toBe("?workspace=two")
  await page.getByRole("button", { name: "Back to conversation", exact: true }).click()
  await expect(page).toHaveURL(/\/workspaces\/two\/conversations\/conversation$/)
  await expect(page.getByRole("button", { name: "Options for Navigation chat", exact: true })).toBeVisible()

  await openSettingsSection(page, "Settings & account")
  state.account = { id: "other-human", role: "admin" }
  await refresh.click()
  await expect(refresh).toBeEnabled()
  await expect(page.getByRole("textbox", { name: "Persona instructions", exact: true })).toHaveCount(0)
  expect(commands).not.toContain("persona.read")
  state.account = { id: "human", role: "member" }
  await refresh.click()
  await expect(page.getByRole("textbox", { name: "Persona instructions", exact: true })).toHaveValue("Saved persona")
  await page.getByRole("button", { name: "Reset persona" }).click()
  await expect(page.getByRole("textbox", { name: "Persona instructions", exact: true })).toHaveValue("")
  await refresh.click()
  await expect(page.getByRole("button", { name: "Save persona" })).toBeEnabled()
  await expect(page.getByRole("alert")).toHaveCount(0)
})

test("Bot editors retain unavailable Home Workspaces and respect fixed external audiences", async ({ page }) => {
  const bot = {
    public_id: "external",
    name: "bot-external",
    display_name: "External Bot",
    description: "Saved Bot",
    settings: {
      audience: "external",
      preset_public_id: "preset",
      home_workspace_public_id: "unavailable-home",
      subagent: false,
      welcome_message: "",
    },
    current: null,
  }

  const writes: Command[] = []
  await fixture(
    page,
    (input) => {
      if (input.action === "extension.list") return []

      if (input.action === "bot.list") return [bot]

      if (input.action === "preset.list")
        return {
          presets: [{ public_id: "preset", name: "Preset", description: "", configuration: {} }],
          default_bot_preset_public_id: "preset",
          main_preset_public_id: "preset",
        }

      if (input.action === "bot.configure") {
        writes.push(input)
        Object.assign(bot.settings, input.settings)

        return bot
      }

      return {}
    },
    "/component-tests/nexus-chat.html#/workspaces/one/panels/bots/external",
  )
  const home = page.getByRole("combobox", { name: "Home Workspace", exact: true })
  const audience = page.getByRole("combobox", { name: "Audience", exact: true })
  const start = page.getByRole("button", { name: "New conversation", exact: true })

  await expect(home).toHaveValue("unavailable-home")
  await expect(home.locator("option:checked")).toHaveText("unavailable-home (unavailable)")
  await expect(audience).toBeDisabled()
  await expect(start).toBeDisabled()
  await home.selectOption("two")
  await page.getByRole("button", { name: "Save Bot", exact: true }).click()
  await expect(start).toBeEnabled()
  expect(writes[0].settings).toMatchObject({ audience: "external", home_workspace_public_id: "two" })
  await home.selectOption("")
  await page.getByRole("button", { name: "Save Bot", exact: true }).click()
  await expect(start).toBeDisabled()
  await page.getByRole("button", { name: "New Bot", exact: true }).click()
  await expect(audience).toBeEnabled()
})

test("terminal creation retries the selected runner and key after reload", async ({ page }) => {
  const creates: { scope: string; body: Command }[] = []
  await fixture(page, (input) =>
    input.name === "runners"
      ? {
          runners: [
            { public_id: "reader", display_name: "Reader", tools: ["read"] },
            { public_id: "runner", display_name: "Local", tools: ["terminal"] },
            { public_id: "remote", display_name: "Remote", tools: ["terminal"] },
          ],
        }
      : [],
  )
  await page.route("**/api/7777/terminals*", async (route) => {
    const request = route.request()
    if (request.method() === "GET") return route.fulfill({ json: { items: [], next: null } })
    const body = request.postDataJSON()
    if (body.action === "read")
      return route.fulfill({ json: { task: { status: "timed_out", error: { message: "Terminal expired" } } } })
    creates.push({ scope: request.headers()["x-7777-scope"], body })
    if (creates.length === 1) return route.fulfill({ status: 503, json: { error: "Response lost" } })
    return route.fulfill({ json: { run: "run", task: "terminal" } })
  })
  await openSettingsSection(page, "Terminals")
  const dialog = page.getByRole("dialog", { name: "Terminals", exact: true })
  const runner = dialog.getByRole("combobox", { name: "Runner" })
  await expect(runner.locator("option")).toHaveText(["Local", "Remote"])
  await runner.selectOption("remote")
  await dialog.getByRole("button", { name: "New terminal" }).click()
  const retry = dialog.getByRole("button", { name: "Retry terminal creation" })
  await expect(retry).toBeEnabled()
  await page.reload()
  await expect(runner).toBeDisabled()
  await expect(runner).toHaveValue("remote")
  await retry.click()
  await expect(dialog.getByRole("status")).toHaveText("timed_out")
  await expect(dialog.getByRole("alert")).toHaveText("Terminal expired")
  expect(creates).toHaveLength(2)
  expect(creates[0]).toEqual(creates[1])
  expect(creates[0].body).toEqual({ action: "create", runner: "remote", key: expect.any(String) })
})

test("terminal screen survives peer replacement and resets only for a new output gap", async ({ page }) => {
  await fixture(page, (input) => (input.name === "runners" ? { runners: [] } : []))
  const settings = await page.evaluateHandle(() => {
    const seen: RTCIceServer[][] = []
    const Peer = RTCPeerConnection
    window.RTCPeerConnection = class extends Peer {
      constructor(configuration?: RTCConfiguration) {
        if (configuration?.iceServers?.length) seen.push(configuration.iceServers)
        // Keep the actual WebRTC transport on the loopback fixture.
        super({ ...configuration, iceServers: [] })
      }
    }
    return seen
  })
  const runner = () =>
    page.evaluateHandle(async () => {
      const peer = new RTCPeerConnection({ iceServers: [] })
      const terminal = peer.createDataChannel("terminal", { negotiated: true, id: 0 })
      const permission = peer.createDataChannel("permission", { negotiated: true, id: 1 })
      const offsets: number[] = []
      const inputs: string[] = []
      const sizes: { cols: number; rows: number }[] = []
      permission.onmessage = (event) => permission.send(JSON.stringify({ nonce: Number(event.data), max_age_ms: 1000 }))
      terminal.onmessage = (event) => {
        const frame = JSON.parse(event.data)
        if (frame.type === "resume") offsets.push(frame.offset)
        if (frame.type === "resize") sizes.push({ cols: frame.cols, rows: frame.rows })
        if (frame.type === "input") {
          const text = atob(frame.data)
          inputs.push(text)
          terminal.send(
            JSON.stringify({
              type: "receipt",
              id: frame.id,
              sequence: frame.id,
              bytes: text.length,
              status: "written",
            }),
          )
        }
      }
      await peer.setLocalDescription(await peer.createOffer())
      if (peer.iceGatheringState !== "complete")
        await new Promise<void>((resolve) => {
          peer.onicegatheringstatechange = () => {
            if (peer.iceGatheringState === "complete") resolve()
          }
        })
      return { peer, terminal, offsets, inputs, sizes, offer: peer.localDescription!.sdp }
    })
  let current = await runner()
  let generation = 1
  let taskStatus = "running"
  const configReads: number[] = []
  const host = { urls: "stun:host.fixture.invalid" }
  const projected = { urls: "stun:projection.fixture.invalid" }
  await page.route("**/api/7777/terminals**", async (route) => {
    if (route.request().url().endsWith("/config")) {
      configReads.push(generation)
      return route.fulfill({ json: { iceServers: generation === 1 ? [host] : [] } })
    }
    if (route.request().method() === "GET")
      return route.fulfill({ json: { items: [{ run: "run", task: "terminal", status: "running" }], next: null } })
    const input = route.request().postDataJSON()
    if (input.action === "read") return route.fulfill({ json: { task: { status: taskStatus }, writable: true } })
    if (input.action === "answer") {
      await current.evaluate((r, sdp) => r.peer.setRemoteDescription({ type: "answer", sdp }), input.sdp)
      return route.fulfill({ json: {} })
    }
    return route.fulfill({
      json: {
        status: "active",
        connection_id: String(generation),
        offer_sdp: await current.evaluate((r) => r.offer),
        ice_servers: [projected],
      },
    })
  })
  await openSettingsSection(page, "Terminals")
  const dialog = page.getByRole("dialog", { name: "Terminals", exact: true })
  await dialog.getByRole("button", { name: "Attach", exact: true }).click()
  const screen = dialog.locator(".xterm-rows")
  const send = (frame: object) => current.evaluate((r, data) => r.terminal.send(JSON.stringify(data)), frame)
  await expect.poll(() => current.evaluate((r) => r.offsets)).toContain(0)
  let offset = 0
  const output = async (text: string) => {
    await send({ type: "output", offset, data: btoa(text) })
    offset += text.length
    await expect.poll(() => current.evaluate((r, value) => r.offsets.includes(value), offset)).toBe(true)
  }
  const working = "\x1b]7501;state=working:app=opencode:progress=42:msg=SGVsbG8=\x07"
  const program = dialog.getByRole("status", { name: "Program status" })
  await output("first" + working + "\x1b]7501;?\x07")
  await expect(program).toHaveText("opencode · working · 42% · Hello")
  await expect
    .poll(() => current.evaluate((r) => r.inputs))
    .toEqual(["\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\"])
  await page.setViewportSize({ width: 390, height: 750 })
  await expect(program).toBeInViewport()
  const mobile = dialog.getByRole("group", { name: "Terminal keys" })
  const ctrl = mobile.getByRole("button", { name: "Ctrl" })
  await expect(ctrl).toBeInViewport()
  await ctrl.click()
  await expect(ctrl).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("c")
  await expect(ctrl).toHaveAttribute("aria-pressed", "false")
  await mobile.getByRole("button", { name: "Escape" }).click()
  await mobile.getByRole("button", { name: "Tab" }).click()
  await mobile.getByRole("button", { name: "Left arrow" }).click()
  await expect.poll(() => current.evaluate((r) => r.inputs.slice(1).join(""))).toBe("\x03\x1b\t\x1b[D")

  await expect.poll(() => current.evaluate((r) => r.sizes.at(-1)?.cols ?? Infinity)).toBeLessThan(70)
  const narrow = await current.evaluate((r) => r.sizes.at(-1)!)
  await page.setViewportSize({ width: 1360, height: 900 })
  await expect(mobile).toBeHidden()
  await expect(program).toBeInViewport()
  await expect.poll(() => current.evaluate((r) => r.sizes.at(-1)?.cols ?? 0)).toBeGreaterThan(narrow.cols)
  await expect.poll(() => current.evaluate((r) => r.sizes.at(-1)?.rows ?? 0)).toBeGreaterThan(narrow.rows)
  await expect(screen).toContainText("first")
  const previous = current
  const next = await runner()
  current = next
  generation++
  await previous.evaluate((r) => r.peer.close())
  await expect.poll(() => current.evaluate((r, value) => r.offsets.includes(value), offset)).toBe(true)
  expect(configReads).toEqual([1, 2])
  expect(await settings.jsonValue()).toEqual([[host], [projected]])
  await expect(program).toContainText("working")
  await output(" second\x1b]133;A\x07")
  await expect(program).toHaveCount(0)
  await output(working)
  await expect(program).toContainText("working")
  await expect(screen).toContainText("first second")
  const gap = { type: "gap", from: offset, to: offset + 8 }
  await send(gap)
  offset = gap.to
  await expect(program).toHaveCount(0)
  await expect(dialog.getByText("Screen refreshed. 8 bytes of older output are no longer available.")).toBeVisible()
  await expect(screen).not.toContainText("first")
  await output("third")
  await expect(screen).toContainText("third")
  await send(gap)
  await output(" fourth" + working)
  await expect(program).toContainText("working")
  taskStatus = "completed"
  await expect(dialog.getByRole("status").filter({ hasText: /^completed$/ })).toBeVisible()
  await expect(program).toHaveCount(0)
  await expect(screen).toContainText("third fourth")
  await current.evaluate((r) => r.peer.close())
})

test("terminal attach leaves failed and late ICE configuration without a peer", async ({ page }) => {
  await fixture(page, (input) => (input.name === "runners" ? { runners: [] } : []))
  const state = await page.evaluateHandle(() => {
    const state = { peers: 0 }
    const Peer = RTCPeerConnection
    window.RTCPeerConnection = class extends Peer {
      constructor() {
        super({ iceServers: [] })
        state.peers++
      }
    }
    return state
  })
  const release = Promise.withResolvers<void>()
  let configReads = 0
  let taskStatus = "running"

  await page.route("**/api/7777/terminals**", async (route) => {
    if (route.request().url().endsWith("/config")) {
      configReads++

      if (configReads === 1) return route.fulfill({ status: 503, json: { error: "ICE configuration unavailable" } })
      await release.promise
      return route.fulfill({ json: { iceServers: [] } })
    }

    if (route.request().method() === "GET")
      return route.fulfill({ json: { items: [{ run: "run", task: "terminal", status: "running" }], next: null } })
    const input = route.request().postDataJSON()

    if (input.action === "read") return route.fulfill({ json: { task: { status: taskStatus }, writable: true } })
    return route.fulfill({ json: { status: "active", connection_id: "connection", offer_sdp: "offer" } })
  })

  await openSettingsSection(page, "Terminals")
  const dialog = page.getByRole("dialog", { name: "Terminals", exact: true })
  await dialog.getByRole("button", { name: "Attach", exact: true }).click()
  try {
    await expect(dialog.getByText("ICE configuration unavailable")).toBeVisible()
    await expect.poll(() => configReads).toBe(2)
    expect((await state.jsonValue()).peers).toBe(0)
    taskStatus = "completed"
    await expect(dialog.getByRole("status").filter({ hasText: /^completed$/ })).toBeVisible()
    const read = page.waitForResponse((response) => response.url().endsWith("/terminals/config") && response.ok())
    release.resolve()
    await (await read).finished()
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    expect((await state.jsonValue()).peers).toBe(0)
    await expect(dialog.getByRole("status").filter({ hasText: /^completed$/ })).toBeVisible()
  } finally {
    release.resolve()
  }
})

test("accepted terminal Stop ignores late detail and refused Stop can be retried", async ({ page }) => {
  await page.clock.install()
  const pendingRead = Promise.withResolvers<void>()
  const deliverRead = Promise.withResolvers<void>()
  let reads = 0
  let stops = 0
  let realtime = 0
  await fixture(page, () => ({ runners: [] }))
  await page.route("**/api/7777/terminals", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { items: [{ run: "run", task: "terminal", status: "running" }], next: null } })
    const input = route.request().postDataJSON() as Command
    if (input.action === "read") {
      if (++reads === 1) return route.fulfill({ json: { task: { status: "needs_approval" }, writable: true } })
      pendingRead.resolve()
      await deliverRead.promise
      return route.fulfill({ json: { task: { status: "dispatched" }, writable: true } })
    }
    if (input.action === "stop") {
      if (++stops === 1) return route.fulfill({ status: 503, json: { error: "Stop unavailable" } })
      return route.fulfill({ json: { status: "canceled" } })
    }
    if (input.action === "realtime") realtime++
    return route.fulfill({ json: { status: "active" } })
  })
  await openSettingsSection(page, "Terminals")
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: "Attach", exact: true }).click()
  const stop = dialog.getByRole("button", { name: "Stop terminal", exact: true })
  await stop.click()
  await expect(dialog.getByText("Stop unavailable", { exact: true })).toBeVisible()
  await expect(stop).toBeEnabled()

  await pendingRead.promise
  await stop.click()
  const status = dialog.getByRole("status")
  await expect(status).toHaveText("Stopped")
  await expect(stop).toBeDisabled()
  await expect(dialog.getByRole("button", { name: "Approve terminal" })).toHaveCount(0)
  await stop.dispatchEvent("click")
  const late = page.waitForResponse(
    (response) =>
      response.url().endsWith("/terminals") &&
      response.request().method() === "POST" &&
      response.request().postDataJSON()?.action === "read",
  )
  deliverRead.resolve()
  await (await late).finished()
  await page.clock.runFor(1100)
  await expect(status).toHaveText("Stopped")
  await expect(stop).toBeDisabled()
  await expect(dialog.locator(".xterm")).toHaveCount(0)
  expect(stops).toBe(2)
  expect(reads).toBe(2)
  expect(realtime).toBe(0)
})

test("terminal viewers follow write access and disable controls when access is revoked", async ({ page }) => {
  const state = { writable: false, unavailable: false }
  const signals: string[] = []

  await fixture(page, (input) => (input.name === "runners" ? { runners: [] } : []))
  await page.route("**/api/7777/terminals", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { items: [{ run: "run", task: "terminal", status: "running" }], next: null } })
    const input = route.request().postDataJSON() as Command

    if (input.action !== "read") {
      signals.push(input.action)

      return route.fulfill({ json: {} })
    }

    if (state.unavailable) return route.fulfill({ status: 403, json: { error: "Terminal access ended" } })

    return route.fulfill({
      json: { task: { status: state.writable ? "needs_approval" : "dispatched" }, writable: state.writable },
    })
  })
  await openSettingsSection(page, "Terminals")
  const dialog = page.getByRole("dialog", { name: "Terminals", exact: true })

  await dialog.getByRole("button", { name: "Attach", exact: true }).click()
  await expect(dialog.getByRole("status")).toHaveText("Read-only terminal")
  await expect(dialog.getByRole("button", { name: "Stop terminal", exact: true })).toBeDisabled()
  await expect(dialog.locator(".xterm-helper-textarea")).toHaveCount(0)
  state.writable = true
  await expect(dialog.getByRole("status")).toHaveText("Terminal requires approval")
  await expect(dialog.getByRole("button", { name: "Approve terminal", exact: true })).toBeEnabled()
  state.unavailable = true
  await expect(dialog.getByRole("status")).toHaveText("Terminal unavailable")
  await expect(dialog.getByRole("alert")).toHaveText("Terminal access ended")
  await expect(dialog.getByRole("button", { name: "Stop terminal", exact: true })).toBeDisabled()
  await expect(dialog.getByRole("button", { name: "Approve terminal", exact: true })).toBeDisabled()
  await dialog.getByRole("button", { name: "Attach", exact: true }).click()
  await expect(dialog.getByRole("status")).toHaveText("Terminal unavailable")
  await expect(dialog.getByRole("button", { name: "Stop terminal", exact: true })).toBeDisabled()
  expect(signals).toEqual([])
})


test("built-in settings save defaults and atomic hook groups without carrying drafts across plugins", async ({ page }) => {
  const directory = await mkdtemp(join(tmpdir(), "nexus-ui-settings-"))
  const configuration = new Configuration(join(directory, "configuration.json"))
  const descriptors = executionExtensions().map((module) => module.descriptor)
  try {
    await fixture(page, async (input) => {
      if (input.action === "extension.list") return descriptors.map((descriptor) => ({
        ...descriptor,
        ...configuration.selection(descriptor),
        active: configuration.selection(descriptor).enabled,
        ready: true,
        restart_required: false,
        tools: [], commands: [], diagnostics: [],
      }))
      if (input.action === "extension.configure") {
        const change = input.change as Parameters<Configuration["change"]>[1]
        await configuration.change(descriptors.find((row) => row.id === change.id)!, change)
        return { applied: true }
      }
      return { packages: [] }
    }, "/component-tests/nexus-chat.html#/workspaces/one/panels/plugins/nexus.coding")
    const timeout = page.getByRole("spinbutton", { name: "bash_timeout_seconds", exact: true })
    await expect(timeout).toHaveValue("120")
    await timeout.fill("42")
    await page.getByRole("button", { name: "Save", exact: true }).click()
    await expect.poll(() => configuration.saved("nexus.coding")?.configuration).toEqual({ bash_timeout_seconds: 42 })
    await timeout.fill("48")
    await page.getByRole("button", { name: "Checkpoints", exact: true }).click()
    await expect(page.getByRole("spinbutton", { name: "retention_days", exact: true })).toHaveValue("7")
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled()
    await page.getByRole("spinbutton", { name: "max_tree_bytes", exact: true }).fill("4096")
    await page.getByRole("button", { name: "Save", exact: true }).click()
    await expect.poll(() => configuration.saved("nexus.checkpoints")?.configuration).toEqual({ max_tree_bytes: 4096 })
    await page.getByRole("button", { name: "Lifecycle hooks", exact: true }).click()
    const stop = page.getByRole("textbox", { name: "stop", exact: true })
    await stop.fill("{")
    await expect(stop).toHaveAttribute("aria-invalid", "true")
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled()
    expect(configuration.saved("nexus.lifecycle-hooks")).toBeUndefined()
    const hook = { tool: "verify", timeout_ms: 30000, max_continuations: 2 }
    await stop.fill(JSON.stringify(hook))
    await page.getByRole("button", { name: "Save", exact: true }).click()
    await expect.poll(() => configuration.saved("nexus.lifecycle-hooks")?.configuration).toEqual({ stop: hook })
    await page.reload()
    await expect(stop).toHaveValue(JSON.stringify(hook, null, 2))
    await page.getByRole("button", { name: "Coding", exact: true }).click()
    await expect(timeout).toHaveValue("42")
    await page.getByRole("button", { name: "Restore default", exact: true }).click()
    await page.getByRole("button", { name: "Save", exact: true }).click()
    await expect(timeout).toHaveValue("120")
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("Preset editing expands only the selected row and Cancel restores focus", async ({ page }) => {
  const presets = [
    { public_id: "first", name: "First preset", description: "First description", role: null, configuration: {} },
    { public_id: "second", name: "Second preset", description: "Second description", role: null, configuration: {} },
  ]
  await fixture(page, (input) => {
    if (input.action === "preset.list") return { presets }
    if (input.action === "preset.tools") return { tools: [], mcp_connections: [] }
    return []
  })
  await openSettingsSection(page, "Presets")
  const first = page.getByRole("group", { name: "First preset", exact: true })
  const second = page.getByRole("group", { name: "Second preset", exact: true })
  const editFirst = first.getByRole("button", { name: "Edit", exact: true })
  const editSecond = second.getByRole("button", { name: "Edit", exact: true })
  const name = (row: typeof first) => row.getByRole("textbox", { name: "Name", exact: true })
  const advanced = first.getByRole("textbox", { name: "Advanced configuration, including MCP selections" })

  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveCount(0)
  await editFirst.click()
  await expect(editFirst).toHaveAttribute("aria-expanded", "true")
  await expect(name(first)).toBeFocused()
  await expect(name(first)).toHaveValue("First preset")
  await expect(name(second)).toHaveCount(0)
  await advanced.fill("{")
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(editFirst).toBeEnabled()
  await expect(advanced).toHaveValue("{")
  await expect(advanced).toHaveAttribute("aria-invalid", "true")

  await editSecond.click()
  await expect(name(first)).toHaveCount(0)
  await expect(name(second)).toHaveValue("Second preset")
  await second.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(editSecond).toBeFocused()
  await expect(editSecond).toHaveAttribute("aria-expanded", "false")
  await expect(name(second)).toHaveCount(0)
})

test("Preset discovery preserves independent MCP choices, unavailable selections and the open draft", async ({
  page,
}) => {
  const saved: NexusPreset.Entry = {
    name: "Selected",
    description: "Before",
    public_id: "saved",
    role: null,
    configuration: {
      tools: ["gone"],
      mcp: {
        disabled_connections: [],
        disabled_tools: [{ source: "executor", executor_public_id: "paired", server_key: "files", tool_name: "old" }],
      },
    },
  }
  let failing = false
  await fixture(page, (input) => {
    if (input.action === "preset.list")
      return { presets: [saved], main_preset_public_id: "saved", default_bot_preset_public_id: "saved" }
    if (input.action === "preset.tools")
      return failing
        ? new Error("Discovery unavailable")
        : {
            tools: [
              { kind: "kernel", name: "memory_read", canonical: "nexus.memory.read" },
              { kind: "agent", name: "web_fetch" },
              { kind: "runner", name: "read" },
            ],
            mcp_connections: ["local", "other"].map((id) => ({
              ref: { source: "executor", executor_public_id: id, server_key: "files" },
              ...(id === "local" && {
                previous_ref: { source: "executor", executor_public_id: "paired", server_key: "files" },
              }),
              name: "files",
              account_label: id,
              available: true,
              tools: [{ name: "read", description: "Read files" }],
            })),
          }
    if (input.action === "preset.replace") return Object.assign(saved, input.value)
    return []
  })
  await openSettingsSection(page, "Presets")
  const editor = page.getByRole("dialog", { name: "Presets" })
  await editor.getByRole("button", { name: "Edit", exact: true }).click()
  await expect(editor.getByRole("textbox", { name: "Name", exact: true })).toBeFocused()
  const local = editor.getByRole("group", { name: "files · local", exact: true })
  const other = editor.getByRole("group", { name: "files · other", exact: true })
  await expect(local.getByRole("checkbox", { name: "old", exact: true })).not.toBeChecked()
  await expect(editor.getByRole("checkbox", { name: "gone", exact: true })).toBeChecked()
  await editor.getByText("memory_read", { exact: true }).click()
  await editor.getByText("web_fetch", { exact: true }).click()
  const runner = editor.getByRole("group", { name: "Runner tools", exact: true })
  await expect(runner.getByRole("checkbox", { name: "Restrict selected tools" })).not.toBeChecked()
  await runner.getByText("Restrict selected tools", { exact: true }).click()
  await local.getByText("read", { exact: true }).click()
  await local.getByText("Use files", { exact: true }).click()
  await expect(other.getByRole("checkbox", { name: "read", exact: true })).toBeChecked()
  await local.getByText("Use files", { exact: true }).click()
  await expect(local.getByRole("checkbox", { name: "read", exact: true })).not.toBeChecked()
  await editor.getByRole("textbox", { name: "Description", exact: true }).fill("Draft")
  failing = true
  await editor.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(editor.getByRole("alert")).toContainText("Discovery unavailable")
  await expect(editor.getByRole("textbox", { name: "Description", exact: true })).toHaveValue("Draft")
  expect(saved.description).toBe("Before")
  failing = false
  await editor.getByRole("button", { name: "Save Preset", exact: true }).click()
  await expect.poll(() => saved.description).toBe("Draft")
  expect(saved.configuration).toMatchObject({
    tools: ["gone", "memory_read", "web_fetch"],
    runner_tool_names: [],
    mcp: {
      disabled_connections: [],
      disabled_tools: [
        { source: "executor", executor_public_id: "paired", server_key: "files", tool_name: "old" },
        { source: "executor", executor_public_id: "local", server_key: "files", tool_name: "read" },
      ],
    },
  })
  await page.reload()
  await editor.getByRole("button", { name: "Edit", exact: true }).click()
  await expect(local.getByRole("checkbox", { name: "read", exact: true })).not.toBeChecked()
  const advanced = editor.getByRole("textbox", { name: "Advanced configuration, including MCP selections" })
  await advanced.fill(JSON.stringify({ ...saved.configuration, runner_tool_names: ["read"] }))
  await expect(runner.getByRole("checkbox", { name: "read", exact: true })).toBeChecked()
})

test("Preset documents download exact bytes and keep the file and selected name through an import refusal", async ({
  page,
}) => {
  const entry = { name: "Review", description: "Review changes", public_id: "original", role: null, configuration: {} }
  const entries = [entry]
  const imports: Command[] = []
  const documents = { md: "---\ndescription: Checks\n---\n你好\n", json: '{"description":"Checks","tools":[]}\n' }
  await fixture(page, (input) => {
    if (input.action === "preset.list")
      return { presets: entries, main_preset_public_id: "original", default_bot_preset_public_id: "original" }
    if (input.action === "preset.tools") return { tools: [], mcp_connections: [] }
    if (input.action === "preset.export-document") {
      expect(input.id).toBe("original")
      return documents[input.format as keyof typeof documents]
    }
    if (input.action === "preset.import-project")
      return { imported: [], skipped: [{ path: "bad.md", reason: "Missing description" }], missing: [] }
    if (input.action === "preset.import-document") {
      imports.push(input)
      if (imports.length === 1) return new Error("Import refused")
      const saved = { ...entry, public_id: String(imports.length), name: String(input.name ?? "Checker") }
      entries.push(saved)
      return saved
    }
    return []
  })
  await openSettingsSection(page, "Presets")
  const actions = page.getByRole("button", { name: "Actions for Review", exact: true })
  await actions.press("Enter")
  await expect(page.getByRole("menuitem", { name: "Use for Main", exact: true })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(actions).toBeFocused()
  for (const format of ["md", "json"] as const) {
    const received = page.waitForEvent("download")
    await actions.click()
    await page.getByRole("menuitem", { name: "Export " + format.toUpperCase(), exact: true }).click()
    const download = await received
    expect(download.suggestedFilename()).toBe("Review." + format)
    expect(await readFile((await download.path())!, "utf8")).toBe(documents[format])
    await expect(page.getByRole("textbox", { name: "Exported definition" })).toHaveValue(documents[format])
  }
  const file = { name: "Checker.json", mimeType: "application/json", buffer: Buffer.from(documents.json) }
  await page.getByLabel("Preset file").setInputFiles(file)
  const submit = page.getByRole("button", { name: "Import Preset", exact: true })
  await submit.click()
  await expect(page.getByRole("alert")).toContainText("Import refused")
  await expect(page.getByRole("textbox", { name: "Definition", exact: true })).toHaveValue(documents.json)
  await submit.click()
  const name = page.getByRole("textbox", { name: "Name", exact: true })
  await expect(name).toHaveValue("Checker")
  await page.getByLabel("Preset file").setInputFiles(file)
  await page.getByLabel("Import name override").fill("Chosen")
  await submit.click()
  await expect(name).toHaveValue("Chosen")
  const expected = {
    action: "preset.import-document",
    format: "json",
    filename: "Checker.json",
    content: documents.json,
  }
  expect(imports).toEqual([expected, expected, { ...expected, name: "Chosen" }])
  await page.getByRole("button", { name: "Import project Presets" }).click()
  await expect(page.getByRole("status").filter({ hasText: "0 Presets imported" })).toContainText(
    "bad.md — Missing description",
  )
})

test("custom fallback models retain order, unavailable models and their own draft across refresh and mode changes", async ({
  page,
}) => {
  await fixture(page, (input) =>
    input.action === "preset.tools" ? { tools: [], mcp_connections: [] } : { presets: [] },
  )
  await openSettingsSection(page, "Presets")
  const newPreset = page.getByRole("button", { name: "New Preset", exact: true })
  await newPreset.click()
  const mode = page.getByRole("combobox", { name: "Fallback policy" })
  const models = page.getByRole("textbox", { name: "Fallback models, in order" })
  await mode.selectOption("custom")
  await expect(models).toHaveValue("")
  await models.fill("provider/unavailable\nprovider/next\n")
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  for (const choice of ["inherit", "none"]) {
    await mode.selectOption(choice)
    await expect(models).toHaveCount(0)
    await mode.selectOption("custom")
    await expect(models).toHaveValue("provider/unavailable\nprovider/next\n")
  }
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(newPreset).toBeFocused()
  await newPreset.click()
  await mode.selectOption("custom")
  await expect(models).toHaveValue("")
})

test("scheduled job links reload the scoped job and its history outside the overview", async ({ page }) => {
  const reads: Command[] = []
  await fixture(
    page,
    (input) => {
      reads.push(input)
      if (input.action === "schedule.read")
        return {
          public_id: "off-page",
          conversation_public_id: "parent",
          name: "Nightly job",
          prompt: "Run the report",
          writable: false,
          status: "paused",
          rule: { kind: "daily", local_time: "09:00", time_zone: "UTC" },
        }
      if (input.action === "schedule.executions")
        return {
          items: [
            { child_conversation_public_id: "child", status: "completed", scheduled_for: "2030-01-01T09:00:00Z" },
          ],
          next_after: null,
        }
      if (input.action === "schedule.list") return { items: [], next_after: null }
      return []
    },
    "/component-tests/nexus-chat.html#/workspaces/one/panels/schedules/parent%2Foff-page",
  )
  await expect(page.getByText("Read-only conversation")).toBeVisible()
  await page.reload()
  await expect(page.getByRole("button", { name: "Open execution" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Run now" })).toHaveCount(0)
  expect(reads.filter((row) => row.action === "schedule.read")).toEqual(
    Array(2).fill({ action: "schedule.read", workspace: "one", conversation: "parent", id: "off-page" }),
  )
  expect(reads.some((row) => row.action === "schedule.list")).toBe(false)
  await page.getByRole("button", { name: "All scheduled jobs" }).click()
  await expect(page.getByRole("heading", { name: "New scheduled job" })).toBeVisible()
})

test("a scheduled draft inherits the chosen conversation and retries the original time and key", async ({ page }) => {
  const writes: Command[] = []
  const now = new Date("2030-06-01T00:00:00Z")
  await page.clock.setFixedTime(now)
  await fixture(
    page,
    (input) => {
      if (input.action === "schedule.defaults") return { model: "provider/model", approval: "rules" }
      if (input.action === "schedule.list") return { items: [], next_after: null }
      if (input.action === "schedule.create") {
        writes.push(input)
        return writes.length === 1 ? new Error("Retry this schedule") : {}
      }
      return []
    },
    "/component-tests/nexus-chat.html#/workspaces/one/panels/schedules",
  )
  await page.getByRole("combobox", { name: "Conversation", exact: true }).selectOption("conversation")
  await expect(page.getByRole("combobox", { name: "Model", exact: true })).toHaveValue("provider/model")
  await expect(page.getByRole("combobox", { name: "Permissions", exact: true })).toHaveValue("rules")
  await page.getByRole("textbox", { name: "Prompt", exact: true }).fill("Retain this prompt")
  await page.getByRole("button", { name: "Save job" }).click()
  await expect(page.getByText("Retry this schedule")).toBeVisible()
  await page.clock.setFixedTime(new Date(now.getTime() + 60000))
  await page.getByRole("button", { name: "Save job" }).click()
  await expect.poll(() => writes.length).toBe(2)
  expect(writes[0]).toMatchObject({
    conversation: "conversation",
    model: "provider/model",
    approval: "rules",
    prompt: "Retain this prompt",
    rule: { kind: "once", run_at: "2030-06-01T00:30:00.000Z" },
  })
  expect(writes[1]).toEqual(writes[0])
})

test("a delivered job result refreshes open history and preserves the edit's original version", async ({ page }) => {
  await page.clock.install()
  let delivered = false
  const writes: Command[] = []
  const execution = (id: string, status: string) => ({
    child_conversation_public_id: id,
    status,
    scheduled_for: "2030-01-01T09:00:00Z",
  })
  await fixture(
    page,
    (input) => {
      if (input.action === "schedule.read")
        return {
          public_id: "job",
          conversation_public_id: "parent",
          prompt: delivered ? "Another operator's edit" : "Original prompt",
          rule: { kind: "daily", local_time: "09:00", time_zone: "UTC" },
          status: "active",
          lock_version: delivered ? 3 : 2,
          last_execution: execution("latest", delivered ? "completed" : "running"),
        }
      if (input.action === "schedule.executions")
        return input.after
          ? { items: [execution("latest", delivered ? "completed" : "running")], next_after: null }
          : { items: [execution("first", "failed")], next_after: "more" }
      if (input.action === "schedule.update") {
        writes.push(input)
        return new Error("This job changed")
      }
      return []
    },
    "/component-tests/nexus-chat.html#/workspaces/one/panels/schedules/parent%2Fjob",
  )
  await page.getByRole("button", { name: "Load more executions" }).click()
  await page.getByRole("button", { name: "Edit", exact: true }).click()
  const prompt = page.getByRole("textbox", { name: "Prompt", exact: true })
  await prompt.fill("My unsaved edit")
  delivered = true
  await page.route("**/api/7777/chats/parent", (route) =>
    route.fulfill({
      json: {
        turns: [],
        pending: [],
        decisions: [],
        busy: false,
        problem: null,
        detail: { title: "Delivery parent", version: 1, active: null, runner: null, archived: false, owned: false },
      },
    }),
  )
  await page.clock.fastForward(3000)
  await expect(page.getByRole("button", { name: "Latest execution: completed" })).toBeVisible()
  await expect(page.getByText(/· completed$/)).toBeVisible()
  await expect(page.getByRole("button", { name: "Open execution", exact: true })).toHaveCount(2)
  await expect(prompt).toHaveValue("My unsaved edit")
  await expect(prompt).toBeFocused()
  await page.getByRole("button", { name: "Save job" }).click()
  await expect(page.getByText("This job changed", { exact: true })).toBeVisible()
  expect(writes).toEqual([
    {
      action: "schedule.update",
      workspace: "one",
      conversation: "parent",
      id: "job",
      version: 2,
      prompt: "My unsaved edit",
    },
  ])
  await page.getByRole("button", { name: "Back to conversation" }).click()
  await expect(page).toHaveURL(/\/conversations\/parent$/)
})

for (const width of [390, 1360]) {
  test(`conversation dock scopes built-ins and restores extension tabs at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await mockEvents(page)
    let enabled = true
    const actions: Command[] = []
    await page.route("**/api/7777/modules/**", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `
          export function register(ui) {
            window.dockFixture = {
              open: (id, note) => ui.dock.open('notes', { id, params: { note } }),
              refresh: ui.refresh,
              disposed: 0,
              actions: [],
              closeRequests: [],
            };
            ui.slots.register('dock.tab', {
              key: 'notes', title: ({ note }) => note || 'Notes', description: () => 'Conversation notes'
            }, (props) => {
              const element = document.createElement('div');
              const content = element.appendChild(document.createElement('p'));
              const allow = element.appendChild(document.createElement('button'));
              allow.textContent = 'Allow closing notes';
              let permitted = false;
              let name;
              const action = document.createElement('button');
              action.onclick = () => { window.dockFixture.actions.push(name) };
              props.actions.append(action);
              allow.onclick = () => {
                permitted = true;
                allow.setAttribute('aria-pressed', 'true');
              };
              props.beforeClose(async () => {
                window.dockFixture.closeRequests.push({ name, permitted });
                return permitted;
              });
              return {
                element,
                update: data => {
                  name = data.params.note;
                  action.textContent = 'Action for ' + name;
                  content.textContent = data.conversation + ': ' + name;
                },
                dispose: () => { window.dockFixture.disposed++ },
              };
            });
            ui.slots.register('dock.tab', { id: 'legacy' }, () => {
              const element = document.createElement('div');
              element.textContent = 'Legacy dock fixture';
              return { element };
            });
          }
        `,
      }),
    )
    const route = "/component-tests/nexus-chat.html#/workspaces/one/conversations/"
    await fixture(
      page,
      (input) => {
        actions.push(input)
        if (input.action === "extension.list")
          return [
            {
              id: "fixture.dock",
              active: enabled,
              webui: { version: "v1", entry: "index.js" },
            },
          ]
        if (input.action === "schedule.list") return { items: [], next_after: null }
        if (input.action === "extension.call" && input.name === "runners") return { runners: [] }
        return {}
      },
      route + "alpha",
    )
    let denied = false
    await page.route("**/api/7777/chats/alpha", (route) =>
      denied ? route.fulfill({ status: 403, json: { error: "Access revoked" } }) : route.fallback(),
    )
    const readTasks: string[] = []
    await page.route("**/api/7777/chats/*/work*", (route) => route.fulfill({ json: [{ id: "run-a" }] }))
    await page.route("**/api/7777/chats/*/run?*", (route) =>
      route.fulfill({
        json: {
          status: "running",
          tasks: [{ name: "Shell", key: "task-a", status: "running", waitingOn: [] }],
        },
      }),
    )
    await page.route("**/api/7777/chats/*/task?*", (route) => {
      const url = new URL(route.request().url())
      readTasks.push(url.pathname + url.search)
      return route.fulfill({
        json: { name: "terminal", kind: "tool_task", status: "running", output: "Scoped task output", captures: [] },
      })
    })
    const terminalReads: Command[] = []
    await page.route("**/api/7777/terminals*", (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: {
            items: [{ run: "run-b", task: "task-b", status: "finished", created: null }],
            next: null,
          },
        })
      const body = route.request().postDataJSON()
      terminalReads.push(body)
      return route.fulfill({ json: { task: { status: "timed_out" } } })
    })
    const dock = page.getByRole("complementary", { name: "Conversation dock" })
    const launch = page.getByRole("button", { name: "Conversation dock", exact: true })
    const choose = async (name: string) => {
      const tools = dock.getByRole("button", { name: "Dock tools" })
      if ((await tools.getAttribute("aria-expanded")) === "false") await tools.click()
      await dock.getByRole("button", { name, exact: true }).click()
    }
    await expect(page.getByText("Legacy dock fixture")).toBeVisible()
    await launch.click()
    await expect(dock).toBeVisible()
    await expect(dock.getByRole("button", { name: "Notes", exact: true })).toHaveAccessibleDescription("Conversation notes")
    if (width === 390) await expect(launch).toBeHidden()
    else await expect(launch).toBeVisible()
    await choose("Usage")
    await expect(dock.getByRole("tab", { name: "Usage" })).toHaveAttribute("aria-selected", "true")
    await choose("Schedules")
    await expect.poll(() => actions.find((action) => action.action === "schedule.list")).toMatchObject({
      workspace: "one",
      conversation: "alpha",
    })
    await choose("Activity")
    await dock.getByText("Shell · running", { exact: true }).click()
    await dock.getByRole("button", { name: "Open task in dock" }).click()
    await expect(dock.getByRole("tab", { name: "Shell · running" })).toHaveAttribute("aria-selected", "true")
    await expect(dock.getByRole("tabpanel").getByText("Scoped task output")).toBeVisible()
    expect(readTasks.every((path) => path === "/api/7777/chats/alpha/task?run=run-a&key=task-a")).toBe(true)
    await dock.getByRole("button", { name: "Open terminal in dock" }).click()
    await expect(dock.getByRole("tab", { name: "Terminal · run-a" })).toHaveAttribute("aria-selected", "true")
    await choose("Terminals")
    await dock.getByRole("button", { name: "Attach" }).click()
    await expect(dock.getByRole("tab", { name: "Terminal · run-b" })).toHaveAttribute("aria-selected", "true")
    await expect.poll(() => terminalReads).toEqual(
      expect.arrayContaining([
        { action: "read", run: "run-a", task: "task-a" },
        { action: "read", run: "run-b", task: "task-b" },
      ]),
    )
    await page.evaluate(() => {
      const fixture = Reflect.get(window, "dockFixture")
      fixture.open("first", "First note")
      fixture.open("second", "Second note")
      fixture.open("first", "Updated note")
    })
    await expect(dock.getByRole("tab", { name: "Second note" })).toBeVisible()
    const firstNote = dock.getByRole("tab", { name: "Updated note" })
    await firstNote.focus()
    await page.keyboard.press("ArrowRight")
    await expect(dock.getByRole("tab", { name: "Second note" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(dock.getByRole("tab", { name: "Second note" })).toHaveAttribute("aria-selected", "true")
    await page.keyboard.press("ArrowLeft")
    await expect(firstNote).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(firstNote).toHaveAttribute("aria-selected", "true")
    await expect(dock.getByText("alpha: Updated note")).toBeVisible()
    const secondAction = dock.getByRole("button", { name: "Action for Second note" })
    await secondAction.click()
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "dockFixture").actions)).toEqual(["Second note"])
    await expect(firstNote).toHaveAttribute("aria-selected", "true")
    const closeNote = dock.getByRole("button", { name: "Close Updated note" })
    const closeRequests = () => page.evaluate(() => Reflect.get(window, "dockFixture").closeRequests)
    await closeNote.click()
    await expect.poll(closeRequests).toEqual([{ name: "Updated note", permitted: false }])
    await expect(firstNote).toBeVisible()
    const allowClosing = dock.getByRole("button", { name: "Allow closing notes" })
    await allowClosing.click()
    await expect(allowClosing).toHaveAttribute("aria-pressed", "true")
    await closeNote.click()
    await expect.poll(closeRequests).toEqual([
      { name: "Updated note", permitted: false },
      { name: "Updated note", permitted: true },
    ])
    await expect(firstNote).toHaveCount(0)
    await expect(dock.getByRole("button", { name: "Action for Updated note" })).toHaveCount(0)
    await dock.getByRole("tab", { name: "Second note" }).click()
    const navigate = (id: string) =>
      page.evaluate((id) => (location.hash = "/workspaces/one/conversations/" + id), id)
    await navigate("beta")
    await expect(dock.getByRole("tab", { name: "Second note" })).toHaveCount(0)
    await expect(dock.getByText("Scoped task output")).toHaveCount(0)
    await expect(dock.getByRole("tab", { name: "Terminal · run-a" })).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "dockFixture").disposed)).toBe(2)
    await page.evaluate(() => Reflect.get(window, "dockFixture").open("second", "Beta note"))
    await expect(dock.getByText("beta: Beta note")).toBeVisible()
    await navigate("alpha")
    await expect(dock.getByText("alpha: Second note")).toBeVisible()
    await page.evaluate(() => (location.hash = "/workspaces/two/conversations/alpha"))
    await expect(dock.getByText("alpha: Second note")).toHaveCount(0)
    await expect(dock.getByRole("button", { name: "Notes", exact: true })).toBeVisible()
    await navigate("alpha")
    await expect(dock.getByText("alpha: Second note")).toBeVisible()
    enabled = false
    await page.evaluate(() => Reflect.get(window, "dockFixture").refresh())
    await expect(dock.getByRole("tab", { name: "Second note" })).toHaveCount(0)
    await expect(secondAction).toHaveCount(0)
    await expect(page.getByText("Legacy dock fixture")).toHaveCount(0)
    const hide = dock.getByRole("button", { name: "Hide dock" })
    if (width === 390) {
      await hide.focus()
      await page.keyboard.press("Escape")
    } else await hide.click()
    await expect(launch).toBeFocused()
    await launch.click()
    await dock.getByRole("tab", { name: "Shell · running" }).click()
    await expect(dock.getByRole("tabpanel").getByText("Scoped task output")).toBeVisible()
    denied = true
    await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh")))
    await expect(dock).toBeHidden()
    await expect(page.getByText("Scoped task output")).toHaveCount(0)
    await expect(page.getByText("Terminal · run-a", { exact: true })).toHaveCount(0)
  })
}
