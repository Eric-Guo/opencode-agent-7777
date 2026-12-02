import { expect, test } from "bun:test"
import { installDOM } from "@/test/dom"
import { resolveServer } from "./resolver-compact"

test("uses the embedding host's agent and session storage keys", async () => {
  const storageKeys = {
    sessionID: "support.session",
    sessionDirectory: "support.directory",
    promptDraft: "support.draft",
  }
  const dispose = installDOM()
  window.api = {
    awaitInitialization: async () => ({ url: "http://localhost:4096", localAgent: "support", storageKeys }),
  }

  try {
    expect(await resolveServer()).toMatchObject({ localAgent: "support", storageKeys })
  } finally {
    dispose()
  }
})
