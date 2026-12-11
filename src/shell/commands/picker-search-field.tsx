import { TextInput, type TextInputProps } from "@opencode/ui/text-input"
import { splitProps } from "solid-js"

export function PickerSearchField(
  props: Omit<TextInputProps, "value" | "onClearClick"> & {
    value: string
    onQuery: (value: string) => void
  },
) {
  const [local, field] = splitProps(props, ["value", "onQuery", "onInput", "showClearButton", "ref"])
  let input: HTMLInputElement | undefined

  return (
    <TextInput
      autocomplete="off"
      spellcheck={false}
      {...field}
      ref={(element) => {
        input = element
        if (typeof local.ref === "function") local.ref(element)
      }}
      value={local.value}
      showClearButton={local.showClearButton ?? !!local.value}
      onInput={local.onInput ?? ((event) => local.onQuery(event.currentTarget.value))}
      onClearClick={() => {
        local.onQuery("")
        input?.focus()
      }}
    />
  )
}
