import { expect, test } from "@playwright/test"
import { setupSession } from "./session.fixture"

test.use({ userAgent: "7777 fixture Electron/44", locale: "en-US" })

test("shared controls follow the active language with a picker and unsent draft open", async ({ page }) => {
  const { errors, writes } = await setupSession(page)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep this draft")
  await expect(button("Send")).toBeEnabled()
  await button("Recent sessions").click()
  await page.getByRole("combobox", { name: "Search sessions" }).fill("Second")
  await expect(button("Clear")).toBeVisible()

  // Change the language without an outside pointer press dismissing the picker first.
  await page.getByRole("button", { name: "Switch language to 中文", includeHidden: true }).dispatchEvent("click")
  const search = page.getByRole("combobox", { name: "搜索会话" })
  await expect(search).toHaveValue("Second")
  await button("清除").click()
  await expect(search).toHaveValue("")
  await expect(search).toBeFocused()
  await search.press("Escape")
  await expect(page.getByRole("textbox", { name: "消息", exact: true })).toHaveText("Keep this draft")
  await expect(button("发送")).toBeEnabled()

  await button("添加图片和文件").click()
  await expect(page.getByRole("menuitem", { name: "添加图片和文件" })).toBeVisible()
  await page.keyboard.press("Escape")
  await button("后续消息处理方式").click()
  await expect(page.getByRole("menuitemradio", { name: "引导" })).toBeVisible()
  await expect(page.getByRole("menuitemradio", { name: "加入队列" })).toBeVisible()
  await page.keyboard.press("Escape")
  await button("查看本轮变更").click()
  await button("关闭").click()
  await button("切换语言为 English").click()
  await expect(editor).toHaveText("Keep this draft")
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test("question hints and custom answers follow the production language provider", async ({ page }) => {
  await setupSession(page)
  await page.route(
    (url) => url.pathname === "/api/form",
    (route) =>
      route.fulfill({
        json: {
          location: { directory: "C:\\Work\\Agent" },
          data: [
            {
              id: "frm_question",
              sessionID: "ses_0",
              title: "Choose an option",
              metadata: { kind: "question" },
              fields: [
                { key: "first", type: "string", options: [{ value: "one", label: "One" }] },
                { key: "second", type: "multiselect", options: [{ value: "two", label: "Two" }] },
              ],
            },
          ],
        },
      }),
  )
  await page.reload()
  const dock = page.locator('[data-component="session-question-dock"]')
  const hint = dock.locator('[data-slot="question-hint"]')
  await expect(hint).toHaveText("Select one answer")
  await dock.getByRole("radio", { name: /Type your own answer/ }).click()
  await dock.getByPlaceholder("Type your answer…").fill("Keep this answer")
  await dock.getByRole("button", { name: "Collapse question", exact: true }).click()
  await page.getByRole("button", { name: "Switch language to 中文" }).click()
  await expect(dock.getByPlaceholder("输入你的答案…")).toBeHidden()
  await dock.getByRole("button", { name: "展开问题", exact: true }).click()
  await expect(dock.getByRole("button", { name: "收起问题", exact: true })).toBeVisible()
  await expect(hint).toHaveText("选择一个答案")
  await expect(dock.getByPlaceholder("输入你的答案…")).toHaveValue("Keep this answer")
  await dock.getByRole("button", { name: "下一步" }).click()
  await expect(hint).toHaveText("选择所有适用的答案")
  await expect(dock.getByRole("checkbox", { name: /输入自己的答案/ })).toBeVisible()
  await page.getByRole("button", { name: "切换语言为 English" }).click()
  await expect(hint).toHaveText("Pick any")
})
