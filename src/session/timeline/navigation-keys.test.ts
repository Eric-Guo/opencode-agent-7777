import { expect, test } from "bun:test"
import { timelineNavigationKey } from "./navigation-keys"

const key = (overrides: Partial<Parameters<typeof timelineNavigationKey>[0]> = {}) => ({
  key: "g",
  code: "KeyG",
  keyCode: 0,
  defaultPrevented: false,
  isComposing: false,
  altKey: true,
  ctrlKey: true,
  metaKey: false,
  shiftKey: false,
  getModifierState: () => false,
  ...overrides,
})

test("matches platform modifiers and the physical key when Option changes the character", () => {
  expect(timelineNavigationKey(key(), false)).toBe("open")
  expect(timelineNavigationKey(key({ key: "]", code: "BracketRight" }), false)).toBe("next")
  expect(timelineNavigationKey(key({ key: "©", ctrlKey: false, metaKey: true }), true)).toBe("open")
  expect(timelineNavigationKey(key({ key: "“", code: "BracketLeft", ctrlKey: false, metaKey: true }), true)).toBe(
    "previous",
  )
  expect(timelineNavigationKey(key(), true)).toBeUndefined()
  expect(timelineNavigationKey(key({ ctrlKey: false, metaKey: true }), false)).toBeUndefined()
})

test.each([
  { defaultPrevented: true },
  { isComposing: true },
  { keyCode: 229 },
  { altKey: false },
  { shiftKey: true },
  { metaKey: true },
  { getModifierState: (modifier: string) => modifier === "AltGraph" },
])("leaves a consumed, composing or differently modified key alone (%j)", (overrides) => {
  expect(timelineNavigationKey(key(overrides), false)).toBeUndefined()
})

test("Find uses the platform shortcut and leaves modified, composing and consumed keys alone", () => {
  const find = key({ key: "f", code: "KeyF", altKey: false })
  expect(timelineNavigationKey(find, false)).toBe("find")
  expect(timelineNavigationKey(find, true)).toBeUndefined()
  expect(timelineNavigationKey({ ...find, metaKey: true, ctrlKey: false }, true)).toBe("find")
  for (const override of [
    { defaultPrevented: true },
    { isComposing: true },
    { keyCode: 229 },
    { altKey: true },
    { shiftKey: true },
  ]) {
    expect(timelineNavigationKey({ ...find, ...override }, false)).toBeUndefined()
  }
})
