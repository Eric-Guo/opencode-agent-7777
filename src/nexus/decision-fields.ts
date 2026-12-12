import type { JsonObject } from "@cybros/agent"
import { translateSync } from "../runtime/i18n/language"

export type Field = { name: string; label: string; type: string; required: boolean; options?: string[] }

export class InvalidNumber extends Error {
  constructor(readonly field: Field) {
    super(translateSync("nexus.number", { field: field.label }))
  }
}

export function answerFields(fields: Field[], form: FormData) {
  const answer: JsonObject = {}
  for (const field of fields) {
    if (!field.required && !form.has("include:" + field.name)) continue
    const values = form.getAll("value:" + field.name).map(String)
    const value = values[0] ?? ""
    if (["number", "integer"].includes(field.type)) {
      const n = Number(value)
      if (!value.trim() || !Number.isFinite(n) || (field.type === "integer" && !Number.isSafeInteger(n)))
        throw new InvalidNumber(field)
      answer[field.name] = n
    } else if (field.type === "boolean") answer[field.name] = value === "true"
    else if (field.type === "multichoice") answer[field.name] = values
    else answer[field.name] = value
  }
  return answer
}
