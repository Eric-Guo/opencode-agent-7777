import type { FileDiffInfo } from "@opencode/client/promise"
import { resolveFileDiff } from "@opencode/session-ui/session-diff"
import type { SessionReviewLineComment } from "@opencode/session-ui/session-review"
import type { PromptCard } from "@/composer/schema"

export function reviewCommentCard(input: SessionReviewLineComment, diff: FileDiffInfo): PromptCard {
  const range = input.selection
  const side = range.side ?? "additions"
  const endSide = range.endSide ?? side
  const startLine = Math.min(range.start, range.end)
  const endLine = Math.max(range.start, range.end)
  const file = resolveFileDiff(diff)
  // Partial patches store contiguous hunk buffers, while selections use original file line numbers.
  const lineAt = (line: number, side: typeof endSide) => {
    const old = side === "deletions"
    const lines = old ? file.deletionLines : file.additionLines
    if (!file.isPartial) return lines[line - 1]
    for (const hunk of file.hunks) {
      const offset = line - (old ? hunk.deletionStart : hunk.additionStart)
      if (offset >= 0 && offset < (old ? hunk.deletionCount : hunk.additionCount))
        return lines[(old ? hunk.deletionLineIndex : hunk.additionLineIndex) + offset]
    }
  }
  const preview =
    side !== endSide
      ? [lineAt(range.start, side), lineAt(range.end, endSide)]
      : [lineAt(startLine, side), startLine < endLine ? lineAt(startLine + 1, side) : undefined]
  return {
    type: "file",
    path: input.file,
    comment: input.comment,
    origin: "review",
    selection: { startLine, endLine, startChar: 0, endChar: 0 },
    side: range.start <= range.end ? side : endSide,
    ...(endSide !== side && { endSide: range.start <= range.end ? endSide : side }),
    preview:
      preview
        .filter((line) => line !== undefined)
        .map((line) => line.replace(/\r?\n$/, ""))
        .join("\n") || undefined,
  }
}
