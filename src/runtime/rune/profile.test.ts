import { expect, test } from "bun:test"
import { channel } from "./channel"
import { profile } from "./profile"

async function open(localAgent: string) {
  const writes: Record<string, string>[] = []
  const sent = Promise.withResolvers<void>()
  const next = Promise.withResolvers<void>()
  const ids: number[] = []
  const storageKeys = { sessionID: "session", promptDraft: "draft", sessionDirectory: "directory" }
  const link = channel((message) => {
    const frame = JSON.parse(message)
    const call = JSON.parse(frame.text)
    if (call.op === "bootstrap") {
      const settings = { localAgent, storageKeys }
      const text = JSON.stringify({ directory: "/project", entries: { session: "ses_a", draft: "start" }, settings })
      link.receive({ id: frame.id, status: 200, text, last: true, event: false })
      return
    }
    writes.push(call.body)
    ids.push(frame.id)
    if (writes.length === 1) sent.resolve()
    if (writes.length === 2) next.resolve()
  })
  const warnings: string[] = []
  const config = await profile(link, () => warnings.push("save"))
  return {
    config,
    writes,
    warnings,
    sent: sent.promise,
    next: next.promise,
    reply(status: number) {
      link.receive({ id: ids.shift()!, status, text: "{}", last: true, event: false })
    },
  }
}

for (const agent of ["7777", "cybros-bi"]) {
  test.each([200, 500])(`${agent} flushes the newest draft after a held save returns %s`, async (status) => {
    const doc = await open(agent)
    doc.config.storage.setItem("draft", "A")
    await doc.sent
    doc.config.storage.setItem("draft", "B🐾")
    const saved = doc.config.flush()
    doc.reply(status)
    await doc.next
    expect(doc.writes.map((row) => row.draft)).toEqual(["A", "B🐾"])
    doc.reply(200)
    expect(await saved).toBe(true)
    expect(doc.warnings).toEqual([])
  })

  test(`${agent} preserves the latest denied edit without retrying a withdrawn lease`, async () => {
    const doc = await open(agent)
    doc.config.storage.setItem("draft", "A")
    await doc.sent
    doc.config.storage.setItem("draft", "B")
    doc.reply(403)
    expect(await doc.config.flush()).toBe(false)
    expect(await doc.config.flush()).toBe(false)
    expect(doc.config.storage.getItem("draft")).toBe("B")
    expect(doc.writes).toHaveLength(1)
  })

  test(`${agent} clears only a matching deleted selection and retries an unacknowledged snapshot on request`, async () => {
    const doc = await open(agent)
    doc.config.removed("ses_other")
    expect(doc.config.storage.getItem("draft")).toBe("start")
    doc.config.removed("ses_a")
    doc.config.removed("ses_a")
    await doc.sent
    doc.reply(500)
    expect(await doc.config.flush()).toBe(false)
    expect(doc.warnings).toEqual(["save"])
    expect(doc.writes).toEqual([{ directory: "/project" }])
    const retry = doc.config.flush()
    await doc.next
    doc.reply(200)
    expect(await retry).toBe(true)
    expect(doc.writes).toHaveLength(2)
  })
}
