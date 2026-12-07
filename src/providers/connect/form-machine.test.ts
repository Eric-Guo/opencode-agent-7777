import { expect, test } from "bun:test"
import type { FormField } from "@opencode/client/promise"
import type { FieldIssue } from "./types"
import { createConnectionForm, editConnectionForm, validateConnectionForm } from "./form-machine"

test("normalizes typed answers in order and drops inactive branches and skipped optionals", () => {
  const fields: FormField[] = [
    { key: "count", type: "number" },
    { key: "hidden", type: "boolean", hidden: true, default: false, when: [{ key: "count", op: "eq", value: 0 }] },
    { key: "region", type: "string", when: [{ key: "hidden", op: "eq", value: false }] },
    { key: "other", type: "string", when: [{ key: "hidden", op: "neq", value: false }] },
    { key: "list", type: "multiselect", options: [{ value: "team", label: "Team" }], default: ["team"], minItems: 1 },
    { key: "scope", type: "string", when: [{ key: "list", op: "eq", value: "team" }] },
    { key: "link", type: "external", url: "https://example.test" },
  ]
  let form = createConnectionForm(fields)
  expect(form.fields.map(({ key }) => key)).toEqual(["count", "list", "scope", "link"])
  form = editConnectionForm(fields, form, "count", "0")
  expect(form.fields.map(({ key }) => key)).toEqual(["count", "region", "list", "scope", "link"])
  form = editConnectionForm(fields, form, "region", "west")
  form = editConnectionForm(fields, form, "list", ["team", "team"])
  form = editConnectionForm(fields, form, "scope", "org")
  expect(validateConnectionForm(form).form.fieldErrors).toEqual({ link: "required" })
  form = editConnectionForm(fields, form, "link", true)
  expect(validateConnectionForm(form).answer).toEqual({
    count: 0,
    hidden: false,
    region: "west",
    list: ["team"],
    scope: "org",
    link: true,
  })
  form = editConnectionForm(fields, form, "count", undefined)
  form = editConnectionForm(fields, form, "list", [])
  expect(validateConnectionForm(form).answer).toEqual({ link: true })
  expect(createConnectionForm(fields).answers.list).toEqual(["team"])
  expect(validateConnectionForm(createConnectionForm(fields)).form.fieldErrors).toEqual({ link: "required" })
})

test("validates advertised type, choice, text and numeric constraints", () => {
  const cases: Array<[FormField, string | string[] | boolean, FieldIssue]> = [
    [{ type: "integer", key: "value" }, "1.5", "integer"],
    [{ type: "number", key: "value" }, "Infinity", "number"],
    [{ type: "number", key: "value", minimum: 2 }, "1", "minimum"],
    [{ type: "number", key: "value", maximum: 2 }, "3", "maximum"],
    [{ type: "string", key: "value", minLength: 2 }, "x", "min-length"],
    [{ type: "string", key: "value", maxLength: 2 }, "xxx", "max-length"],
    [{ type: "string", key: "value", pattern: "^x$" }, "y", "pattern"],
    [{ type: "string", key: "value", pattern: "[" }, "y", "pattern"],
    [{ type: "string", key: "value", format: "date" }, "2026-02-31", "format"],
    [{ type: "string", key: "value", format: "date-time" }, "not a date", "format"],
    [{ type: "string", key: "value", format: "email" }, "example.test", "format"],
    [{ type: "string", key: "value", format: "uri" }, "example.test", "format"],
    [{ type: "string", key: "value", options: [{ label: "Known", value: "known" }] }, "unknown", "option"],
    [{ type: "multiselect", key: "value", custom: true, options: [], minItems: 2 }, ["a", "a"], "min-items"],
    [{ type: "multiselect", key: "value", custom: true, options: [], maxItems: 1 }, ["a", "b"], "max-items"],
    [{ type: "multiselect", key: "value", options: [] }, ["a"], "option"],
    [{ type: "boolean", key: "value" }, "false", "invalid"],
  ]
  for (const [field, value, expected] of cases) {
    const form = editConnectionForm([field], createConnectionForm([field]), field.key, value)
    expect(validateConnectionForm(form).form.fieldErrors).toEqual({ value: expected })
  }

  const fields: FormField[] = [
    { key: "choice", type: "string", options: [], custom: true },
    { key: "list", type: "multiselect", options: [], custom: true, default: ["own"] },
    { key: "yes", type: "boolean", required: true, default: false },
  ]
  const form = editConnectionForm(fields, createConnectionForm(fields), "choice", "also own")
  expect(validateConnectionForm(form).answer).toEqual({ choice: "also own", list: ["own"], yes: false })
  expect(form.answers.list).not.toBe(fields[1].type === "multiselect" && fields[1].default)
})
