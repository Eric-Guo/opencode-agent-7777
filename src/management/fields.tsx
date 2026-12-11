import { For, Show, createEffect, on, splitProps, type JSX } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import { Field } from "@opencode/ui/field"
import { TextInput, type TextInputProps } from "@opencode/ui/text-input"
import { Textarea } from "@opencode/ui/textarea"
import { Schema } from "effect"
import type { Nexus } from "@opencode/schema/nexus"

type Field = {
  type?: string | string[]
  title?: string
  description?: string
  enum?: Schema.Json[]
  properties?: Record<string, Field>
  additionalProperties?: Field | boolean
  writeOnly?: boolean
  default?: Schema.Json
  [key: string]: unknown
}

export function FieldRow(props: { label: string; children: JSX.Element; description?: string }) {
  return (
    <label class="nexus-field">
      <span>{props.label}</span>
      {props.children}
      <Show when={props.description}>
        <small>{props.description}</small>
      </Show>
    </label>
  )
}

export function TextField(props: TextInputProps & { label: string; description?: string }) {
  const [field, input] = splitProps(props, ["label", "description"])
  return (
    <Field class="nexus-field" invalid={input.invalid}>
      <Field.Label>{field.label}</Field.Label>
      <TextInput {...input} />
      <Show when={field.description}>{(description) => <Field.Suffix>{description()}</Field.Suffix>}</Show>
    </Field>
  )
}

export function JsonInput(props: {
  value: unknown
  label: string
  description?: string
  change(value: Schema.Json): void
  valid?(value: boolean): void
}) {
  const [s, set] = createStore({ text: JSON.stringify(props.value, null, 2), error: "" })
  let input!: HTMLTextAreaElement
  createEffect(
    on(
      () => JSON.stringify(props.value, null, 2),
      (text) => {
        set({ text, error: "" })
        input?.setCustomValidity("")
        props.valid?.(true)
      },
    ),
  )

  return (
    <Field class="nexus-field" invalid={!!s.error}>
      <Field.Label>{props.label}</Field.Label>
      <Textarea
        rows={6}
        value={s.text}
        onInput={(event) => {
          set("text", event.currentTarget.value)
          const value = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json))(s.text)
          set("error", value._tag === "None" ? "Enter valid JSON before saving." : "")

          if (value._tag === "Some") {
            try {
              props.change(value.value)
            } catch (error) {
              set("error", error instanceof Error ? error.message : String(error))
            }
          }

          event.currentTarget.setCustomValidity(s.error)
          props.valid?.(!s.error)
        }}
        ref={input}
        invalid={!!s.error}
      />
      <Show when={props.description}>{(description) => <Field.Suffix>{description()}</Field.Suffix>}</Show>
      <small role="status">{s.error}</small>
    </Field>
  )
}

export function ConfigurationForm(props: {
  schema: Schema.Json
  values: Record<string, Schema.Json>
  busy: boolean
  save(operations: Nexus.FieldOperation[]): Promise<boolean>
  models?: string[]
}) {
  const schema = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(props.schema) as Field
  const [s, set] = createStore({ operations: {} as Record<string, Nexus.FieldOperation>, reset: 1 })

  const change = (path: string[], op: Nexus.FieldOperation) =>
    set(
      "operations",
      reconcile({
        ...Object.fromEntries(
          Object.entries(s.operations).filter(
            ([, previous]) => !path.every((part, index) => previous.path[index] === part),
          ),
        ),
        [JSON.stringify(path)]: op,
      }),
    )

  const field = (definition: Field, path: [string, ...string[]], current: Schema.Json | undefined): JSX.Element => {
    const key = JSON.stringify(path)
    const operation = () => s.operations[key]

    const value = () =>
      operation()?.op === "set" ? (operation() as Extract<Nexus.FieldOperation, { op: "set" }>).value : current

    const update = (value: Schema.Json) => change(path, { op: "set", path, value })
    const type = Array.isArray(definition.type) ? definition.type.find((type) => type !== "null") : definition.type

    if (
      !definition["x-nexus-atomic"] &&
      (definition.properties ||
        (definition.additionalProperties && typeof definition.additionalProperties === "object"))
    ) {
      const [group, setGroup] = createStore({ name: "", added: [] as string[] })

      const members =
        current && typeof current === "object" && !Array.isArray(current) ? (current as Schema.JsonObject) : {}

      const entries = () => [
        ...new Set([...Object.keys(definition.properties ?? {}), ...Object.keys(members), ...group.added]),
      ]

      return (
        <fieldset>
          <legend>{definition.title ?? path.at(-1)}</legend>
          <For each={entries()}>
            {(name) =>
              field(
                definition.properties?.[name] ??
                  (typeof definition.additionalProperties === "object" ? definition.additionalProperties : {}),
                [...path, name],
                members[name],
              )
            }
          </For>
          <Show when={typeof definition.additionalProperties === "object"}>
            <TextField
              label={`New ${path.at(-1)} entry`}
              value={group.name}
              onInput={(event) => setGroup("name", event.currentTarget.value)}
            />
            <Button
              disabled={props.busy || !group.name.trim() || entries().includes(group.name.trim())}
              onClick={() => {
                const name = group.name.trim()
                setGroup({ added: [...group.added, name], name: "" })
                change([...path, name], { op: "set", path: [...path, name], value: {} })
              }}
            >
              Add entry
            </Button>
          </Show>
          <Button disabled={props.busy} onClick={() => change(path, { op: "unset", path })}>
            Restore {definition.title ?? path.at(-1)} default
          </Button>
        </fieldset>
      )
    }

    const label = definition.title ?? path.at(-1)!
    const description = definition.description
    const control = () => {
      if (definition.writeOnly)
        return (
          <TextField
            label={label}
            description={description}
            type="password"
            autocomplete="new-password"
            placeholder="Keep saved secret"
            onInput={(event) => update(event.currentTarget.value)}
          />
        )
      if (definition.enum)
        return (
          <FieldRow label={label} description={description}>
            <select
              value={JSON.stringify(value())}
              onChange={(event) =>
                update(Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(event.currentTarget.value))
              }
            >
              <For each={definition.enum}>
                {(choice) => <option value={JSON.stringify(choice)}>{String(choice ?? "Not set")}</option>}
              </For>
            </select>
          </FieldRow>
        )
      if (type === "boolean")
        return (
          <FieldRow label={label} description={description}>
            <input
              type="checkbox"
              checked={value() === true}
              onChange={(event) => update(event.currentTarget.checked)}
            />
          </FieldRow>
        )
      if (type === "string")
        return (
          <TextField
            label={label}
            description={description}
            value={typeof value() === "string" ? String(value()) : ""}
            list={definition["x-nexus-choices"] ? "nexus-model-choices" : undefined}
            onInput={(e) => {
              if (!e.currentTarget.value && Array.isArray(definition.type) && definition.type.includes("null")) {
                change(path, { op: "unset", path })
                return
              }
              update(e.currentTarget.value)
            }}
          />
        )
      if (type === "number" || type === "integer")
        return (
          <TextField
            label={label}
            description={description}
            type="number"
            step={type === "integer" ? 1 : "any"}
            value={Number(value() ?? 0)}
            onInput={(e) => update(e.currentTarget.valueAsNumber)}
          />
        )
      return <JsonInput label={label} description={description} value={value() ?? {}} change={update} />
    }

    return (
      <div class="nexus-field-group">
        {control()}
        <div class="nexus-actions">
          <Button size="small" onClick={() => change(path, { op: "unset", path })}>
            Restore default
          </Button>
          <Show when={definition.writeOnly}>
            <Button size="small" onClick={() => update("")}>
              Clear secret
            </Button>
          </Show>
          <Show when={operation()}>
            <small>{operation()?.op === "unset" ? "Default on save" : "Changed"}</small>
          </Show>
        </div>
      </div>
    )
  }

  const discard = () => {
    set("operations", reconcile({}))
    set("reset", (n) => n + 1)
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void props.save(Object.values(s.operations)).then((saved) => {
          if (saved) discard()
        })
      }}
    >
      <datalist id="nexus-model-choices">
        <For each={props.models}>{(model) => <option value={model} />}</For>
      </datalist>
      <Show when={s.reset} keyed>
        {(_generation) => (
          <For each={Object.entries(schema.properties ?? {})}>
            {([name, definition]) => field(definition, [name], props.values[name])}
          </For>
        )}
      </Show>
      <div class="nexus-actions">
        <Button type="submit" disabled={props.busy || !Object.keys(s.operations).length}>
          Save
        </Button>
        <Button disabled={props.busy} onClick={discard}>
          Discard
        </Button>
      </div>
    </form>
  )
}
