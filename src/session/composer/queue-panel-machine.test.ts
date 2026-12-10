import { describe, expect, test } from "bun:test"
import { beginQueueGesture, dropQueueGesture, moveQueueKeyboard } from "./queue-panel-machine"

const ids = Object.freeze(["inbox-4", "inbox-5", "inbox-6"])
const keys = Object.freeze(["first", "second", "third"])

describe("queue panel gestures", () => {
  test("pointer drops apply display positions to the original inbox IDs", () => {
    const gesture = beginQueueGesture(ids, keys, "second", false)!
    expect(dropQueueGesture(gesture, "second", "first", false)).toEqual(["inbox-5", "inbox-4", "inbox-6"])
    expect(dropQueueGesture(gesture, "second", "third", false)).toEqual(["inbox-4", "inbox-6", "inbox-5"])
    expect(moveQueueKeyboard(gesture, 1)).toBeUndefined()
  })

  test("keyboard moves propose one row and only accepted moves affect the drop", () => {
    const start = beginQueueGesture(ids, keys, "second", true)!
    const up = moveQueueKeyboard(start, -40)!
    const down = moveQueueKeyboard(start, 40)!
    expect([up.key, down.key]).toEqual(["first", "third"])
    expect(moveQueueKeyboard(up.gesture, -1)).toBeUndefined()
    expect(moveQueueKeyboard(down.gesture, 1)).toBeUndefined()
    expect(moveQueueKeyboard(start, 0)).toBeUndefined()
    expect(dropQueueGesture(start, "second", "third", false)).toBeUndefined()
    expect(dropQueueGesture(up.gesture, "second", undefined, false)).toEqual(["inbox-5", "inbox-4", "inbox-6"])
    expect(dropQueueGesture(down.gesture, "second", "first", false)).toEqual(["inbox-4", "inbox-6", "inbox-5"])
  })

  test("unavailable rows, cancellation and same-position drops produce no order", () => {
    expect(beginQueueGesture(ids, keys, undefined, false)).toBeUndefined()
    expect(beginQueueGesture(ids, ["first"], "first", false)).toBeUndefined()
    const gesture = beginQueueGesture(ids, keys, "first", false)!
    expect(dropQueueGesture(gesture, "first", "third", true)).toBeUndefined()
    expect(dropQueueGesture(gesture, "first", "first", false)).toBeUndefined()
    expect(dropQueueGesture(gesture, "first", undefined, false)).toBeUndefined()
    expect(dropQueueGesture(gesture, undefined, "third", false)).toBeUndefined()
  })
})
