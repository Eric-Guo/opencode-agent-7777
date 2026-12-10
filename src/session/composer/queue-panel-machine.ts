export type QueueGesture = {
  readonly before: readonly string[]
  readonly source: string
  readonly keyboardIndex?: number
}

export function beginQueueGesture(
  before: readonly string[],
  source: unknown,
  keyboard: boolean,
): QueueGesture | undefined {
  const index = before.findIndex((id) => id === source)
  if (index < 0) return
  return { before, source: before[index], keyboardIndex: keyboard ? index : undefined }
}

export function moveQueueKeyboard(gesture: QueueGesture, delta: number) {
  if (gesture.keyboardIndex === undefined || !delta) return
  const keyboardIndex = gesture.keyboardIndex + Math.sign(delta)
  const key = gesture.before[keyboardIndex]
  if (key !== undefined) return { key, gesture: { ...gesture, keyboardIndex } }
}

export function dropQueueGesture(gesture: QueueGesture, target: unknown, canceled: boolean) {
  if (canceled) return
  const from = gesture.before.indexOf(gesture.source)
  const to = gesture.keyboardIndex ?? gesture.before.findIndex((id) => id === target)
  if (to < 0 || from === to) return
  const after = [...gesture.before]
  after.splice(to, 0, ...after.splice(from, 1))
  return after
}
