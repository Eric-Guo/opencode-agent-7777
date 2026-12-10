import { expect, test } from "bun:test"
import { beginQueueGesture, dropQueueGesture, moveQueueKeyboard } from "./queue-panel-machine"

const before = Object.freeze(["input-a", "input-b", "input-c"])

test("pointer drops use the picked-up Nexus input order", () => {
  const gesture = beginQueueGesture(before, "input-b", false)!
  expect(dropQueueGesture(gesture, "input-a", false)).toEqual(["input-b", "input-a", "input-c"])
  expect(dropQueueGesture(gesture, "input-c", false)).toEqual(["input-a", "input-c", "input-b"])
  expect(dropQueueGesture(gesture, "input-c", true)).toBeUndefined()
  expect(dropQueueGesture(gesture, "input-b", false)).toBeUndefined()
  expect(beginQueueGesture(before, "missing", false)).toBeUndefined()
  expect(before).toEqual(["input-a", "input-b", "input-c"])
})

test("a keyboard destination is used only after it is accepted", () => {
  const gesture = beginQueueGesture(before, "input-b", true)!
  const move = moveQueueKeyboard(gesture, 40)!
  expect(move.key).toBe("input-c")
  expect(moveQueueKeyboard(move.gesture, 1)).toBeUndefined()
  expect(dropQueueGesture(gesture, "input-a", false)).toBeUndefined()
  expect(dropQueueGesture(move.gesture, undefined, false)).toEqual(["input-a", "input-c", "input-b"])
})
