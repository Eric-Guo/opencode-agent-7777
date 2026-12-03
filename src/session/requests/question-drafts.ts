import type { Decision } from "@/nexus/chat"

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
type Values = Map<string, string | boolean | number[]>

export function createQuestionDraftCache() {
  const entries = new Map<string, { conversation: string; values: Values }>()
  const key = (conversation: string, decision: Decision) => JSON.stringify([conversation, decision.run, decision.key])

  return {
    open(conversation: string, decision: Decision) {
      const id = key(conversation, decision)
      const values: Values = entries.get(id)?.values ?? new Map()
      return {
        included: (name: string) => values.get("include:" + name) === true,
        restore(control: Control) {
          const saved = values.get(control.name)
          if (control instanceof HTMLSelectElement && Array.isArray(saved)) {
            for (const option of control.options) option.selected = saved.includes(option.index)
          } else if (control instanceof HTMLInputElement && control.type === "checkbox") {
            control.checked = saved === true
          } else if (typeof saved === "string") control.value = saved
        },
        save(control: Control) {
          const value =
            control instanceof HTMLSelectElement
              ? Array.from(control.selectedOptions, (option) => option.index)
              : control instanceof HTMLInputElement && control.type === "checkbox"
                ? control.checked
                : control.value
          values.set(control.name, value)
          entries.delete(id)
          entries.set(id, { conversation, values })
          if (entries.size > 100) entries.delete(entries.keys().next().value!)
        },
        forget: () => entries.delete(id),
      }
    },
    retain(conversation: string, pending: Decision[]) {
      const ids = new Set(pending.map((decision) => key(conversation, decision)))
      for (const [id, entry] of entries) if (entry.conversation === conversation && !ids.has(id)) entries.delete(id)
    },
  }
}

export type QuestionDraft = ReturnType<ReturnType<typeof createQuestionDraftCache>["open"]>
