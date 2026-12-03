import { expect, test, type Locator } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

for (const mac of [false, true]) {
  const chord = mac ? "Meta+[" : "Alt+ArrowLeft"
  test(`${chord} goes back in the active question from the session header`, async ({ page }) => {
    await page.addInitScript(
      (platform) => Object.defineProperty(navigator, "platform", { value: platform }),
      mac ? "MacIntel" : "Win32",
    )
    const { errors } = await setupSession(page)
    const release = Promise.withResolvers<void>()
    let pending = true
    const replies: unknown[] = []
    await page.route(
      (url) => url.pathname === "/api/form",
      (route) =>
        route.fulfill({
          json: {
            location: { directory: "C:\\Work\\Agent" },
            data: pending
              ? [
                  {
                    id: "shortcuts",
                    sessionID: "ses_0",
                    title: "Question",
                    metadata: { kind: "question" },
                    fields: [
                      { key: "first", type: "string", options: [{ label: "One", value: "one" }] },
                      { key: "second", type: "string", options: [] },
                    ],
                  },
                ]
              : [],
          },
        }),
    )
    await page.route("**/api/session/ses_0/form/shortcuts/reply", async (route) => {
      replies.push(route.request().postDataJSON())
      await release.promise
      pending = false
      await route.fulfill({ status: 204 })
    })
    await page.reload()
    const dock = page.locator('[data-component="session-question-dock"]')
    const header = page.getByRole("button", { name: "Recent sessions", exact: true })
    const step = dock.locator('[data-slot="question-header-title"]')
    const dispatchBack = (target: Locator, extra: KeyboardEventInit = {}) =>
      target.evaluate((el, init) => el.dispatchEvent(new KeyboardEvent("keydown", init)), {
        key: mac ? "[" : "ArrowLeft",
        metaKey: mac,
        altKey: !mac,
        bubbles: true,
        cancelable: true,
        ...extra,
      })
    await expect(step).toHaveText("1 of 2 questions")
    expect(await dispatchBack(header)).toBe(true)
    const one = dock.getByRole("radio", { name: "One", exact: true })
    await one.press("1")
    const next = dock.getByRole("button", { name: "Next" })
    await next.click()
    const back = dock.getByRole("button", { name: "Back", exact: true })
    await expect(back).toHaveAttribute("aria-keyshortcuts", chord)
    const own = dock.getByRole("radio", { name: /Type your own answer/ })
    await own.press("1")
    const custom = dock.getByRole("textbox")
    await custom.fill("keep 123")
    expect(await dispatchBack(custom, { isComposing: true })).toBe(true)
    expect(await dispatchBack(header, { shiftKey: true })).toBe(true)
    expect(await dispatchBack(page.locator("body"))).toBe(true)
    await header.click()
    const search = page.getByRole("combobox", { name: "Search sessions" })
    expect(await dispatchBack(search)).toBe(true)
    await search.press("Escape")
    await expect(step).toHaveText("2 of 2 questions")
    await header.press(chord)
    await expect(one).toBeChecked()
    await expect(one).toBeFocused()
    expect(await dispatchBack(one, { repeat: true })).toBe(false)
    expect(await dispatchBack(one)).toBe(true)
    await next.click()
    await expect(own).toBeChecked()
    await own.click()
    await expect(custom).toHaveValue("keep 123")
    await dock.getByRole("button", { name: "Collapse question" }).click()
    await header.press(chord)
    await expect(step).toHaveText("1 of 2 questions")
    await expect(header).toBeFocused()
    await dock.getByRole("button", { name: "Expand question" }).click()
    await next.click()
    const submit = dock.getByRole("button", { name: "Submit", exact: true })
    await submit.click()
    await expect(submit).toBeDisabled()
    expect(await dispatchBack(header)).toBe(false)
    await expect(step).toHaveText("2 of 2 questions")
    release.resolve()
    await expect(dock).toBeHidden()
    expect(await dispatchBack(header)).toBe(true)
    expect(replies).toEqual([{ answer: { first: "one", second: "keep 123" } }])
    expect(errors).toEqual([])
  })
}
