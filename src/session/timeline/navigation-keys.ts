type NavigationKey = Pick<
  KeyboardEvent,
  | "key"
  | "code"
  | "keyCode"
  | "defaultPrevented"
  | "isComposing"
  | "altKey"
  | "ctrlKey"
  | "metaKey"
  | "shiftKey"
  | "getModifierState"
>

export function timelineNavigationKey(event: NavigationKey, mac: boolean) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.getModifierState("AltGraph")) return
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!mod || event.shiftKey) return

  const key = event.key.toLowerCase()
  if (!event.altKey) return key === "f" || event.code === "KeyF" ? "find" : undefined
  if (key === "g") return "open"
  if (key === "[") return "previous"
  if (key === "]") return "next"
  if (event.code === "KeyG") return "open"
  if (event.code === "BracketLeft") return "previous"
  if (event.code === "BracketRight") return "next"
}

const otherKeyOwner =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="listbox"], [role="menu"], dialog, [role="dialog"], [role="alertdialog"], [data-floating-overlay]'

export function ownsTimelineNavigation(event: KeyboardEvent, root: HTMLElement, viewport?: HTMLElement) {
  if (!root.contains(root.ownerDocument.activeElement)) return false
  // A portalled menu can bubble through its Solid owner without belonging to this DOM subtree.
  const path = event.composedPath()
  const rootIndex = path.indexOf(root)
  if (rootIndex < 0) return false
  return !path.slice(0, rootIndex).some((item) => {
    if (!(item instanceof Element)) return false
    return item.matches(otherKeyOwner) || (item !== viewport && item.hasAttribute("data-scrollable"))
  })
}
