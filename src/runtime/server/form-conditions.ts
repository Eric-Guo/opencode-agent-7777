import type { FormValue, FormWhen } from "@opencode/client/promise"

// Conditions only see answers supplied by the caller's preceding fields.
export function formConditionsMatch(
  conditions: readonly FormWhen[] | undefined,
  answer: (key: string) => FormValue | undefined,
) {
  return (
    conditions?.every((condition) => {
      const value = answer(condition.key)
      if (value === undefined) return false
      const equal = Array.isArray(value) ? value.some((item) => item === condition.value) : value === condition.value
      return condition.op === "eq" ? equal : !equal
    }) ?? true
  )
}
