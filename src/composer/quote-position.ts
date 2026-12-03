export type QuotePosition = { left: number; top: number }

export function quotePosition(
  rect: DOMRectReadOnly,
  viewport: DOMRectReadOnly | undefined,
  width: number,
  height: number,
): QuotePosition | undefined {
  const top = Math.max(4, viewport?.top ?? 0)
  const bottom = Math.min(height, viewport?.bottom ?? height)
  if (rect.bottom <= top || rect.top >= bottom) return
  return {
    left: Math.max(90, Math.min(width - 90, rect.left + rect.width / 2)),
    top: Math.min(bottom - 34, Math.max(top, rect.top - 34)),
  }
}
