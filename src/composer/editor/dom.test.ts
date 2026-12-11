import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { installDOM } from "@/test/dom"
import {
  editorMatchesPrompt,
  getCursorPosition,
  parseComposerEditor,
  pasteComposerText,
  renderComposerEditor,
  setCursorPosition,
} from "./dom"
import { promptText } from "../prompt-parts"
import { prependHistoryEntry } from "../history/entry"
import type { ComposerPrompt } from "../types"

let cleanup: () => void

beforeEach(() => {
  cleanup = installDOM()
})

afterEach(() => {
  mock.restore()
  cleanup()
})

test.each([
  { html: "abc", text: "abc" },
  { html: "a<span>b<b>c</b></span>", text: "abc" },
  { html: "a<br>b", text: "a\nb" },
  { html: "<div>a</div><p>b</p>", text: "a\nb" },
  { html: "a\u200B😀<br>b", text: "a\u200B😀\nb" },
])("matches split text runs using the parser's offsets in $html", ({ html, text }) => {
  const editor = document.createElement("div")
  editor.innerHTML = html
  const prompt: ComposerPrompt = [
    { type: "text", content: "", start: 0, end: 0 },
    { type: "text", content: text.slice(0, 2), start: 0, end: 2 },
    { type: "image", id: "attachment", filename: "a.txt", mime: "text/plain", blob: { id: "a", url: "data:,a" } },
    { type: "text", content: text.slice(2), start: 2, end: text.length },
  ]
  expect(editorMatchesPrompt(editor, prompt)).toBe(true)
  expect(promptText(parseComposerEditor(editor))).toBe(text)
  expect(editorMatchesPrompt(editor, [{ type: "text", content: text + "x", start: 0, end: text.length + 1 }])).toBe(
    false,
  )
  expect(editorMatchesPrompt(editor, [{ type: "text", content: text.slice(1), start: 0, end: text.length - 1 }])).toBe(
    false,
  )
})

test("matching mention labels retain the newest compact metadata without rewriting the DOM", () => {
  const editor = document.createElement("div")
  const original: ComposerPrompt = [{ type: "file", path: "a.ts", content: "@a.ts", start: 0, end: 5 }]
  renderComposerEditor(editor, original)
  const node = editor.firstChild
  const current: ComposerPrompt = [
    {
      type: "file",
      path: "a.ts",
      content: "@a.ts",
      start: 0,
      end: 5,
      url: "file:///workspace/a.ts#L2-L4",
      selection: { startLine: 2, startChar: 0, endLine: 4, endChar: 3 },
      source: { type: "file", path: "a.ts", text: { value: "selection", start: 20, end: 29 } },
    },
  ]
  expect(editorMatchesPrompt(editor, current)).toBe(true)
  expect(editor.firstChild).toBe(node)
  expect(parseComposerEditor(editor)).toEqual([
    {
      type: "file",
      path: "a.ts",
      content: "@a.ts",
      start: 0,
      end: 5,
      url: "file:///workspace/a.ts#L2-L4",
      selection: { startLine: 2, startChar: 0, endLine: 4, endChar: 3 },
      source: { type: "file", path: "a.ts", text: { value: "selection", start: 20, end: 29 } },
    },
  ])
  expect(original).toEqual([{ type: "file", path: "a.ts", content: "@a.ts", start: 0, end: 5 }])
  expect(editorMatchesPrompt(editor, [{ type: "text", content: "@a.ts", start: 0, end: 5 }])).toBe(false)
})

test.each([
  { type: "file", path: "a.ts", mime: "text/plain", filename: "a.ts", content: "@same", start: 0, end: 5 },
  { type: "file", path: "directory", mime: "application/x-directory", content: "@same", start: 0, end: 5 },
  { type: "agent", name: "agent", content: "@same", start: 0, end: 5 },
] satisfies ComposerPrompt)("detects a changed $type target behind the same label", (part) => {
  const editor = document.createElement("div")
  renderComposerEditor(editor, [part])
  expect(editorMatchesPrompt(editor, [part])).toBe(true)
  const changed = part.type === "file" ? { ...part, path: "different" } : { ...part, name: "different" }
  expect(editorMatchesPrompt(editor, [changed])).toBe(false)
})

test("same-title session pills retain the selected ID through DOM edits and native cloning", () => {
  const id = "018f1234-5678-7000-8000-000000000001"
  const part = { type: "session", id, content: "@Same title", start: 0, end: 11 } as const
  const editor = document.createElement("div")
  renderComposerEditor(editor, [part])
  expect(editorMatchesPrompt(editor, [{ ...part, id: "018f1234-5678-7000-8000-000000000002" }])).toBe(false)
  const clone = editor.cloneNode(true) as HTMLDivElement
  clone.prepend("See ")
  expect(parseComposerEditor(clone)).toEqual([
    { type: "text", content: "See ", start: 0, end: 4 },
    { ...part, start: 4, end: 15 },
  ])
  clone.querySelector("span")!.removeAttribute("title")
  expect(parseComposerEditor(clone)).toEqual([{ type: "text", content: "See @Same title", start: 0, end: 15 }])
})

test("editing a recalled prompt preserves mention metadata and leaves its history snapshot intact", () => {
  const prompt: ComposerPrompt = [
    { type: "text", content: "😀", start: 99, end: 99 },
    { type: "text", content: "\n", start: 99, end: 99 },
    {
      type: "file",
      path: "a.ts",
      content: "@a.ts",
      start: 99,
      end: 99,
      url: "file:///workspace/a.ts#L2-L4",
      selection: { startLine: 2, startChar: 0, endLine: 4, endChar: 3 },
      source: { type: "file", path: "a.ts", text: { value: "original", start: 20, end: 28 } },
    },
    { type: "agent", name: "review", content: "@review", start: 99, end: 99 },
    { type: "text", content: "\u200B ", start: 99, end: 99 },
  ]
  const saved = prependHistoryEntry([], prompt)[0]
  const snapshot = structuredClone(saved)
  const editor = document.createElement("div")
  document.body.append(editor)
  renderComposerEditor(editor, saved.prompt)
  editor.firstChild!.textContent = "x😀\n"

  expect(parseComposerEditor(editor)).toEqual([
    { type: "text", content: "x😀\n", start: 0, end: 4 },
    {
      type: "file",
      path: "a.ts",
      content: "@a.ts",
      start: 4,
      end: 9,
      url: "file:///workspace/a.ts#L2-L4",
      selection: { startLine: 2, startChar: 0, endLine: 4, endChar: 3 },
      source: { type: "file", path: "a.ts", text: { value: "original", start: 20, end: 28 } },
    },
    { type: "agent", name: "review", content: "@review", start: 9, end: 16 },
    { type: "text", content: "\u200B ", start: 16, end: 18 },
  ])
  expect(saved).toEqual(snapshot)
  expect(prompt.map((part) => "start" in part && part.start)).toEqual([99, 99, 99, 99, 99])
  expect(saved.prompt.map((part) => "start" in part && part.start)).toEqual([0, 3, 8, 15])
})

// The expected offsets are literal prompt offsets, independent of the caret implementation.
test.each([
  { name: "line breaks", html: "ab<br>cd", text: "ab\ncd", positions: [0, 2, 3, 4, 5] },
  { name: "blank lines", html: "a<br><br>b", text: "a\n\nb", positions: [0, 1, 2, 3, 4] },
  {
    name: "file mentions",
    html: 'ab<span data-mention="file" data-path="file" contenteditable="false">@file</span><br>cd',
    text: "ab@file\ncd",
    positions: [0, 2, 7, 8, 10],
  },
  {
    name: "nested text and mentions",
    html: '<span>a<b>b</b><span data-mention="agent" contenteditable="false">@agent</span></span><br>c',
    text: "ab@agent\nc",
    positions: [0, 1, 2, 8, 9, 10],
  },
  { name: "literal Unicode text", html: "a\u200B😀<br>b", text: "a\u200B😀\nb", positions: [0, 1, 2, 4, 5, 6] },
])("maps the caret to prompt offsets across $name", ({ html, text, positions }) => {
  const editor = document.createElement("div")
  editor.innerHTML = html
  document.body.append(editor)
  expect(promptText(parseComposerEditor(editor))).toBe(text)
  for (const position of positions) {
    setCursorPosition(editor, position)
    const selection = window.getSelection()!
    expect(editor.contains(selection.anchorNode)).toBe(true)
    expect(selection.isCollapsed).toBe(true)
    const anchor = selection.anchorNode
    const element = anchor instanceof HTMLElement ? anchor : anchor?.parentElement
    expect(element?.closest("[data-mention]") === null).toBe(true)
    expect(getCursorPosition(editor)).toBe(position)
  }
})

test("reads a browser caret after a break before inserting a mention", () => {
  const editor = document.createElement("div")
  editor.innerHTML = "first<br>@fi"
  document.body.append(editor)
  const range = document.createRange()
  range.setStart(editor.lastChild!, 3)
  range.collapse(true)
  window.getSelection()!.addRange(range)
  expect(getCursorPosition(editor)).toBe(9)
})

test("keeps a restored caret outside an atomic mention", () => {
  const editor = document.createElement("div")
  editor.innerHTML = '<span data-mention="file" contenteditable="false">@file</span>'
  document.body.append(editor)
  for (const [position, offset] of [
    [0, 0],
    [2, 1],
    [5, 1],
  ]) {
    setCursorPosition(editor, position)
    expect(window.getSelection()!.anchorNode === editor).toBe(true)
    expect(window.getSelection()!.anchorOffset).toBe(offset)
  }
})

test.each(["", "abc", "a<br>"])("restores an empty or out-of-range caret in %j", (html) => {
  const editor = document.createElement("div")
  editor.innerHTML = html
  document.body.append(editor)
  setCursorPosition(editor, 100)
  expect(editor.contains(window.getSelection()!.anchorNode)).toBe(true)
  expect(getCursorPosition(editor)).toBe(html === "" ? 0 : html === "abc" ? 3 : 2)
  setCursorPosition(editor, -1)
  expect(getCursorPosition(editor)).toBe(0)
})

test("falls back to one plain-text edit, replacing the selection and retaining adjacent mentions", () => {
  const editor = document.createElement("div")
  editor.innerHTML = '<span data-mention="agent" data-name="agent" contenteditable="false">@agent</span> old tail'
  document.body.append(editor)
  const range = document.createRange()
  range.setStart(editor.lastChild!, 1)
  range.setEnd(editor.lastChild!, 4)
  window.getSelection()!.addRange(range)
  spyOn(document, "execCommand").mockReturnValue(false)
  const edits: { text: string; cursor: number; type: string; data: string | null }[] = []
  editor.addEventListener("input", (event) => {
    const input = event as InputEvent
    edits.push({
      text: promptText(parseComposerEditor(editor)),
      cursor: getCursorPosition(editor),
      type: input.inputType,
      data: input.data,
    })
  })
  const preventDefault = mock(() => {})

  pasteComposerText({
    currentTarget: editor,
    clipboardData: { getData: () => "<b>&\r\nnext" },
    preventDefault,
  } as unknown as ClipboardEvent)

  expect(preventDefault).toHaveBeenCalledTimes(1)
  expect(parseComposerEditor(editor)[0]).toEqual({
    type: "agent",
    name: "agent",
    content: "@agent",
    start: 0,
    end: 6,
  })
  expect(editor.querySelector("b")).toBeNull()
  expect(edits).toEqual([{ text: "@agent <b>&\nnext tail", cursor: 16, type: "insertFromPaste", data: "<b>&\nnext" }])
  expect(window.getSelection()!.isCollapsed).toBe(true)
})

test.each(["absent", "external"])("does not apply fallback paste to an %s selection", (selection) => {
  const editor = document.createElement("div")
  editor.textContent = "draft"
  const outside = document.createElement("div")
  outside.textContent = "outside"
  document.body.append(editor, outside)
  if (selection === "external") setCursorPosition(outside, 3)
  const descriptor = Object.getOwnPropertyDescriptor(document, "execCommand")
  Object.defineProperty(document, "execCommand", { configurable: true, value: undefined })
  try {
    const onInput = mock(() => {})
    editor.addEventListener("input", onInput)
    pasteComposerText({
      currentTarget: editor,
      clipboardData: { getData: () => "replacement" },
      preventDefault() {},
    } as unknown as ClipboardEvent)
    expect(editor.textContent).toBe("draft")
    expect(outside.textContent).toBe("outside")
    expect(onInput).not.toHaveBeenCalled()
  } finally {
    if (descriptor) Object.defineProperty(document, "execCommand", descriptor)
    else delete (document as { execCommand?: typeof document.execCommand }).execCommand
  }
})
