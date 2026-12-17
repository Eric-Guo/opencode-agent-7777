import { readFile } from "node:fs/promises"
import type { SessionMessageAssistant } from "@opencode/client/promise"
import { expect, test, type Page } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "PLM fixture Electron/44", locale: "en-US" })

const transcript: SessionMessageAssistant = {
  id: "msg_recording",
  type: "assistant",
  agent: "plm-meeting",
  model: { id: "fixture", providerID: "fixture" },
  time: { created: 1, completed: 2 },
  finish: "stop",
  content: [
    {
      type: "tool",
      id: "recording",
      name: "audio_transcriptions",
      time: { created: 1, completed: 2 },
      state: {
        status: "completed",
        input: { file: "[audio bytes omitted]" },
        content: [{ type: "text", text: "We agreed to keep the courtyard open." }],
      },
    },
  ],
}

test("stopping in a fresh draft saves audio before creating a session and keeps unsent notes", async ({ page }) => {
  const { sessions, errors } = await setupSession(page)
  const calls: string[] = []
  const audio = Buffer.from([1, 2, 3])
  await page.route("**/api/audio/recording/start", (route) =>
    route.fulfill({
      json: { active: true, state: "recording", recordingID: "rec", startedAt: 10, durationMs: 0, progress: "" },
    }),
  )
  await page.route("**/api/audio/recording/rec/stop", (route) => route.fulfill({ body: audio }))
  await page.route("**/api/experimental/fs/write?*", (route) => {
    calls.push("save")
    expect(route.request().postDataBuffer()).toEqual(audio)
    return route.fulfill({ json: { data: { path: "record_10.mp3" } } })
  })
  await page.route("**/api/audio/recording/rec/release", (route) => route.fulfill({ status: 204 }))
  await page.route("**/api/session", (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    calls.push("create")
    expect(route.request().postDataJSON()).toMatchObject({ agent: "plm-meeting", location: sessions[0].location })
    return route.fulfill({ json: { data: sessions[1] } })
  })
  await page.route("**/api/session/ses_1/message*", (route) =>
    route.fulfill({ json: { data: calls.includes("transcribe") ? [transcript] : [], cursor: {} } }),
  )
  await page.route("**/api/audio/transcriptions/ses_1", (route) => {
    calls.push("transcribe")
    expect(route.request().postDataBuffer()).toEqual(audio)
    return route.fulfill({ json: { data: transcript } })
  })
  await page.getByRole("button", { name: "New session", exact: true }).click()
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep this draft")
  await page.getByText("Start", { exact: true }).click()
  await page.getByText("Stop", { exact: true }).click()
  await expect.poll(() => calls).toEqual(["save", "create", "transcribe"])
  await expect(page.getByRole("button", { name: "Generate minutes" })).toBeVisible()
  await expect(editor).toHaveText("Keep this draft")
  expect(errors).toEqual([])
})

async function capturePrompts(page: Page) {
  await page.route("**/api/session/ses_0/agent", (route) => route.fulfill({ status: 204 }))
  const sent: string[] = []
  await page.route("**/api/session/ses_0/prompt", (route) => {
    const input = route.request().postDataJSON()
    sent.push(input.text)
    expect(input.files ?? []).toEqual([])
    return route.fulfill({
      json: {
        data: {
          id: input.id,
          sessionID: "ses_0",
          type: "user",
          delivery: "steer",
          payload: { text: input.text },
          time: { created: 3 },
        },
      },
    })
  })
  return sent
}

test("Generate minutes sends one follow-up against a restored recording without uploading it again", async ({
  page,
}) => {
  const { errors } = await setupSession(page, undefined, [transcript])
  const sent = await capturePrompts(page)
  await page.getByRole("button", { name: "Generate minutes" }).click()
  await expect.poll(() => sent).toEqual([expect.stringContaining("latest transcript")])
  expect(errors).toEqual([])
})

test("a transcript inside execute offers minutes without sending existing notes", async ({ page }) => {
  const { errors, writes } = await setupSession(page, undefined, [
    {
      ...transcript,
      content: [
        {
          type: "tool",
          name: "execute",
          id: "call",
          time: { created: 1, completed: 2 },
          state: {
            status: "completed",
            input: {},
            content: [{ type: "text", text: "Keep the courtyard open." }],
            metadata: { toolCalls: [{ tool: "audio_transcriptions", status: "completed" }] },
          },
        },
      ],
    },
  ])
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep these notes")
  await page.getByRole("button", { name: "Generate minutes" }).click()
  await expect(editor).toContainText("Keep these notes")
  await expect(editor).toContainText("latest transcript")
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

function minutes(html: string): SessionMessageAssistant {
  return {
    ...transcript,
    id: "msg_summary",
    time: { created: 3, completed: 4 },
    content: [
      {
        type: "tool",
        name: "execute",
        id: "summary",
        time: { created: 3, completed: 4 },
        state: {
          status: "completed",
          input: {},
          metadata: { toolCalls: [{ tool: "edit_html", status: "completed" }] },
          content: [
            { type: "text", text: '{"remaining_count":0}' },
            {
              type: "file",
              mime: "text/html",
              name: "纪要.html",
              uri: "data:text/html;base64," + Buffer.from(html).toString("base64"),
            },
          ],
        },
      },
    ],
  }
}

test("minutes render with template styles in an isolated preview and download unchanged", async ({ page }) => {
  const html =
    '<!DOCTYPE html><html><head><style>h1{color:teal}</style></head><body><h1>庭院开放</h1><script>document.querySelector("h1").remove()</script><img src="https://example.invalid/test.png"></body></html>'
  const requests: string[] = []
  await page.route("https://example.invalid/**", (route) => {
    requests.push(route.request().url())
    return route.abort()
  })
  const { errors } = await setupSession(page, undefined, [transcript, minutes(html)])
  await expect(page.getByRole("button", { name: "Generate minutes" })).toHaveCount(0)
  await page.getByRole("button", { name: "Preview minutes" }).click()
  const dialog = page.getByRole("dialog")
  const heading = dialog.frameLocator("iframe").getByRole("heading", { name: "庭院开放" })
  await expect(heading).toHaveCSS("color", "rgb(0, 128, 128)")
  const downloading = page.waitForEvent("download")
  await dialog.getByRole("button", { name: "Download HTML" }).click()
  const file = await downloading
  expect(file.suggestedFilename()).toBe("纪要.html")
  expect(await readFile(await file.path(), "utf8")).toBe(html)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  expect(requests).toEqual([])
  expect(errors).toEqual([])
})

test("an unfinished template never replaces the transcript action", async ({ page }) => {
  await setupSession(page, undefined, [transcript, minutes("<h1>{{TITLE}}</h1>")])
  await expect(page.getByRole("button", { name: "Generate minutes" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Preview minutes" })).toHaveCount(0)
})

const actions = [
  { name: "Verify decisions", expected: "separate revision" },
  { name: "Extract action items", expected: "only confirmed action items" },
  { name: "Draft PLM work packages", expected: "Do not create or update any PLM records" },
]

for (const action of actions) {
  test(action.name + " uses the current session and sends only the follow-up", async ({ page }) => {
    const { errors } = await setupSession(page, undefined, [transcript, minutes("<h1>Summary</h1>")])
    const sent = await capturePrompts(page)
    await page.getByRole("button", { name: action.name, exact: true }).click()
    await expect.poll(() => sent).toEqual([expect.stringContaining(action.expected)])
    expect(errors).toEqual([])
  })
}

test("the layout picker keeps the original and requests the selected template in the same session", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 })
  const { errors } = await setupSession(page, undefined, [minutes("<h1>Minutes</h1>")])
  const sent = await capturePrompts(page)
  const preview = page.getByRole("button", { name: "Preview minutes" })
  const more = page.getByRole("button", { name: "More meeting actions" })
  await expect(more).toBeVisible()
  expect((await more.boundingBox())?.y).toEqual((await preview.boundingBox())?.y)
  await more.click()
  const items = page.getByRole("menuitem")
  await expect(items).toHaveText([
    ...actions.map((action) => action.name),
    "A · Strategic overview",
    "B · Formal minutes",
    "C · Action board",
    "D · Decision follow-up",
  ])
  await page.getByRole("menuitem", { name: "D · Decision follow-up" }).click()
  await expect.poll(() => sent).toEqual([expect.stringContaining("template D")])
  expect(sent[0]).toContain("retain the original")
  expect(errors).toEqual([])
})
