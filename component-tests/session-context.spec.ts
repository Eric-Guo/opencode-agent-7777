import type { SessionMessageInfo } from "@opencode/client/promise"
import { expect, test } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US", timezoneId: "UTC" })

const created = Date.UTC(2026, 11, 17, 9, 45)
const id = "msg_assistant_1234567890abcdef1234567890abcdef"

function history(): SessionMessageInfo[] {
  return [
    { type: "system", id: "msg_0", text: "Instructions", time: { created: 0 } },
    { type: "user", id: "msg_1", text: "First question", time: { created: created - 2 } },
    { type: "user", id: "msg_2", text: "Follow-up", time: { created: created - 1 } },
    {
      type: "assistant",
      id,
      agent: "7777",
      model: { id: "fixture", providerID: "fixture" },
      content: Array.from({ length: 40 }, (_, i) => ({ type: "text", text: `Part ${i}` })),
      time: { created, completed: created + 60000 },
    },
  ]
}

test("context counts loaded records and keeps a long raw message identifiable while scrolling", async ({ page }) => {
  const { errors, writes } = await setupSession(page, undefined, history())
  const ring = page.getByRole("button", { name: "View context usage" })
  await ring.click()
  const dialog = page.getByRole("dialog", { name: "Context usage" })
  const inspector = dialog.getByRole("region", { name: "Inspect context" })
  const stat = (label: string) => inspector.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) })
  await expect(stat("Loaded messages").locator("dd")).toHaveText("4")
  await expect(stat("User").locator("dd")).toHaveText("2")
  await expect(stat("Assistant").locator("dd")).toHaveText("1")

  const files = inspector.locator('[data-component="file"]')
  const raw = inspector.getByRole("button", { name: "Raw messages", exact: true })
  await raw.press("Enter")
  const header = inspector.getByRole("button", { name: `assistant • ${id}`, exact: true })
  await expect(header).toHaveAccessibleDescription("Dec 17, 2026, 9:45 AM")
  await expect(header.locator("time")).toHaveAttribute("datetime", new Date(created).toISOString())
  await expect(files).toHaveCount(0)
  await header.press("Enter")
  await expect(files).toHaveCount(1)
  await expect(files.locator("[data-code]")).toContainText("Part 0")
  const scroller = dialog.locator("[data-scrollable]").first()
  for (const width of [1100, 360]) {
    await page.setViewportSize({ width, height: 760 })
    await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight / 2))
    await expect
      .poll(() =>
        header.evaluate((el) => {
          const viewport = el.closest("[data-scrollable]")!.getBoundingClientRect()
          const rect = el.getBoundingClientRect()
          const time = el.querySelector("time")!.getBoundingClientRect()
          return Math.abs(rect.top - viewport.top) < 2 && time.bottom <= rect.bottom && el.scrollWidth <= el.clientWidth
        }),
      )
      .toBe(true)
    expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await header.click()
  await expect(files).toHaveCount(0)
  await expect(header).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(ring).toBeFocused()
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("the context inspector localizes counts and raw timestamps in Chinese", async ({ page }) => {
  const { errors } = await setupSession(page, undefined, history())
  await page.getByRole("button", { name: /Switch language to/ }).click()
  await page.getByRole("button", { name: "查看上下文使用情况" }).click()
  const inspector = page.getByRole("region", { name: "检查上下文" })
  for (const label of ["已加载消息", "用户", "助手"])
    await expect(inspector.getByText(label, { exact: true })).toBeVisible()
  await inspector.getByRole("button", { name: "原始消息" }).click()
  const header = inspector.getByRole("button", { name: `assistant • ${id}`, exact: true })
  await expect(header.locator("time")).toHaveText(/2026年12月17日\s*09:45/)
  expect(errors).toEqual([])
})
