import { Skill } from "@opencode/schema/skill"
import { parseSessionMention } from "@opencode/util/session-mention"
import type { ComposerFilePart, ComposerPrompt } from "../types"
import { createPromptBuilder, isAttachment, type MentionPart } from "../prompt-parts"

function getTextLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent?.length ?? 0
  if (node instanceof HTMLElement && node.tagName === "BR") return 1
  return Array.from(node.childNodes).reduce((length, child) => length + getTextLength(child), 0)
}

// Attachments capture the beginning of a selection; typing follows its anchor.
export function getCursorPosition(editor: HTMLElement, edge: "anchor" | "start" = "anchor") {
  const selection = window.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
  const node = edge === "start" ? range?.startContainer : selection?.anchorNode
  if (!range || !node || !editor.contains(node)) return edge === "start" ? 0 : getTextLength(editor)
  const before = range.cloneRange()
  before.selectNodeContents(editor)
  before.setEnd(node, edge === "start" ? range.startOffset : selection!.anchorOffset)
  return getTextLength(before.cloneContents())
}

export function setCursorPosition(editor: HTMLElement | undefined, cursor: number) {
  if (!editor) return
  const range = document.createRange()
  let remaining = Math.max(0, cursor)
  const visit = (node: Node): boolean => {
    if (node.nodeType === Node.TEXT_NODE) {
      const length = node.textContent?.length ?? 0
      if (remaining <= length) {
        range.setStart(node, remaining)
        return true
      }
      remaining -= length
      return false
    }
    if (!(node instanceof HTMLElement)) return false
    const mention = !!node.dataset.mention
    if (mention || node.tagName === "BR") {
      const length = mention ? (node.textContent?.length ?? 0) : 1
      if (remaining <= length) {
        // Mentions are atomic, non-editable pills. Never place a caret in their text node.
        if (remaining === 0) range.setStartBefore(node)
        else if (!mention && node.nextSibling?.nodeType === Node.TEXT_NODE) range.setStart(node.nextSibling, 0)
        else range.setStartAfter(node)
        return true
      }
      remaining -= length
      return false
    }
    return Array.from(node.childNodes).some(visit)
  }
  if (!Array.from(editor.childNodes).some(visit)) {
    range.selectNodeContents(editor)
    range.collapse(false)
  } else range.collapse(true)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

export function clipboardText(clipboard: DataTransfer | null) {
  return clipboard?.getData("text/plain").replace(/\r\n?/g, "\n") ?? ""
}

export function insertComposerText(text: string) {
  // insertText emits input events per line, repeatedly parsing and saving the draft.
  // Escaped HTML inserts multiline text once and preserves native selection and undo.
  const multiline = text.includes("\n")
  const value = multiline ? text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") : text
  return (
    typeof document.execCommand === "function" &&
    document.execCommand(multiline ? "insertHTML" : "insertText", false, value)
  )
}

export function pasteComposerText(event: ClipboardEvent) {
  const text = clipboardText(event.clipboardData)
  if (!text) return
  event.preventDefault()
  if (insertComposerText(text)) return
  const target = event.currentTarget
  const selection = window.getSelection()
  if (!(target instanceof HTMLElement) || !selection?.rangeCount || !target.contains(selection.anchorNode)) return
  const range = selection.getRangeAt(0)
  range.deleteContents()
  const node = document.createTextNode(text)
  range.insertNode(node)
  range.setStartAfter(node)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: text }))
}

// Programmatic multiline insertion does not reliably reveal the caret in a scroll viewport.
export function revealComposerCursor(editor: HTMLElement | undefined, viewport: HTMLElement | undefined) {
  const selection = window.getSelection()
  if (!editor || !viewport || !selection?.isCollapsed || !selection.rangeCount) return
  if (!editor.contains(selection.anchorNode)) return
  const caret = selection.getRangeAt(0).getBoundingClientRect()
  if (!caret.height) return
  const bounds = viewport.getBoundingClientRect()
  if (caret.bottom > bounds.bottom - 8) viewport.scrollTop += caret.bottom - bounds.bottom + 8
  if (caret.top < bounds.top + 8) viewport.scrollTop += caret.top - bounds.top - 8
}

const mentionParts = new WeakMap<HTMLElement, MentionPart>()

export function editorSessionID(element: HTMLElement) {
  if (element.dataset.mention !== "session") return
  const original = mentionParts.get(element)
  // Native undo can restore a clone with no WeakMap entry.
  return original?.type === "session" ? original.id : parseSessionMention(element.title)?.id
}

// Follow the parser's text/block/mention rules without rebuilding the prompt on each store echo.
// Reading every matching part also keeps in-place Solid store edits subscribed.
export function editorMatchesPrompt(editor: HTMLElement, prompt: ComposerPrompt) {
  let index = 0
  let offset = 0
  const nextPart = () => {
    for (; index < prompt.length; index++, offset = 0) {
      const part = prompt[index]!
      if (isAttachment(part)) continue
      if (part.type !== "text" || part.content.length > offset) return part
    }
  }
  const textMatches = (text: string) => {
    let start = 0
    while (start < text.length) {
      const part = nextPart()
      if (part?.type !== "text") return false
      const length = Math.min(text.length - start, part.content.length - offset)
      if (start === 0 && length === text.length) {
        if (!part.content.startsWith(text, offset)) return false
      } else {
        for (let i = 0; i < length; i++)
          if (text.charCodeAt(start + i) !== part.content.charCodeAt(offset + i)) return false
      }
      start += length
      offset += length
    }
    return true
  }
  const matches = (node: Node): boolean => {
    if (node.nodeType === Node.TEXT_NODE) return textMatches(node.textContent ?? "")
    if (!(node instanceof HTMLElement)) return true
    if (node.dataset.mention) {
      const part = nextPart()
      if (!part || part.type === "text" || isAttachment(part) || offset !== 0) return false
      const kind = part.type === "file" && part.mime === "application/x-directory" ? "reference" : part.type
      if (node.dataset.mention !== kind || node.textContent !== part.content) return false
      if (part.type === "session" && node.title !== part.id) return false
      if (part.type === "agent" && node.dataset.name !== part.name) return false
      if (part.type === "skill" && (node.dataset.id !== part.id || node.dataset.name !== part.name)) return false
      if (
        part.type === "file" &&
        (node.dataset.path !== part.path ||
          node.dataset.mime !== (part.mime || undefined) ||
          node.dataset.filename !== (part.filename || undefined))
      )
        return false
      // The label can stay while a restored draft changes its URL, selection or source metadata.
      // Keep the parser's reference current even when the DOM does not need replacing.
      mentionParts.set(node, part)
      index++
      return true
    }
    if (node.tagName === "BR") return textMatches("\n")
    for (let child = node.firstChild; child; child = child.nextSibling) if (!matches(child)) return false
    return true
  }
  for (let node = editor.firstChild; node; node = node.nextSibling) {
    if (!matches(node)) return false
    if (node.nextSibling && node instanceof HTMLElement && (node.tagName === "DIV" || node.tagName === "P")) {
      if (!textMatches("\n")) return false
    }
  }
  return nextPart() === undefined
}

export function isPromptInlineBlank(prompt: ComposerPrompt) {
  return prompt.every((part) => isAttachment(part) || (part.type === "text" && part.content.length === 0))
}

// The parser normalizes these browser-created placeholders to an empty draft.
export function isEditorDomBlank(node: Node): boolean {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (/[^\n\u200B]/.test(child.textContent ?? "")) return false
    } else if (child instanceof HTMLElement) {
      if (child.dataset.mention || (child.tagName !== "BR" && !isEditorDomBlank(child))) return false
    }
  }
  return true
}

export function renderComposerEditor(editor: HTMLDivElement, prompt: ComposerPrompt) {
  const active = document.activeElement === editor
  editor.replaceChildren(
    ...prompt.flatMap<Node>((part) => {
      if (isAttachment(part)) return []

      if (part.type === "text") return [document.createTextNode(part.content)]
      const mention = document.createElement("span")
      mentionParts.set(mention, part)
      mention.textContent = part.content
      mention.contentEditable = "false"
      mention.dir = "auto"
      mention.style.unicodeBidi = "isolate"
      mention.dataset.mention =
        part.type === "file" && part.mime === "application/x-directory" ? "reference" : part.type

      if (part.type === "session") mention.title = part.id

      if (part.type === "agent") mention.dataset.name = part.name

      if (part.type === "skill") {
        mention.dataset.id = part.id
        mention.dataset.name = part.name
      }

      if (part.type === "file") {
        mention.dataset.path = part.path

        if (part.mime) mention.dataset.mime = part.mime

        if (part.filename) mention.dataset.filename = part.filename
      }

      return [mention]
    }),
  )

  if (!active) return
  setCursorPosition(editor, getTextLength(editor))
}

export function parseComposerEditor(editor: HTMLDivElement) {
  const builder = createPromptBuilder()

  const mention = (element: HTMLElement) => {
    const content = element.textContent ?? ""
    const original = mentionParts.get(element)

    if (element.dataset.mention === "session") {
      const id = editorSessionID(element)
      if (id) builder.mention({ type: "session", id, content })
      else builder.text(content)
      return
    }

    if (element.dataset.mention === "agent") {
      builder.mention({
        ...(original?.type === "agent" ? original : {}),
        type: "agent",
        name: element.dataset.name ?? content.slice(1),
        content,
      })

      return
    }

    if (element.dataset.mention === "skill") {
      builder.mention({
        ...(original?.type === "skill" ? original : {}),
        type: "skill",
        id: Skill.ID.make(element.dataset.id ?? content.slice(1)),
        name: Skill.Name.make(element.dataset.name ?? content.slice(1)),
        content,
      })

      return
    }

    const file: Omit<ComposerFilePart, "start" | "end"> = {
      ...(original?.type === "file" ? original : {}),
      type: "file",
      path: element.dataset.path ?? content.slice(1),
      content,
    }

    if (element.dataset.mime) file.mime = element.dataset.mime

    if (element.dataset.filename) file.filename = element.dataset.filename
    builder.mention(file)
  }

  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      builder.text(node.textContent ?? "")

      return
    }

    if (!(node instanceof HTMLElement)) return

    if (node.dataset.mention) {
      mention(node)

      return
    }

    if (node.tagName === "BR") {
      builder.text("\n")

      return
    }

    Array.from(node.childNodes).forEach(visit)
  }

  Array.from(editor.childNodes).forEach((node, index, nodes) => {
    visit(node)

    if (node instanceof HTMLElement && ["DIV", "P"].includes(node.tagName) && index < nodes.length - 1)
      builder.text("\n")
  })
  const parts = builder.build()

  if (
    parts.every((part) => part.type === "text") &&
    parts.every((part) => part.content.replace(/[\n\u200B]/g, "") === "")
  ) {
    return [{ type: "text" as const, content: "", start: 0, end: 0 }]
  }

  return parts
}
