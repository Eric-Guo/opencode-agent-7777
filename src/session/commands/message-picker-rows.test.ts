import { expect, test } from "bun:test"
import type { SessionMessageUser } from "@opencode/client/promise"
import { matchingPickerRows, messagePickerRows } from "./message-picker-rows"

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
  const rows = messagePickerRows(messages, "附件")
  expect(matchingPickerRows(rows, " ")).toEqual([
    { id: "latest", label: "Visible preview" },
    { id: "files", label: "notes.txt, 附件" },
    { id: "empty", label: "empty" },
  ])
  expect(matchingPickerRows(rows, "model input")).toEqual([])
  expect(messages.map((message) => message.id)).toEqual(["empty", "files", "latest"])
})

test("returns the first matching excerpt from the prompt, its attachments and its cards", () => {
  const rows = messagePickerRows(
    [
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
    ],
    "Attachment",
  )
  expect(matchingPickerRows(rows, " CHECK    the ")).toEqual([{ id: "review", label: "…Intro Intro Check the total" }])
  for (const label of ["report.csv", "draft.txt", "version.ts", "Keep the version"]) {
    expect(matchingPickerRows(rows, label)).toEqual([{ id: "review", label }])
  }
})
