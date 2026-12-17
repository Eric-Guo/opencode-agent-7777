// Exercises the real production bundle against a private, deterministic HTTP/SSE fixture.
// Build with VITE_OPENCODE_7777_ACTIVATE_IN_ELECTRON_ONLY=false before running.
import { chromium, expect } from "@playwright/test"
import type { AudioStatus } from "@opencode/client/promise"
import { join, resolve } from "node:path"

const count = Number(process.env.BENCH_RUNS ?? 10)
const verifyHistory = process.env.BENCH_VERIFY_HISTORY === "true"
const output = process.env.BENCH_OUTPUT ?? "node_modules/.cache/runtime-benchmark.json"
const dist = resolve(process.env.BENCH_DIST ?? join(import.meta.dir, "../dist"))
const directory = "/fixture/agent7777"
const location = { directory }
const sessions = ["a", "b"].map((id) => ({
  id: `ses_benchmark_${id}`,
  projectID: "project",
  location,
  title: `Benchmark ${id.toUpperCase()}`,
  agent: "7777",
  time: { created: 1, updated: 2 },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
}))
const historySession = { ...sessions[0], id: "ses_benchmark_history", title: "Benchmark history" }
const historyPath = `/api/session/${historySession.id}`
const historyID = (turn: number) => `msg_history_${String(turn).padStart(3, "0")}`
const historyMessages = Array.from({ length: 60 }, (_, index) => ({
  id: historyID(index + 1),
  type: "user",
  text: `History turn ${index + 1}`,
  time: { created: index + 1 },
}))
let historyRevert = { messageID: historyID(28) }
const model = {
  id: "fixture",
  modelID: "fixture",
  providerID: "openai",
  name: "Fixture",
  capabilities: { tools: true, input: ["text"], output: ["text"] },
  variants: [],
  time: { released: 1 },
  cost: [],
  status: "active",
  enabled: true,
  limit: { context: 100000, output: 10000 },
}
const messages = (id: string) =>
  Array.from({ length: 40 }, (_, index) => [
    { id: `msg_${id}_${index}_user`, type: "user", text: `${id} question ${index}`, time: { created: index * 3 } },
    {
      id: `msg_${id}_${index}_assistant`,
      type: "assistant",
      agent: "7777",
      model: { id: "fixture", providerID: "openai" },
      content: [{ type: "text", text: `${id} answer ${index}` }],
      time: { created: index * 3 + 1, completed: index * 3 + 2 },
    },
  ]).flat()
const streams = new Set<ReadableStreamDefaultController<Uint8Array>>()
const errors: string[] = []
const requests: Record<string, number> = {}
const vcsReads: { mode: string | null; base: string | null }[] = []
let reviewFailure = false
let reviewEmpty = false
let holdVcsDiff: Promise<void> | undefined
let sequence = 0
const emit = (type: string, data: object) => {
  const event = {
    id: `evt_benchmark_${++sequence}`,
    type,
    created: 1000 + sequence,
    data,
    location,
    durable: { aggregateID: sessions[1].id, seq: sequence, version: type === "session.instructions.updated" ? 2 : 1 },
  }
  for (const stream of streams) {
    try {
      stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`))
    } catch {
      streams.delete(stream)
    }
  }
}
const json = (value: unknown) => Response.json(value)
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 0,
  async fetch(request) {
    const url = new URL(request.url)
    const path = url.pathname
    if (!path.startsWith("/api/")) {
      const file = Bun.file(join(dist, path === "/" ? "index.html" : path))
      return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 })
    }
    requests[path] = (requests[path] ?? 0) + 1
    if (path === "/api/event") {
      let active: ReadableStreamDefaultController<Uint8Array>
      return new Response(
        new ReadableStream({
          start(controller) {
            active = controller
            streams.add(controller)
            controller.enqueue(new TextEncoder().encode(": connected\n\n"))
          },
          cancel() {
            streams.delete(active)
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      )
    }
    if (path === "/api/session/active") return json({ data: {} })
    if (path === "/api/project") return json([{ id: "project", time: { created: 1, updated: 1 } }])
    if (path === "/api/fs/list") return json({ location, data: [] })
    if (path === "/api/audio/recording/status")
      return json({
        state: "idle",
        recordingID: null,
        active: false,
        backend: null,
        startedAt: null,
        endedAt: null,
        endReason: null,
        pcmBytes: 0,
        mp3Bytes: 0,
        durationMs: 0,
        progress: "",
        availability: false,
        permission: "unknown",
        environment: "headless",
        errorCode: null,
        errorMessage: null,
        guidance: null,
      } satisfies AudioStatus)
    if (path === "/api/session")
      return json({
        data: verifyHistory ? [...sessions, { ...historySession, revert: historyRevert }] : sessions,
        cursor: {},
      })
    if (path === historyPath) return json({ data: { ...historySession, revert: historyRevert } })
    if (path === `${historyPath}/revert/stage` && request.method === "POST") {
      const { messageID } = await request.json()
      historyRevert = { messageID }
      return json({ data: historyRevert })
    }
    const session = sessions.find((item) => path === `/api/session/${item.id}`)
    if (session) return json({ data: session })
    if (path.endsWith("/message") && path.startsWith("/api/session/")) {
      const id = path.split("/")[3]
      const list = (id === historySession.id ? historyMessages : messages(id)).toReversed()
      const offset = Number(url.searchParams.get("cursor") ?? 0)
      const limit = Number(url.searchParams.get("limit") ?? 36)
      return json({
        data: list.slice(offset, offset + limit),
        cursor: { next: offset + limit < list.length ? String(offset + limit) : undefined },
      })
    }
    if (path.endsWith("/inbox")) return json({ data: [] })
    if (path === "/api/vcs/diff") {
      expect(url.searchParams.get("location[directory]")).toBe(directory)
      expect(url.searchParams.get("context")).toBe("3")
      const mode = url.searchParams.get("mode")
      const base = url.searchParams.get("base")
      vcsReads.push({ mode, base })
      if (holdVcsDiff) await holdVcsDiff
      if (base === "missing-ref") return new Response("Unknown base reference", { status: 400 })
      const file = `${mode}.txt`
      if (mode === "committed" && base === "HEAD") return json({ location, data: [] })
      return json({
        location,
        data: [
          {
            file,
            patch: `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-Before ${mode}\n+After ${mode}\n`,
            additions: 1,
            deletions: 1,
            status: "modified",
          },
        ],
      })
    }
    if (path.endsWith("/diff") && path.startsWith("/api/session/")) {
      if (url.searchParams.get("context") !== "3") errors.push("Review must request bounded patches")
      if (reviewFailure) return new Response("Review unavailable", { status: 500 })
      return json({
        data: reviewEmpty
          ? []
          : [
              {
                file: "notes.txt",
                patch:
                  "diff --git a/notes.txt b/notes.txt\n--- a/notes.txt\n+++ b/notes.txt\n@@ -1 +1 @@\n-Before review\n+After review\n",
                additions: 1,
                deletions: 1,
                status: "modified",
              },
            ],
      })
    }
    if (path === "/api/model/default") return json({ location, data: model })
    if (path === "/api/model") return json({ location, data: [model] })
    if (path === "/api/provider") return json({ location, data: [{ id: "openai", name: "OpenAI", package: "openai" }] })
    if (path === "/api/command") return json({ location, data: [{ name: "review", description: "Review fixture" }] })
    if (path === "/api/skill")
      return json({
        location,
        data: [{ id: "fixture-skill", name: "Fixture skill", path: "/fixture/skill", content: "Review" }],
      })
    if (path === "/api/agent")
      return json({
        location,
        data: [
          {
            id: "explore",
            name: "explore",
            mode: "subagent",
            hidden: false,
            request: { settings: {}, headers: {}, body: {} },
            permissions: [],
          },
          {
            id: "hidden",
            name: "hidden",
            mode: "subagent",
            hidden: true,
            request: { settings: {}, headers: {}, body: {} },
            permissions: [],
          },
          {
            id: "primary",
            name: "primary",
            mode: "primary",
            hidden: false,
            request: { settings: {}, headers: {}, body: {} },
            permissions: [],
          },
        ],
      })
    if (["/api/permission/request", "/api/form"].includes(path)) return json({ location, data: [] })
    errors.push(`${request.method} ${path}`)
    return new Response("Undefined fixture route", { status: 501 })
  },
})
const browser = await chromium.launch({ headless: true, executablePath: process.env.BENCH_BROWSER })
const entries: number[] = []
const switches: number[] = []
const switchClicks: number[] = []
const switchRenders: number[] = []
const streaming: number[] = []
try {
  for (let iteration = 0; iteration < count; iteration++) {
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: "en-US" })
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === server.url.origin) return route.continue()
      errors.push(`External request blocked: ${route.request().resourceType()}`)
      return route.abort()
    })
    await context.addInitScript(
      ({ id, directory }) => {
        Object.assign(window, {
          api: {
            awaitInitialization: async () => ({
              url: location.origin,
              localAgent: "7777",
              welcomeText: "",
              suggestedQuestions: [],
              storageKeys: {
                sessionID: "opencode.7777.session.id",
                sessionDirectory: "opencode.7777.session.directory",
                promptDraft: "opencode.7777.prompt.draft",
              },
            }),
          },
        })
        localStorage.setItem("opencode.7777.session.id", id)
        localStorage.setItem("opencode.7777.session.directory", directory)
      },
      { id: sessions[0].id, directory },
    )
    const page = await context.newPage()
    const verifyReview =
      iteration === 0 && (process.env.BENCH_VERIFY_UI === "true" || process.env.BENCH_VERIFY_REVIEW === "true")
    if (verifyReview || (iteration === 0 && process.env.BENCH_VERIFY_RUNTIME === "true")) await page.clock.install()
    page.on("pageerror", (error) => errors.push(error.message))
    const started = performance.now()
    await page.goto(server.url.href)
    await page
      .getByText(`${sessions[0].id} answer 39`, { exact: true })
      .waitFor({ timeout: 15000 })
      .catch(async (error) => {
        console.error({ errors, requests, body: await page.locator("body").innerText() })
        throw error
      })
    entries.push(performance.now() - started)
    await page.evaluate(() => {
      document.title = "Fixture host"
    })
    await page.getByRole("button", { name: "Recent sessions", exact: true }).click()
    const option = page.getByRole("option").filter({ hasText: "Benchmark B" })
    await option.waitFor()
    const switched = performance.now()
    await option.click()
    const clicked = performance.now()
    switchClicks.push(clicked - switched)
    await page.getByText(`${sessions[1].id} answer 39`, { exact: true }).waitFor()
    switches.push(performance.now() - switched)
    switchRenders.push(performance.now() - clicked)
    // The replacement SSE stream must be open before injecting a turn.
    await page.waitForTimeout(100)
    const data = { sessionID: sessions[1].id, assistantMessageID: "msg_live" }
    emit("session.execution.started", { sessionID: sessions[1].id })
    const stepStarted = 1000 + sequence
    emit("session.step.started", {
      ...data,
      started: stepStarted,
      agent: "7777",
      model: { id: "fixture", providerID: "openai" },
    })
    emit("session.text.started", { ...data, ordinal: 0 })
    const streamed = performance.now()
    for (let index = 0; index < 160; index++) emit("session.text.delta", { ...data, ordinal: 0, delta: "x" })
    emit("session.text.ended", { ...data, ordinal: 0, text: "stream complete" })
    await page.getByText("stream complete", { exact: true }).waitFor()
    streaming.push(performance.now() - streamed)
    if (iteration === 0) {
      await page.screenshot({ path: output.replace(/\.json$/, ".png") })
      if (process.env.BENCH_VERIFY_CONTEXT === "true") {
        // Keep the real command, runtime and dialog together: pure usage tests cannot catch focus or live updates.
        const transcriptPath = `/api/session/${sessions[1].id}/message`
        const transcriptReads = requests[transcriptPath]
        const editor = page.getByRole("textbox", { name: "Message", exact: true })
        const ring = page.getByRole("button", { name: "View context usage", exact: true })
        const command = page.getByRole("option", {
          name: "/context View token usage, context capacity, and session cost",
          exact: true,
        })
        const indicator = ring.locator('[data-component="progress-circle"][data-appearance="indicator"]')
        const ringPercentage = () =>
          indicator.locator('[data-slot="progress-circle-progress"]').evaluate((circle) => {
            const circumference = Number(circle.getAttribute("stroke-dasharray"))
            const offset = Number(circle.getAttribute("stroke-dashoffset"))
            return Math.round(100 * (1 - offset / circumference))
          })
        await expect(ring).toHaveCount(1)
        await expect(ring).toHaveAttribute("aria-haspopup", "dialog")
        await expect(indicator).toHaveAttribute("width", "16")
        await expect.poll(ringPercentage).toBe(0)
        await editor.fill("Keep this draft while checking usage")
        await page.getByRole("button", { name: "Add images and files", exact: true }).click()
        await page.getByRole("menuitem", { name: "Commands /", exact: true }).click()
        await command.click()
        const details = page.getByRole("dialog", { name: "Context usage", exact: true })
        await expect(details.getByRole("status")).toContainText("No assistant usage is available")
        const stat = (label: string) =>
          details
            .locator("dl > div")
            .filter({ has: page.getByText(label, { exact: true }) })
            .locator("dd")
        await expect(stat("Session Created").locator("time")).toHaveAttribute(
          "datetime",
          new Date(sessions[1].time.created).toISOString(),
        )
        const activity = stat("Last Activity")
        await expect(activity).toHaveText("—")
        const loaded = stat("Loaded messages")
        const beforeInstructions = Number(await loaded.innerText())
        expect(beforeInstructions).toBeGreaterThan(9)
        // Closed disclosures must not serialize and mount a file viewer for every loaded message.
        const files = details.locator('[data-component="file"]')
        await expect(files).toHaveCount(0)
        const system = details.getByRole("button", { name: "Latest loaded system message", exact: true })
        await system.press("Enter")
        await expect(details.getByText("No system message is present in the loaded history.")).toBeVisible()
        emit("session.instructions.updated", {
          sessionID: sessions[1].id,
          delta: { "AGENTS.md": "fixture-instructions" },
          text: "**Fixture instructions** for the active session.",
        })
        await expect(details.getByText("Fixture instructions", { exact: true })).toBeVisible()
        await expect(loaded).toHaveText(String(beforeInstructions + 1))
        emit("session.instructions.updated", {
          sessionID: sessions[1].id,
          delta: { "AGENTS.md": "updated-instructions" },
          text: "**Updated instructions** for the active session.",
        })
        await expect(details.getByText("Updated instructions", { exact: true })).toBeVisible()
        await expect(details.getByText("Fixture instructions", { exact: true })).toBeHidden()
        await system.press("Enter")
        const raw = details.getByRole("button", { name: "Raw messages", exact: true })
        await raw.press("Enter")
        await expect(files).toHaveCount(0)
        const assistant = details.getByRole("button", { name: "assistant • msg_live", exact: true })
        await expect(assistant.locator("time")).toHaveAttribute("datetime", new Date(stepStarted).toISOString())
        await assistant.press("Enter")
        await expect(files).toHaveCount(1)
        await expect(files.locator("[data-code]")).toContainText("stream complete")
        expect(requests[transcriptPath]).toBe(transcriptReads)
        emit("session.step.ended", {
          ...data,
          finish: "stop",
          cost: 0.1,
          tokens: { input: 25_450, output: 20, reasoning: 5, cache: { read: 10, write: 15 } },
        })
        emit("session.usage.updated", {
          sessionID: sessions[1].id,
          cost: 1.5,
          tokens: { input: 100_000, output: 200, reasoning: 50, cache: { read: 100, write: 150 } },
        })
        const totals = details.getByRole("row", { name: "Total 25,500 100,500", exact: true })
        await expect(activity.locator("time")).toHaveAttribute("datetime", new Date(stepStarted).toISOString())
        await expect(details.getByRole("row", { name: "Input 25,450 100,000", exact: true })).toBeVisible()
        await expect(totals).toBeVisible()
        await expect(details.getByText("$1.50", { exact: true })).toBeVisible()
        await expect(files.locator("[data-code]")).toContainText('"finish": "stop"')
        await files.scrollIntoViewIfNeeded()
        await page.screenshot({ path: output.replace(/\.json$/, "-context-raw.png") })
        await page.setViewportSize({ width: 390, height: 800 })
        expect(await details.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        expect(await files.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        await files.scrollIntoViewIfNeeded()
        await page.screenshot({ path: output.replace(/\.json$/, "-context-raw-narrow.png") })
        await assistant.press("Enter")
        await expect(files).toHaveCount(0)
        await raw.press("Enter")
        await page.setViewportSize({ width: 1100, height: 800 })
        await totals.scrollIntoViewIfNeeded()
        await page.screenshot({ path: output.replace(/\.json$/, "-context.png") })
        await page.setViewportSize({ width: 390, height: 800 })
        expect(await details.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        await expect(totals).toBeInViewport()
        await page.screenshot({ path: output.replace(/\.json$/, "-context-narrow.png") })
        await details.getByRole("button", { name: "Close", exact: true }).press("Escape")
        await expect(details).toBeHidden()
        await expect(editor).toHaveText("Keep this draft while checking usage")
        await expect(editor).toBeFocused()
        const caret = await editor.evaluate((element) => {
          const selection = window.getSelection()
          return selection?.isCollapsed && element.contains(selection.focusNode) ? selection.focusOffset : undefined
        })
        expect(caret).toBe("Keep this draft while checking usage".length)
        await page.getByRole("button", { name: "Add images and files", exact: true }).click()
        await page.getByRole("menuitem", { name: "Commands /", exact: true }).click()
        await command.click()
        await expect(raw).toHaveAttribute("aria-expanded", "false")
        await expect(files).toHaveCount(0)
        await details.getByRole("button", { name: "Close", exact: true }).click()
        await expect(editor).toHaveText("Keep this draft while checking usage")
        // The shared provider keeps a closed dialog in its stack for 100 ms even after
        // its portal unmounts. A fresh ring open must follow that exit, not replace it.
        await expect(page.locator('[role="dialog"]')).toHaveCount(0)
        await page.waitForTimeout(150)
        await page.setViewportSize({ width: 1100, height: 800 })
        await expect.poll(ringPercentage).toBe(26)
        await ring.hover()
        const tooltip = page.getByRole("tooltip")
        await expect(tooltip.getByText("26%", { exact: true })).toBeVisible()
        await expect(tooltip.getByText("25,500", { exact: true })).toBeVisible()
        await expect(tooltip.getByText("$1.50", { exact: true })).toBeVisible()
        await ring.click()
        await expect(details).toBeVisible()
        await expect(totals).toBeVisible()
        expect((await details.boundingBox())!.width).toBe(900)
        await page.screenshot({ path: output.replace(/\.json$/, "-context-ring.png") })
        await details.getByRole("button", { name: "Close", exact: true }).press("Escape")
        await expect(page.locator('[role="dialog"]')).toHaveCount(0)
        await expect(ring, "Return to ring after pointer open").toBeFocused()
        await ring.press("Enter")
        await expect(details).toBeVisible()
        await expect(raw).toHaveAttribute("aria-expanded", "false")
        await details.getByRole("button", { name: "Close", exact: true }).click()
        await expect(ring, "Return to ring after keyboard open").toBeFocused()
        await expect(editor).toHaveText("Keep this draft while checking usage")
        await editor.fill("")
        await page.setViewportSize({ width: 1100, height: 800 })
      }
      if (process.env.BENCH_VERIFY_UI === "true") {
        const scroll = page.locator('[data-slot="session-message-scroller"]')
        const scroller = scroll.getByRole("region", { name: "scrollable content", exact: true })
        const distance = () => scroller.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)
        await expect.poll(distance).toBeLessThan(10)
        // A composer or dock reflow can briefly enlarge the viewport and clamp its offset.
        // Restore its size in the same task, before Chrome delivers the resulting scroll event.
        const expectFollowAfterReflow = async () => {
          const clamped = await scroller.evaluate((el) => {
            const main = el.closest("main")!
            const previousHeight = main.style.height
            const before = el.scrollTop
            main.style.height = `${main.offsetHeight + 38}px`
            const movement = before - el.scrollTop
            main.style.height = previousHeight
            return movement
          })
          expect(clamped).toBe(38)
          await expect.poll(distance).toBeLessThan(10)
        }
        await expectFollowAfterReflow()
        await scroller.hover()
        await page.mouse.wheel(0, -600)
        const resume = page.getByRole("button", { name: "Jump to latest", exact: true })
        await expect(resume).toBeVisible()
        const reading = await scroller.evaluate((el) => el.scrollTop)
        emit("session.text.started", { ...data, ordinal: 1 })
        emit("session.text.delta", { ...data, ordinal: 1, delta: "\n\nReading position probe\n\n".repeat(20) })
        await expect(page.getByText("Reading position probe", { exact: true }).first()).toBeAttached()
        // Let delayed layout and the old 250 ms gesture window both settle.
        await page.waitForTimeout(350)
        expect(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - reading)).toBeLessThan(2)
        await page.screenshot({ path: output.replace(/\.json$/, "-reading.png") })
        await resume.click()
        await expect.poll(distance).toBeLessThan(10)
        await expect(resume).toBeHidden()
        await expectFollowAfterReflow()
        emit("session.text.delta", { ...data, ordinal: 1, delta: "\n\nFollowing position probe\n\n".repeat(20) })
        await expect(page.getByText("Following position probe", { exact: true }).last()).toBeVisible()
        await expect.poll(distance).toBeLessThan(10)
        await page.setViewportSize({ width: 720, height: 600 })
        await expect.poll(distance).toBeLessThan(10)
        await expect(resume).toBeHidden()
        await page.setViewportSize({ width: 1100, height: 800 })
        await expect.poll(distance).toBeLessThan(10)

        // Shared keyboard navigation must pause the compact auto-follow adapter,
        // keep the reader in place during streaming, and resume on reaching End.
        await scroller.focus()
        await expect(scroller).toBeFocused()
        await page.keyboard.press("PageUp")
        await expect(resume).toBeVisible()
        await expect.poll(distance).toBeGreaterThan(100)
        await page.waitForTimeout(350)
        const keyboardPosition = await scroller.evaluate((el) => el.scrollTop)
        emit("session.text.delta", { ...data, ordinal: 1, delta: "\n\nKeyboard position probe\n\n".repeat(20) })
        await expect(page.getByText("Keyboard position probe", { exact: true }).last()).toBeAttached()
        await page.waitForTimeout(100)
        expect(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - keyboardPosition)).toBeLessThan(2)
        await scroller.press("End")
        await expect.poll(distance).toBeLessThan(10)
        await expect(resume).toBeHidden()
        emit("session.text.delta", { ...data, ordinal: 1, delta: "\n\nKeyboard following probe\n\n".repeat(20) })
        await expect(page.getByText("Keyboard following probe", { exact: true }).last()).toBeVisible()
        await expect.poll(distance).toBeLessThan(10)

        // Dragging the shared scrollbar must navigate the same viewport that
        // the compact adapter observes, without resuming on the next delta.
        const thumb = scroll.locator('.scroll-view__thumb[data-orientation="vertical"]')
        await scroller.hover()
        // Wait for the thumb to settle after streamed content changes its size and position.
        await thumb.hover()
        await page.mouse.down()
        await expect(thumb).toHaveAttribute("data-dragging", "true")
        const box = (await thumb.boundingBox())!
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 120, { steps: 6 })
        await page.mouse.up()
        await expect(resume).toBeVisible()
        const draggedPosition = await scroller.evaluate((el) => el.scrollTop)
        emit("session.text.delta", { ...data, ordinal: 1, delta: "\n\nScrollbar position probe\n\n".repeat(20) })
        await expect(page.getByText("Scrollbar position probe", { exact: true }).last()).toBeAttached()
        await page.waitForTimeout(100)
        expect(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - draggedPosition)).toBeLessThan(2)
        await page.screenshot({ path: output.replace(/\.json$/, "-navigation.png") })
        await resume.click()
        await expect.poll(distance).toBeLessThan(10)

        await page.getByText("Scrollbar position probe", { exact: true }).last().dblclick()
        expect(await page.evaluate(() => window.getSelection()?.toString().length ?? 0)).toBeGreaterThan(0)
        const selectionPosition = await scroller.evaluate((el) => el.scrollTop)
        emit("session.text.delta", { ...data, ordinal: 1, delta: "\n\nSelection position probe\n\n".repeat(20) })
        await expect(page.getByText("Selection position probe", { exact: true }).last()).toBeAttached()
        await expect(resume).toBeVisible()
        expect(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - selectionPosition)).toBeLessThan(2)
        // The control is also usable from the keyboard.
        await resume.focus()
        await page.keyboard.press("Enter")
        await expect.poll(distance).toBeLessThan(10)
        await expect(resume).toBeHidden()

        const editor = page.locator('[contenteditable="true"]').first()
        await editor.fill("/")
        await expect(page.getByText("/review", { exact: true })).toBeVisible()
        await editor.press("Escape")
        await editor.fill("@")
        await expect(page.getByText("@fixture-skill", { exact: true })).toBeVisible()
        await expect(page.getByText("@explore", { exact: true })).toBeVisible()
        await expect(page.getByText("@hidden", { exact: true })).toHaveCount(0)
        await expect(page.getByText("@primary", { exact: true })).toHaveCount(0)
        await editor.press("Escape")
        await editor.fill("")
        await scroller.hover()
        await page.mouse.wheel(0, -600)
        await expect(resume).toBeVisible()
        await page.getByRole("button", { name: "Recent sessions", exact: true }).click()
        await page.getByRole("option").filter({ hasText: "Benchmark A" }).click()
        await expect(page.getByText(`${sessions[0].id} answer 39`, { exact: true })).toBeVisible()
        await expect(page.getByText("stream complete", { exact: true })).toHaveCount(0)
        await expect(resume).toBeHidden()
        await expect.poll(distance).toBeLessThan(10)
        await expectFollowAfterReflow()
        await expect(page.locator("body")).toContainText("9/9")
        if ((await page.title()) !== "Fixture host") throw new Error("The runtime changed the host document title")
      }

      if (verifyReview) {
        // Exercise our demand/transport/dialog integration; session-ui owns the diff controls themselves.
        expect(Object.keys(requests).some((path) => path.endsWith("/diff"))).toBe(false)
        const editor = page.locator('[contenteditable="true"]').first()
        await editor.fill("Keep this draft while reviewing")
        await page.getByRole("button", { name: "Review turn changes", exact: true }).click()
        const review = page.getByRole("dialog")
        await expect(review.getByText("notes.txt", { exact: true })).toBeVisible()
        await review.getByText("notes.txt", { exact: true }).click()
        await expect(review.getByText("After review", { exact: true })).toBeVisible()
        await page.screenshot({ path: output.replace(/\.json$/, "-review.png") })
        await page.setViewportSize({ width: 390, height: 800 })
        await expect(review.getByRole("button", { name: "Refresh changes", exact: true })).toBeVisible()
        expect(await review.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        await page.screenshot({ path: output.replace(/\.json$/, "-review-narrow.png") })
        await page.setViewportSize({ width: 1100, height: 800 })
        reviewFailure = true
        await review.getByRole("button", { name: "Refresh changes", exact: true }).click()
        await expect(review.getByRole("alert")).toContainText("Could not load changes")
        reviewFailure = false
        reviewEmpty = true
        await review.getByRole("button", { name: "Retry", exact: true }).click()
        await expect(review.getByText("No file changes recorded for this turn.", { exact: true })).toBeVisible()

        const chooseMode = async (name: string) => {
          await review.getByRole("button", { name: /Changes to review/ }).click()
          await page.getByRole("option", { name, exact: true }).click()
        }
        await chooseMode("Working tree")
        await expect(review.getByText("working.txt", { exact: true })).toBeVisible()
        await review.getByText("working.txt", { exact: true }).click()
        await expect(review.getByText("After working", { exact: true })).toBeVisible()
        expect(vcsReads.at(-1)).toEqual({ mode: "working", base: null })
        const readsBeforeFileChanges = vcsReads.length
        for (const event of ["add", "change", "unlink"]) {
          emit("filesystem.changed", { file: `${directory}/notes.txt`, event })
        }
        await expect.poll(() => vcsReads.length).toBe(readsBeforeFileChanges + 1)
        await expect(review.getByText("working.txt", { exact: true })).toBeVisible()
        await chooseMode("Branch changes")
        await expect(review.getByText("branch.txt", { exact: true })).toBeVisible()
        expect(vcsReads.at(-1)).toEqual({ mode: "branch", base: null })
        const base = review.getByRole("textbox", { name: "Base reference", exact: true })
        const readsBeforeTyping = vcsReads.length
        await base.fill("missing-ref")
        expect(vcsReads).toHaveLength(readsBeforeTyping)
        await base.press("Enter")
        await expect(review.getByRole("alert")).toContainText("Could not load changes")
        await base.fill(" release/v2 ")
        await review.getByRole("button", { name: "Compare", exact: true }).click()
        await expect(review.getByText("branch.txt", { exact: true })).toBeVisible()
        expect(vcsReads.at(-1)).toEqual({ mode: "branch", base: "release/v2" })
        await expect(review.getByText(/Changes since the common ancestor with release\/v2/)).toBeVisible()
        // A stalled read must release the dialog for Retry without losing the applied comparison.
        const held = Promise.withResolvers<void>()
        const reads = vcsReads.length
        holdVcsDiff = held.promise
        try {
          await review.getByRole("button", { name: "Refresh changes", exact: true }).click()
          await expect.poll(() => vcsReads.length).toBe(reads + 1)
          await expect(review.getByRole("status")).toHaveText("Loading changes…")
          await page.clock.fastForward(30_000)
          await expect(review.getByRole("alert")).toContainText("The server took too long to return the changes.")
          await page.screenshot({ path: output.replace(/\.json$/, "-review-timeout.png") })
        } finally {
          holdVcsDiff = undefined
          held.resolve()
        }
        await review.getByRole("button", { name: "Retry", exact: true }).click()
        await expect(review.getByText("branch.txt", { exact: true })).toBeVisible()
        expect(vcsReads).toHaveLength(reads + 2)
        expect(vcsReads.at(-1)).toEqual({ mode: "branch", base: "release/v2" })
        await review.getByText("branch.txt", { exact: true }).click()
        await expect(review.getByText("After branch", { exact: true })).toBeVisible()
        await page.screenshot({ path: output.replace(/\.json$/, "-review-branch.png") })
        await page.setViewportSize({ width: 390, height: 800 })
        await expect(base).toBeVisible()
        await expect(review.getByRole("button", { name: "Compare", exact: true })).toBeInViewport({ ratio: 1 })
        await base.fill("release/narrow")
        await review.getByRole("button", { name: "Compare", exact: true }).click()
        await expect(review.getByText("branch.txt", { exact: true })).toBeVisible()
        expect(vcsReads.at(-1)).toEqual({ mode: "branch", base: "release/narrow" })
        await review.getByText("branch.txt", { exact: true }).click()
        await expect(review.getByText("After branch", { exact: true })).toBeVisible()
        expect(await review.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        await page.screenshot({ path: output.replace(/\.json$/, "-review-branch-narrow.png") })
        await page.setViewportSize({ width: 1100, height: 800 })
        await chooseMode("Committed changes")
        await expect(review.getByText("committed.txt", { exact: true })).toBeVisible()
        expect(vcsReads.at(-1)).toEqual({ mode: "committed", base: "release/narrow" })
        await expect(
          review.getByText(/Committed changes from the common ancestor with release\/narrow to HEAD/),
        ).toBeVisible()
        await review.getByText("committed.txt", { exact: true }).click()
        await expect(review.getByText("After committed", { exact: true })).toBeVisible()
        await page.screenshot({ path: output.replace(/\.json$/, "-review-committed.png") })
        const committedReadsBeforeTyping = vcsReads.length
        await base.fill("missing-ref")
        expect(vcsReads).toHaveLength(committedReadsBeforeTyping)
        await base.press("Enter")
        await expect(review.getByRole("alert")).toContainText("Could not load changes")
        await base.fill("HEAD")
        await review.getByRole("button", { name: "Compare", exact: true }).click()
        await expect(
          review.getByText("No committed file changes against this base reference.", { exact: true }),
        ).toBeVisible()
        expect(vcsReads.at(-1)).toEqual({ mode: "committed", base: "HEAD" })
        await page.setViewportSize({ width: 390, height: 800 })
        await base.fill("")
        await expect(review.getByRole("button", { name: "Compare", exact: true })).toBeInViewport({ ratio: 1 })
        await review.getByRole("button", { name: "Compare", exact: true }).click()
        await expect(review.getByText("committed.txt", { exact: true })).toBeVisible()
        expect(vcsReads.at(-1)).toEqual({ mode: "committed", base: null })
        await review.getByText("committed.txt", { exact: true }).click()
        await expect(review.getByText("After committed", { exact: true })).toBeVisible()
        expect(await review.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        await page.screenshot({ path: output.replace(/\.json$/, "-review-committed-narrow.png") })
        await page.setViewportSize({ width: 1100, height: 800 })
        await chooseMode("Latest turn")
        await expect(review.getByText("No file changes recorded for this turn.", { exact: true })).toBeVisible()
        await review.getByRole("button", { name: "Close", exact: true }).press("Escape")
        await expect(review).toBeHidden()
        await expect(editor).toHaveText("Keep this draft while reviewing")
        const readsAfterClose = vcsReads.length
        emit("filesystem.changed", { file: `${directory}/notes.txt`, event: "change" })
        await page.waitForTimeout(150)
        expect(vcsReads).toHaveLength(readsAfterClose)
        await editor.fill("")
        reviewEmpty = false
      }
    }
    if (iteration === 0 && process.env.BENCH_VERIFY_RUNTIME === "true") {
      const target = sessions[process.env.BENCH_VERIFY_UI === "true" ? 1 : 0]
      const pattern = `**/api/session/${target.id}/message*`
      let stalled = true
      await page.route(pattern, (route) => {
        if (!stalled) return route.continue()
      })
      const editor = page.getByRole("textbox", { name: "Message", exact: true })
      const read = page.waitForRequest(
        (request) => new URL(request.url()).pathname === `/api/session/${target.id}/message`,
      )
      await page.getByRole("button", { name: "Recent sessions", exact: true }).click()
      await page.getByRole("option").filter({ hasText: target.title }).click()
      await read
      await editor.fill("Keep this draft through a stalled history read")
      await page.clock.fastForward(60_001)
      const retry = page.getByRole("button", { name: "Retry", exact: true })
      await expect(retry).toBeVisible()
      await expect(editor).toHaveText("Keep this draft through a stalled history read")
      await page.screenshot({ path: output.replace(/\.json$/, "-runtime-timeout.png") })
      stalled = false
      await retry.click()
      await expect(retry).toBeHidden()
      await expect(editor).toHaveText("Keep this draft through a stalled history read")
      await expect(page.getByText(`${target.id} answer 39`, { exact: true })).toBeVisible()
      await expect(page.locator('[data-slot="session-header"]')).toContainText("9/9")
      await page.unroute(pattern)
    }
    if (iteration === 0 && verifyHistory) {
      await page.getByRole("button", { name: "Recent sessions", exact: true }).click()
      await page.getByRole("option", { name: /Benchmark history/ }).click()
      const header = page.locator('[data-slot="session-header"]')
      const turns = page.locator('[data-slot="session-message-timeline"] [data-slot="user-message-text"]')
      const editor = page.getByRole("textbox", { name: "Message", exact: true })
      const undo = page.getByRole("button", { name: "Undo", exact: true })
      const redo = page.getByRole("button", { name: "Redo", exact: true })
      const expectWindow = async (first: number) => {
        await expect(turns).toHaveText(Array.from({ length: 9 }, (_, index) => `History turn ${first + index}`))
        await expect(header).toContainText("9/9")
        await expect(undo).toBeEnabled()
      }
      await expectWindow(19)
      await undo.click()
      await expectWindow(18)
      await expect(editor).toHaveText("History turn 27")
      await page.screenshot({ path: output.replace(/\.json$/, "-history-undo.png") })
      await redo.click()
      await expectWindow(19)
      await expect(editor).toHaveText("History turn 28")
    }
    await context.close()
    streams.clear()
  }
  if (errors.length) throw new Error([...new Set(errors)].join("\n"))
  const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b)
    return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
  }
  const result = {
    runs: count,
    medians: { entry: median(entries), switch: median(switches), streaming: median(streaming) },
    entries,
    switches,
    switchClicks,
    switchRenders,
    streaming,
    requests,
    vcsReads,
  }
  await Bun.write(output, JSON.stringify(result, null, 2) + "\n")
  console.log(JSON.stringify(result.medians))
} finally {
  await browser.close()
  server.stop(true)
}
