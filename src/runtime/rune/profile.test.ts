import { expect, test } from "bun:test"
import { channel } from "./channel"
import { profile } from "./profile"

const agent = "plm-meeting"
const sessionKey = "opencode.plm-meeting.session.id"
const directoryKey = "opencode.plm-meeting.session.directory"
const draft = "opencode.plm-meeting.prompt.draft"
const directory = "/project/agent-plm-meeting"

async function open(
  localAgent: string,
  entries: Record<string, string> = { [sessionKey]: "ses_a", [draft]: "start" },
  session?: string,
  overrides: { directory?: string; draft?: string; welcomeText?: string } = {},
) {
  const writes: Record<string, string>[] = []
  const sent = Promise.withResolvers<void>()
  const next = Promise.withResolvers<void>()
  const ids: number[] = []
  const storageKeys = { sessionID: sessionKey, promptDraft: overrides.draft ?? draft, sessionDirectory: directoryKey }
  const link = channel((message) => {
    const frame = JSON.parse(message)
    const call = JSON.parse(frame.text)
    if (call.op === "bootstrap") {
      const settings = { localAgent, storageKeys, welcomeText: overrides.welcomeText ?? "Meeting welcome" }
      const text = JSON.stringify({ directory: overrides.directory ?? directory, entries, session, settings })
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

test.each(["7777", "cybros-bi", "build", ""])("refuses %s in a Meeting document", async (name) => {
  await expect(open(name)).rejects.toThrow("Missing Meeting destination")
})

test.each([{ directory: "/project/BI" }, { draft: "opencode.7777.prompt.draft" }, { welcomeText: " " }])(
  "refuses inconsistent Meeting scope %j",
  async (override) => {
    await expect(open(agent, {}, undefined, override)).rejects.toThrow("Missing Meeting destination")
  },
)

test(`${agent} pairs each selection with its own draft across a late save, restart and direct open`, async () => {
  const doc = await open(agent)
  const fork = JSON.stringify({ prompt: "seed", attachments: [{ url: "data:text/plain;base64,QQ==" }] })
  doc.config.select("ses_b")
  doc.config.storage.setItem(draft, fork)
  await doc.sent
  expect(doc.writes[0]).toMatchObject({ [sessionKey]: "ses_b", [draft]: fork })
  doc.config.storage.setItem(draft, "edited")
  doc.config.select("ses_a")
  expect(doc.config.storage.getItem(draft)).toBe("start")
  doc.config.storage.setItem(draft, "original")
  doc.config.select("ses_b")
  expect(doc.config.storage.getItem(draft)).toBe("edited")
  const saved = doc.config.flush()
  doc.reply(200)
  await doc.next
  expect(doc.writes[1]).toMatchObject({ [sessionKey]: "ses_b", [draft]: "edited" })
  doc.reply(500)
  expect(await saved).toBe(false)

  // Discarding an unacknowledged change reopens the last complete snapshot.
  const previous = await open(agent, doc.writes[0], "ses_a")
  expect(previous.config.storage.getItem(draft)).toBe("start")
  previous.config.select("ses_b")
  expect(previous.config.storage.getItem(draft)).toBe(fork)
  await previous.sent
  previous.reply(200)
  expect(await previous.config.flush()).toBe(true)

  const retry = doc.config.flush()
  await Promise.resolve()
  expect(doc.writes[2]).toEqual(doc.writes[1])
  doc.reply(200)
  expect(await retry).toBe(true)
  const reopened = await open(agent, doc.writes[2], "ses_a")
  expect(reopened.config.storage.getItem(draft)).toBe("original")
  reopened.config.select("ses_b")
  expect(reopened.config.storage.getItem(draft)).toBe("edited")
  await reopened.sent
  reopened.reply(200)
  expect(await reopened.config.flush()).toBe(true)
})

test(`${agent} isolates the fresh draft, creation edits, successful send and confirmed deletion`, async () => {
  const doc = await open(agent, { [draft]: "fresh" }, "ses_a")
  const storage = doc.config.storage
  expect(storage.getItem(draft)).toBeNull()
  storage.setItem(draft, "A")
  doc.config.select("ses_b")
  storage.setItem(draft, "B")
  doc.config.select()
  expect(storage.getItem(draft)).toBe("fresh")
  storage.removeItem(draft)
  storage.setItem(draft, "newer")
  doc.config.select("ses_created", true)
  expect(storage.getItem(draft)).toBe("newer")
  doc.config.select()
  expect(storage.getItem(draft)).toBeNull()
  storage.setItem(draft, "unrelated")
  doc.config.select("ses_a")
  expect(storage.getItem(draft)).toBe("A")
  doc.config.removed("ses_b")
  expect(storage.getItem(draft)).toBe("A")
  doc.config.removed("ses_a")
  expect(storage.getItem(draft)).toBe("unrelated")
  doc.config.select("ses_created")
  expect(storage.getItem(draft)).toBe("newer")
  storage.removeItem(draft)
  doc.config.select()
  await doc.sent
  expect(doc.writes).toEqual([{ [directoryKey]: directory, [draft]: "unrelated" }])
  doc.reply(200)
  expect(await doc.config.flush()).toBe(true)
})

test(`${agent} recovers from a full profile without evicting another draft`, async () => {
  const entries = Object.fromEntries(Array.from({ length: 253 }, (_, i) => [`${draft}:session:ses_${i}`, "keep"]))
  const doc = await open(agent, { ...entries, [sessionKey]: "ses_a", [draft]: "original" })
  doc.config.select("ses_b")
  doc.config.storage.setItem(draft, "over limit")
  await doc.sent
  expect(Object.keys(doc.writes[0])).toHaveLength(257)
  doc.reply(500)
  expect(await doc.config.flush()).toBe(false)
  expect(doc.warnings).toEqual(["save"])
  expect(doc.config.storage.getItem(draft)).toBe("over limit")
  doc.config.storage.removeItem(draft)
  await doc.next
  expect(Object.keys(doc.writes[1])).toHaveLength(256)
  expect(doc.writes[1]).toEqual({
    ...entries,
    [sessionKey]: "ses_b",
    [directoryKey]: directory,
    [draft + ":session:ses_a"]: "original",
  })
  doc.reply(200)
  expect(await doc.config.flush()).toBe(true)
})

test.each([200, 500])(`${agent} flushes the newest draft after a held save returns %s`, async (status) => {
  const doc = await open(agent)
  doc.config.storage.setItem(draft, "A")
  await doc.sent
  doc.config.storage.setItem(draft, "B🐾")
  const saved = doc.config.flush()
  doc.reply(status)
  await doc.next
  expect(doc.writes.map((row) => row[draft])).toEqual(["A", "B🐾"])
  doc.reply(200)
  expect(await saved).toBe(true)
  expect(doc.warnings).toEqual([])
})

test(`${agent} preserves the latest denied edit without retrying a withdrawn lease`, async () => {
  const doc = await open(agent)
  doc.config.storage.setItem(draft, "A")
  await doc.sent
  doc.config.storage.setItem(draft, "B")
  doc.reply(403)
  expect(await doc.config.flush()).toBe(false)
  expect(await doc.config.flush()).toBe(false)
  expect(doc.config.storage.getItem(draft)).toBe("B")
  expect(doc.writes).toHaveLength(1)
})

test(`${agent} clears only a matching deleted selection and retries an unacknowledged snapshot on request`, async () => {
  const doc = await open(agent)
  doc.config.removed("ses_other")
  expect(doc.config.storage.getItem(draft)).toBe("start")
  doc.config.removed("ses_a")
  doc.config.removed("ses_a")
  await doc.sent
  doc.reply(500)
  expect(await doc.config.flush()).toBe(false)
  expect(doc.warnings).toEqual(["save"])
  expect(doc.writes).toEqual([{ [directoryKey]: directory }])
  const retry = doc.config.flush()
  await doc.next
  doc.reply(200)
  expect(await retry).toBe(true)
  expect(doc.writes).toHaveLength(2)
})
