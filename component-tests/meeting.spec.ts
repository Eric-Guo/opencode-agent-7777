import type { SessionMessageAssistant } from "@opencode/client/promise"
import { expect, test } from "@playwright/test"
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
  await expect(editor).toHaveText("Keep this draft")
  expect(errors).toEqual([])
})
