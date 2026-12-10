import { expect, test } from "bun:test"
import type { SessionMessageUser } from "@opencode/client/promise"
import { forkMessageRows, matchingForkRows } from "./fork-message-rows"
import { jumpMessageRows, matchingJumpRows } from "./jump-to-message"

function prompt(id: string, text: string): SessionMessageUser {
  return { type: "user", id, text, time: { created: 1 } }
}

test("previews use display text, attachment names, or the ID in newest-first order", () => {
  const messages: SessionMessageUser[] = [
    prompt("empty", ""),
    {
      ...prompt("files", " "),
      files: [
        { name: "notes.txt", mime: "text/plain", source: { type: "inline" }, data: "" },
        { name: "", mime: "text/plain", source: { type: "inline" }, data: "" },
      ],
    },
    { ...prompt("latest", "Model input"), metadata: { displayText: "Visible\npreview" } },
  ]
  const rows = jumpMessageRows(messages, "附件")
  expect(matchingJumpRows(rows, " ")).toEqual([
    { id: "latest", label: "Visible preview" },
    { id: "files", label: "notes.txt, 附件" },
    { id: "empty", label: "empty" },
  ])
  expect(matchingJumpRows(rows, "model input")).toEqual([])
  expect(messages.map((message) => message.id)).toEqual(["empty", "files", "latest"])
})

test("returns the first matching excerpt from the prompt, its attachments and its cards", () => {
  const messages: SessionMessageUser[] = [
    {
      ...prompt("review", "Model input"),
      files: [{ name: "draft.txt", mime: "text/plain", source: { type: "inline" }, data: "" }],
      metadata: {
        displayText: "Review",
        attachments: [{ name: "report.csv", path: "/workspace/report.csv", mime: "text/csv" }],
        comments: [
          { type: "quote", text: "Intro ".repeat(20) + "Check\nthe total", comment: "Check the subtotal" },
          { path: "src/version.ts", comment: "Keep the version" },
        ],
      },
    },
  ]
  const rows = jumpMessageRows(messages, "Attachment")
  expect(matchingJumpRows(rows, " CHECK    the ")).toEqual([{ id: "review", label: "…Intro Intro Check the total" }])
  for (const label of ["report.csv", "draft.txt", "version.ts", "Keep the version"]) {
    expect(matchingJumpRows(rows, label)).toEqual([{ id: "review", label }])
  }
  const fork = forkMessageRows(messages, "Attachment")
  expect(matchingForkRows(fork, " REVIEW ")).toEqual([{ id: "review", label: "Review" }])
  expect(matchingForkRows(fork, "Check the total")).toEqual([])
})
