import { expect, test } from "bun:test"
import type { Nexus } from "@opencode/schema/nexus"
import type { ManagementClient } from "./client"
import { createModuleHost, type UIHandle } from "./modules"

const inventory = [
  { id: "ready", active: true, webui: { version: "v1", entry: "index.js" } },
  { id: "loading", active: true, webui: { version: "v1", entry: "index.js" } },
] as Nexus.Extension[]

test("a refresh during registration can finish while unrelated refreshes wait for the catalog", async () => {
  const loadingStarted = Promise.withResolvers<void>()
  const startNested = Promise.withResolvers<void>()
  const nestedDone = Promise.withResolvers<void>()
  const finishRegistration = Promise.withResolvers<void>()
  const normalRefreshStarted = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<UIHandle>()
  let reads = 0
  let loadSecond = false

  const client = {
    scope: () => "workspace",
    command: async () => {
      if (++reads === 3) normalRefreshStarted.resolve()
      return loadSecond ? inventory : inventory.slice(0, 1)
    },
  } as unknown as ManagementClient
  const host = createModuleHost(
    client,
    () => {},
    async (url) => ({
      async register(ui) {
        if (url.includes("/ready/")) {
          ready.resolve(ui)
          return
        }
        loadingStarted.resolve()
        await startNested.promise
        await ui.refresh()
        nestedDone.resolve()
        await finishRegistration.promise
      },
    }),
  )

  await host.refresh()
  loadSecond = true
  const initial = host.refresh()
  await loadingStarted.promise
  const readyModule = await ready.promise
  let normalRefreshFinished = false
  const normal = readyModule.refresh().then(() => {
    normalRefreshFinished = true
  })
  await normalRefreshStarted.promise
  startNested.resolve()

  try {
    await nestedDone.promise
    expect(normalRefreshFinished).toBe(false)
    expect(host.catalogScope()).toBeUndefined()
  } finally {
    finishRegistration.resolve()
  }

  await Promise.all([initial, normal])
  expect(normalRefreshFinished).toBe(true)
  expect(host.catalogScope()).toBe("workspace")
  expect(reads).toBe(4)
}, 1000)
