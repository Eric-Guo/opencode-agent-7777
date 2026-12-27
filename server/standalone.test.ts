import { expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createDesktopBridge } from "./desktop"
import { isDesktopConfig, standaloneConfig } from "./standalone"

test("standalone setup distinguishes a missing Nexus origin from a missing service registration", async () => {
  const file = join(tmpdir(), randomUUID(), "service.json")
  const env = { OPENCODE_SERVICE_FILE: file, NEXUS_URL: "", NEXUS_MEMBER_TOKEN: "" }
  const bridge = await createDesktopBridge(() => standaloneConfig(env))
  try {
    const check = async (path: string, expected: string) => {
      const response = await bridge(new Request("http://renderer.invalid/api/7777/" + path))
      expect(response.status).toBe(503)
      const body = await response.text()
      expect(body).toContain(expected)
      expect(body).not.toContain(file)
    }
    await check("setup", "NEXUS_URL")
    env.NEXUS_URL = "http://localhost:3000/"
    expect(standaloneConfig(env).token).toBeUndefined()
    expect(standaloneConfig(env).native?.origin).toBe("http://localhost:3000")
    await check("setup", "OPENCODE_SERVICE_FILE")
    await check("connection", "OPENCODE_SERVICE_FILE")
  } finally {
    await bridge.dispose()
  }
})

test("only the installed Desktop config selects the Desktop API", () => {
  const root = join(tmpdir(), randomUUID())
  const account = join(root, "ai.opencode.desktop")
  const file = join(account, "managed/config/opencode/service-eric_dev.json")
  expect(isDesktopConfig(file, root)).toBe(true)
  expect(isDesktopConfig(undefined, root)).toBe(false)
  expect(isDesktopConfig(join(account, "managed/state/opencode/service-eric_dev.json"), root)).toBe(false)
  expect(isDesktopConfig(file, join(root, "other"))).toBe(false)
})

test("Desktop with multiple accounts accepts only the active profile", () => {
  const root = mkdtempSync(join(tmpdir(), "nexus-desktop-"))
  try {
    const base = join(root, "ai.opencode.desktop")
    const config = "managed/config/opencode/service-eric_dev.json"
    mkdirSync(join(base, "accounts", "active"), { recursive: true })
    expect(isDesktopConfig(join(base, "accounts", "active", config), root)).toBe(true)
    expect(isDesktopConfig(join(base, "accounts", "other", config), root)).toBe(false)
    expect(isDesktopConfig(join(base, config), root)).toBe(false)
  } finally {
    rmSync(root, { recursive: true })
  }
})
