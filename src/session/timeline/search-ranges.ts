export type TimelineSearchHit = { partID: string; occurrence: number; range: Range }

const messageText = [
  '[data-component="user-message"] [data-slot="user-message-text"]',
  '[data-slot="session-turn-assistant-content"] [data-component="text-part"] > [data-slot="text-part-body"]',
].join(", ")

const excluded = [
  '[hidden], [inert], [aria-hidden="true"], .hidden, .invisible, .sr-only',
  'button:not([data-session-reference]), input, select, textarea, [role="button"], [role="menu"], [role="dialog"], dialog',
  "script, style, template, svg",
  '[data-slot="user-message-quotes"], [data-slot="user-message-menu"], [data-slot="markdown-code-toolbar"]',
  '[data-component="markdown-echarts"]',
].join(", ")

const block =
  /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BR|DD|DETAILS|DIV|DL|DT|FIGCAPTION|FIGURE|FOOTER|H[1-6]|HEADER|HR|LI|MAIN|OL|P|PRE|SECTION|SUMMARY|TABLE|TBODY|TD|TH|THEAD|TR|UL)$/

function excludes(element: Element) {
  if (element.matches(excluded)) return true
  // Diagram renderers retain the source block and use CSS to switch its visibility.
  if (element.tagName === "PRE" && element.isConnected && element.checkVisibility && !element.checkVisibility())
    return true
  const style = (element as HTMLElement).style
  return style?.display === "none" || style?.visibility === "hidden" || style?.contentVisibility === "hidden"
}

function excludedFromRoot(body: Element, root: HTMLElement) {
  for (let element: Element | null = body; element; element = element.parentElement) {
    if (excludes(element)) return true
    if (element === root) break
  }
  return false
}

export function timelineSearchRanges(root: HTMLElement, query: string): TimelineSearchHit[] {
  const literal = query.trim()
  if (!literal) return []

  // Unicode regex folding keeps match offsets in the original UTF-16 DOM text.
  const pattern = new RegExp(literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu")
  const hits: TimelineSearchHit[] = []
  const occurrences = new Map<string, number>()

  for (const body of root.querySelectorAll(messageText)) {
    const partID = body.closest("[data-timeline-part-id]")?.getAttribute("data-timeline-part-id")
    if (!partID || excludedFromRoot(body, root)) continue

    let occurrence = occurrences.get(partID) ?? 0
    let text = ""
    const segments: { node: Text; start: number; end: number }[] = []

    const flush = () => {
      if (!text) return
      let segment = 0
      for (const match of text.matchAll(pattern)) {
        const start = match.index
        const end = start + match[0].length
        while (segments[segment]!.end <= start) segment++
        const first = segments[segment]!
        while (segments[segment]!.end < end) segment++
        const last = segments[segment]!
        const range = root.ownerDocument.createRange()
        range.setStart(first.node, start - first.start)
        range.setEnd(last.node, end - last.start)
        hits.push({ partID, occurrence: occurrence++, range })
      }
      text = ""
      segments.length = 0
    }

    const visit = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = node as Text
        if (value.length === 0) return
        const start = text.length
        text += value.data
        segments.push({ node: value, start, end: text.length })
        return
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return

      const element = node as Element
      if (excludes(element)) return flush()
      const boundary = block.test(element.tagName)
      if (boundary) flush()

      // A closed details element still shows its summary. Prompt folds clip their text with max-height.
      if (element.matches("details:not([open])")) {
        const summary = element.querySelector(":scope > summary")
        if (summary) visit(summary)
      } else {
        for (let child = element.firstChild; child; child = child.nextSibling) visit(child)
      }
      if (boundary) flush()
    }

    for (let child = body.firstChild; child; child = child.nextSibling) visit(child)
    flush()
    occurrences.set(partID, occurrence)
  }

  return hits
}
