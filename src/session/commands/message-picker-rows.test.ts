import { expect, test } from "bun:test"
import type { SessionMessageUser } from "@opencode/client/promise"
import { forkMessageRows, matchingForkRows } from "./fork-message-rows"
import { jumpMessageRows, matchingJumpRows } from "./jump-to-message"

const prompt = (id: string, text: string): SessionMessageUser => ({ type: "user", id, text, time: { created: 1 } })

test("Jump searches explicit display text and returns the first matching card excerpt; Fork searches its label", () => {
  const messages: SessionMessageUser[] = [
    { ...prompt("old", "Private draft"), metadata: { displayText: "Public   preview" } },
    {
      ...prompt("new", "Model text"),
      metadata: {
        displayText: "Review",
        comments: [{ type: "quote", text: "Check\nthe total", comment: "Check the subtotal" }],
      },
    },
  ]
  const jump = jumpMessageRows(messages, "Attachment")
  const fork = forkMessageRows(messages, "Attachment")
  expect(matchingJumpRows(jump, "")).toEqual([
    { id: "new", label: "Review" },
    { id: "old", label: "Public preview" },
  ])
  expect(matchingJumpRows(jump, " CHECK   the ")).toEqual([{ id: "new", label: "Check the total" }])
  expect(matchingJumpRows(jump, "Private")).toEqual([])
  expect(matchingForkRows(fork, "check")).toEqual([])
  expect(matchingForkRows(fork, "PRIVATE draft")).toEqual([{ id: "old", label: "Private draft" }])
})

test("both previews fall back to attachment names and the message ID while Fork retains literal whitespace", () => {
  const messages: SessionMessageUser[] = [
    prompt("empty", ""),
    {
      ...prompt("files", " "),
      files: [
        { name: "my  file.txt", mime: "text/plain", source: { type: "inline" }, data: "" },
        { name: "", mime: "text/plain", source: { type: "inline" }, data: "" },
      ],
    },
  ]
  const fork = forkMessageRows(messages, "附件")
  expect(matchingForkRows(fork, "")).toEqual([
    { id: "files", label: "my  file.txt, 附件" },
    { id: "empty", label: "empty" },
  ])
  expect(matchingForkRows(fork, "my file")).toEqual([])
  const jump = jumpMessageRows(messages, "附件")
  expect(matchingJumpRows(jump, "")).toEqual([
    { id: "files", label: "my file.txt, 附件" },
    { id: "empty", label: "empty" },
  ])
  expect(messages.map((message) => message.id)).toEqual(["empty", "files"])
})
