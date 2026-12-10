// Display keys survive a queue rewrite. Drop positions apply to the inbox IDs captured at pickup.
export type QueueGesture = {
  readonly keys: readonly string[]
  readonly before: readonly string[]
  readonly keyboardIndex?: number
}

export function beginQueueGesture(
  before: readonly string[],
  keys: readonly string[],
  source: unknown,
  keyboard: boolean,
) {
  const index = keys.findIndex((key) => key === source)
  if (index < 0 || before.length !== keys.length) return
  return { before, keys, keyboardIndex: keyboard ? index : undefined }
}

export function moveQueueKeyboard(gesture: QueueGesture, delta: number) {
  if (gesture.keyboardIndex === undefined || !delta) return
  const keyboardIndex = gesture.keyboardIndex + Math.sign(delta)
  const key = gesture.keys[keyboardIndex]
  if (key !== undefined) return { key, gesture: { ...gesture, keyboardIndex } }
}

export function dropQueueGesture(gesture: QueueGesture, source: unknown, target: unknown, canceled: boolean) {
  if (canceled) return
  const from = gesture.keys.findIndex((key) => key === source)
  const to = gesture.keyboardIndex ?? gesture.keys.findIndex((key) => key === target)
  if (from < 0 || to < 0 || from === to) return
  const after = [...gesture.before]
  after.splice(to, 0, ...after.splice(from, 1))
  return after
}
