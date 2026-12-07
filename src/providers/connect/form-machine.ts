import type { FormAnswer, FormField, FormValue } from "@opencode/client/promise"
import type { FieldIssue } from "./types"

export type ConnectionForm = {
  fields: FormField[]
  answers: FormAnswer
  fieldErrors: Record<string, FieldIssue>
  active: FormField[]
}

function active(field: FormField, answer: FormAnswer) {
  if (field.type === "external") return true
  return (field.when ?? []).every((condition) => {
    const value = answer[condition.key]
    if (value === undefined) return false
    const match = Array.isArray(value) ? value.some((item) => item === condition.value) : value === condition.value
    return condition.op === "eq" ? match : !match
  })
}

function normalized(field: FormField, value: FormValue | undefined) {
  if (field.type === "number" || field.type === "integer") {
    return typeof value === "string" ? (value.trim() ? Number(value) : undefined) : value
  }
  if (Array.isArray(value)) return value.length ? [...new Set(value)] : undefined
  return value === "" ? undefined : value
}

function rebuild(fields: FormField[], previous: FormAnswer, edit?: { key: string; value: FormValue | undefined }) {
  const answers: FormAnswer = Object.create(null)
  const typed: FormAnswer = Object.create(null)
  const visible: FormField[] = []
  const applicable: FormField[] = []
  for (const field of fields) {
    if (!active(field, typed)) continue
    applicable.push(field)
    const hidden = field.type !== "external" && field.hidden
    if (!hidden) visible.push(field)
    const value =
      !hidden && edit?.key === field.key
        ? edit.value
        : Object.hasOwn(previous, field.key)
          ? previous[field.key]
          : field.type === "external"
            ? undefined
            : field.default
    const parsed = normalized(field, value)
    if (parsed !== undefined && !invalid(field, parsed)) typed[field.key] = parsed
    // Store explicitly skipped values in the editor so unrelated changes do not reinstate defaults.
    if (value !== undefined && (field.type !== "external" || value === true))
      answers[field.key] = Array.isArray(value) ? [...value] : value
    else if (edit?.key === field.key || Object.hasOwn(previous, field.key))
      Object.defineProperty(answers, field.key, { value: undefined, enumerable: true })
  }
  return { fields: visible, answers, fieldErrors: {}, active: applicable } satisfies ConnectionForm
}

export function createConnectionForm(fields: FormField[]) {
  return rebuild(fields, Object.create(null))
}

export function editConnectionForm(
  fields: FormField[],
  form: ConnectionForm,
  key: string,
  value: FormValue | undefined,
) {
  if (!form.fields.some((field) => field.key === key)) return form
  return rebuild(fields, form.answers, { key, value })
}

function invalid(field: FormField, value: FormValue | undefined): FieldIssue | undefined {
  if (field.type === "external") return value === true ? undefined : "required"
  if (value === undefined) return field.required ? "required" : undefined
  switch (field.type) {
    case "string": {
      if (typeof value !== "string") return "invalid"
      if (field.minLength !== undefined && value.length < field.minLength) return "min-length"
      if (field.maxLength !== undefined && value.length > field.maxLength) return "max-length"
      if (field.pattern !== undefined) {
        try {
          if (!new RegExp(field.pattern).test(value)) return "pattern"
        } catch {
          return "pattern"
        }
      }
      if (field.format && !matchesFormat(field.format, value)) return "format"
      if (field.options && !field.custom && !field.options.some((option) => option.value === value)) return "option"
      return
    }
    case "integer":
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) return "number"
      if (field.type === "integer" && !Number.isInteger(value)) return "integer"
      if (field.minimum !== undefined && value < Number(field.minimum)) return "minimum"
      if (field.maximum !== undefined && value > Number(field.maximum)) return "maximum"
      return
    case "boolean":
      return typeof value === "boolean" ? undefined : "invalid"
    case "multiselect":
      if (!Array.isArray(value)) return "invalid"
      if (field.minItems !== undefined && value.length < field.minItems) return "min-items"
      if (field.maxItems !== undefined && value.length > field.maxItems) return "max-items"
      if (!field.custom && value.some((item) => !field.options.some((option) => option.value === item))) return "option"
  }
}

function matchesFormat(format: NonNullable<Extract<FormField, { type: "string" }>["format"]>, value: string) {
  switch (format) {
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    case "uri":
      return URL.canParse(value)
    case "date-time":
      return Number.isFinite(Date.parse(value))
    case "date": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
      const date = new Date(`${value}T00:00:00.000Z`)
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    }
  }
}

export function validateConnectionForm(form: ConnectionForm) {
  const answer: FormAnswer = Object.create(null)
  const errors: Record<string, FieldIssue> = Object.create(null)
  for (const field of form.active) {
    if (!active(field, answer)) continue
    const value = normalized(field, form.answers[field.key])
    const issue = invalid(field, value)
    if (issue) errors[field.key] = issue
    else if (value !== undefined) answer[field.key] = value
  }
  return { form: { ...form, fieldErrors: errors }, answer: Object.keys(errors).length ? undefined : answer }
}
