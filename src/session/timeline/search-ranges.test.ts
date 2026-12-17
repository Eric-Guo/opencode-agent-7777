import { afterEach, beforeEach, expect, test } from "bun:test"
import { installDOM } from "@/test/dom"
import { timelineSearchRanges } from "./search-ranges"

let cleanup: () => void
beforeEach(() => (cleanup = installDOM()))
afterEach(() => cleanup())

function transcript(html: string) {
  const root = document.createElement("div")
  root.innerHTML = html
  return root
}

function answer(partID: string, html: string) {
  return `<div data-slot="session-turn-assistant-content">
    <div data-component="text-part" data-timeline-part-id="${partID}">
      <div data-slot="text-part-body">${html}</div>
    </div>
  </div>`
}

test("finds occurrences in folded prompts and across inline answer markup in transcript order", () => {
  const root = transcript(`
    <div data-component="user-message" data-timeline-part-id="prompt:text:0">
      <div data-slot="user-message-text">
        <div data-slot="user-message-fold" data-folded style="max-height: 8lh"><span>First Match</span></div>
        <button data-slot="user-message-fold-toggle">Read more</button>
      </div>
    </div>
    ${answer("answer:1", "<p>First <strong>Mat</strong><a href='#'>ch</a></p><p>First Match and First Match</p>")}
  `)
  const hits = timelineSearchRanges(root, "  first match  ")

  expect(hits.map(({ partID, occurrence, range }) => [partID, occurrence, range.toString()])).toEqual([
    ["prompt:text:0", 0, "First Match"],
    ["answer:1", 0, "First Match"],
    ["answer:1", 1, "First Match"],
    ["answer:1", 2, "First Match"],
  ])
  const inline = hits[1]!.range
  expect(inline.startContainer.textContent).toBe("First ")
  expect(inline.startOffset).toBe(0)
  expect(inline.endContainer.parentElement?.tagName).toBe("A")
  expect(inline.endOffset).toBe(2)
  expect(timelineSearchRanges(root, "Read more")).toEqual([])
})

test("keeps message controls, hidden text and other transcript content out of results", () => {
  const root = transcript(`
    <div data-component="user-message" data-timeline-part-id="prompt:text:0">
      <div data-slot="user-message-text">
        <div data-slot="user-message-quotes">repeat</div>
        <button>repeat</button><span aria-hidden="true">repeat</span>
      </div>
    </div>
    <div data-timeline-part-id="tool"><div data-slot="text-part-body">repeat</div></div>
    <div hidden>${answer("hidden", "repeat")}</div>
    ${answer(
      "answer:1",
      `<p>repeat</p><p style="visibility:hidden">repeat</p>
      <div data-slot="markdown-code-toolbar">repeat</div>
      <details><summary>repeat</summary><p>repeat</p></details>
      <details open><summary>open</summary><p>repeat</p></details>`,
    )}
  `)
  expect(
    timelineSearchRanges(root, "repeat").map(({ partID, range }) => [
      partID,
      range.startContainer.parentElement?.tagName,
    ]),
  ).toEqual([
    ["answer:1", "P"],
    ["answer:1", "SUMMARY"],
    ["answer:1", "P"],
  ])
})

test("keeps matches from spanning separate blocks or controls", () => {
  const root = transcript(answer("answer:1", "<p>left</p><p>right</p><p>left<button>Copy</button>right</p>"))
  expect(timelineSearchRanges(root, "leftright")).toEqual([])
  expect(timelineSearchRanges(root, " \n ")).toEqual([])
})

test("includes a displayed session reference without matching the token it replaces", () => {
  const root = transcript(answer("answer", '<p>See <button data-session-reference="ses_hidden">@Budget</button></p>'))
  expect(timelineSearchRanges(root, "see @budget")[0]?.range.toString()).toBe("See @Budget")
  expect(timelineSearchRanges(root, "ses_hidden")).toEqual([])
})

test("matches Unicode case and literal punctuation at original DOM offsets", () => {
  const root = transcript(answer("answer:1", "<p>İ 𐐀Σ [x].*? 𐐨ς [x].*?</p>"))
  const hits = timelineSearchRanges(root, "𐐨σ [x].*?")

  expect(hits.map(({ range }) => [range.toString(), range.startOffset, range.endOffset])).toEqual([
    ["𐐀Σ [x].*?", 2, 12],
    ["𐐨ς [x].*?", 13, 23],
  ])
})
