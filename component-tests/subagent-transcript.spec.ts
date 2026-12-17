import { expect, test } from "@playwright/test"
import { mockEvents } from "./session.fixture"

test("follows nested child transcripts without navigating or changing the parent draft", async ({ page }) => {
  await mockEvents(page)
  let deleted = false
  const writes: string[] = []
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.route("**/api/7777/**", (route) => {
    const url = new URL(route.request().url())
    const id = url.pathname.split("/").at(-1)!
    const json = (body: unknown) => route.fulfill({ json: body })
    if (id === "manage" && route.request().postDataJSON()?.action === "workspace.list") return json({ items: [] })
    if (id === "manage" && route.request().postDataJSON()?.action === "extension.list") return json([])
    if (route.request().method() !== "GET") writes.push(id + " " + (route.request().postData() ?? ""))
    if (id === "connection") return json({ scope: "scope", agent: "Agent", workspace: "Workspace" })
    if (id === "choices") return json({ models: [], runners: [], approvals: ["ask"] })
    if (id === "rounds") return json({ rounds: [{ task_key: "spawn", status: "completed", calls: { items: [] } }] })
    if (id === "task") return json({ name: "spawn", child: "worker", captures: [] })
    const child = id !== "parent"
    if (child && url.searchParams.get("parent") !== (id === "worker" ? "parent" : "worker"))
      return route.fulfill({ status: 404, json: { error: "Wrong parent" } })
    if (id === "nested" && deleted) return route.fulfill({ status: 404, json: { error: "Deleted" } })
    const turns = Array.from({ length: id === "worker" ? 11 : 1 }, (_, i) => ({
      id: id + i,
      position: i,
      prompt: id + " prompt " + i,
      text: id + " answer " + i,
      status: id === "nested" ? "running" : "completed",
      created: 1000,
      variant: id + "-v" + i,
      run: child ? null : "run",
      children: id === "worker" && i === 10 ? ["nested"] : [],
    }))
    return json({
      detail: { title: id, owned: child, writable: !child, archived: false },
      turns,
      pending: [],
      decisions: [],
      busy: id === "nested",
    })
  })

  await page.goto("/component-tests/nexus-chat.html#/workspaces/w/conversations/parent")
  const editor = page.getByRole("textbox", { name: "Message", exact: true })
  await editor.fill("Keep this draft")
  await page.getByRole("button", { name: "Tools and activity" }).click()
  await page.getByRole("button", { name: /spawn · completed/ }).click()
  const opener = page.getByRole("button", { name: "Subagent transcript", exact: true })
  await opener.click()
  const viewer = page.getByRole("dialog", { name: "Subagent transcript" }).last()
  await expect(viewer.getByText("worker prompt 2", { exact: true })).toBeVisible()
  await expect(viewer.getByText("worker prompt 1", { exact: true })).toHaveCount(0)
  await expect(viewer.getByRole("textbox")).toHaveCount(0)
  const find = viewer.getByRole("button", { name: "Find in conversation" })
  await find.click()
  const query = viewer.getByRole("searchbox")
  await query.fill("worker answer")
  await expect(viewer.getByText("1/9", { exact: true })).toBeVisible()
  await query.press("Escape")
  await expect(find).toBeFocused()
  const nested = viewer.getByRole("button", { name: "View transcript for nested" })
  await nested.click()
  await expect(viewer.getByText("nested answer 0")).toBeVisible()
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent("fixture-frame", {
        detail: JSON.stringify({
          type: "text_delta",
          turn_public_id: "nested0",
          variant_public_id: "nested-v0",
          text: "Live nested result",
        }),
      }),
    ),
  )
  await expect(viewer.getByText("Live nested result")).toBeVisible()
  deleted = true
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh")))
  await expect(viewer.getByText("This subagent conversation is unavailable.")).toBeVisible()
  await expect(viewer.getByText("Live nested result")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(nested).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(opener).toBeFocused()
  await expect(editor).toHaveText("Keep this draft")
  await expect(page).toHaveURL(/conversations\/parent$/)
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})
