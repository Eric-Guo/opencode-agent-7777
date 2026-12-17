import { expect, test } from "bun:test"
import { createSessionContextFormatter } from "./format"

test("context times preserve the instant and ignore missing or invalid dates", () => {
  const format = createSessionContextFormatter("en")
  expect(format.time(0)?.iso).toBe("1970-01-01T00:00:00.000Z")
  for (const value of [undefined, NaN, Infinity, Number.MAX_VALUE]) expect(format.time(value)).toBeUndefined()
  expect(format.number(0)).toBe("0")
  expect(format.number(1234)).toBe("1,234")
  expect(format.number(undefined)).toBe("—")
})
