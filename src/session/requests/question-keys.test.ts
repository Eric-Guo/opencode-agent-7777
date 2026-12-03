import { expect, test } from "bun:test"
import { isQuestionBackKey, questionKey } from "./question-keys"

const options = { zone: "options", editing: false, choiceCount: 12 } as const
function key(value: string, overrides: Partial<Parameters<typeof questionKey>[0]> = {}) {
  return {
    key: value,
    keyCode: 0,
    isComposing: false,
    repeat: false,
    defaultPrevented: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...overrides,
  }
}

test("number shortcuts address only existing choices numbered one through nine", () => {
  expect(questionKey(key("9"), options)).toEqual({ type: "pick", index: 8 })
  for (const value of ["0", "10", "٢"]) expect(questionKey(key(value), options)).toBeUndefined()
  expect(questionKey(key("9"), { ...options, choiceCount: 8 })).toBeUndefined()
  for (const modifiers of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }])
    expect(questionKey(key("1", modifiers), options)).toBeUndefined()
})

test("the question yields to an IME or a control that has handled the key", () => {
  for (const value of ["1", "Enter", "Escape", "ArrowDown"]) {
    expect(questionKey(key(value, { isComposing: true }), options)).toBeUndefined()
    expect(questionKey(key(value, { keyCode: 229 }), options)).toBeUndefined()
  }
  expect(isQuestionBackKey(key("ArrowLeft", { altKey: true, defaultPrevented: true }), false)).toBe(false)
  expect(questionKey(key("Escape", { defaultPrevented: true }), options)).toBeUndefined()
})
