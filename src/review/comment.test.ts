import { expect, test } from "bun:test"
import { reviewCommentCard } from "./comment"

const diff = {
  file: "index.ts",
  status: "modified" as const,
  additions: 2,
  deletions: 2,
  patch: "@@ -10 +10 @@\n-old A\n+new A\n@@ -40,2 +40,2 @@\n context\n-old B\n+new B\n",
}

test.each([
  ["additions", "new B"],
  ["deletions", "old B"],
] as const)("captures the %s buffer using original line numbers in a later patch hunk", (side, text) => {
  const result = reviewCommentCard(
    { file: diff.file, selection: { start: 41, end: 40, side }, comment: "Check this" },
    diff,
  )
  expect(result).toEqual({
    type: "file",
    path: "index.ts",
    origin: "review",
    side,
    selection: { startLine: 40, endLine: 41, startChar: 0, endChar: 0 },
    comment: "Check this",
    preview: "context\n" + text,
  })
})

test("records both sides when selecting old and new versions of the same line", () => {
  expect(
    reviewCommentCard(
      {
        file: diff.file,
        selection: { start: 41, end: 41, side: "deletions", endSide: "additions" },
        comment: "Compare",
      },
      diff,
    ),
  ).toMatchObject({ side: "deletions", endSide: "additions", preview: "old B\nnew B" })
})
