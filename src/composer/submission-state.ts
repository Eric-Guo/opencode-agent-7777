import type { PromptState } from "./state"
import type { ComposerPrompt } from "./types"

// One draft target in 7777; session promotion and queue retargeting are not needed.
export function createComposerSubmission(input: { target: PromptState }) {
  const prompt = input.target.capture()
  let keptCards = false
  let cleared: ComposerPrompt | undefined

  return {
    prompt,
    clear(keepCards = false) {
      keptCards = keepCards
      if (keepCards && prompt.cards?.length) input.target.restore({ prompt: "", attachments: [], cards: prompt.cards })
      else input.target.reset()
      cleared = input.target.store[0].prompt
    },
    restore() {
      if (!cleared || input.target.store[0].prompt !== cleared) return
      // Nested Solid store edits can retain the array identity captured at clear().
      if (input.target.current() !== "" || input.target.attachments().length > 0) return
      const cards = input.target.capture().cards
      if (!keptCards && cards?.length) return
      return { target: input.target, prompt: keptCards ? { ...prompt, cards } : prompt }
    },
  }
}
