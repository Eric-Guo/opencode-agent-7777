import { NexusPreset } from "@opencode/schema/nexus-preset"
import { Schema } from "effect"
import type { Approval, ModeValues } from "../src/nexus/chat"
import { BridgeError, type Backend } from "./nexus"

export async function defaultInputPolicy(b: Backend) {
  return Schema.decodeUnknownSync(
    Schema.Struct({
      code_mode: Schema.Boolean,
      subagent: Schema.Boolean,
      available: Schema.Boolean,
      code_mode_available: Schema.Boolean,
      approval_mode: Schema.optional(Schema.Literals(["ask", "rules", "bypass"])),
    }),
  )(await b.native.manage({ payload: { action: "application.defaults" } }))
}

export async function approvalChoices(
  b: Backend,
  savedMode: Approval | undefined,
  allowBypass: boolean,
): Promise<Approval[]> {
  const mode = savedMode ?? (await legacyPresetApproval(b))
  if (mode === "rules") return ["rules"]
  if (mode === "bypass" && allowBypass) return ["ask", "rules", "bypass"]
  return ["ask", "rules"]
}

// Older managed services still use their Main Agent preset for submission.
async function legacyPresetApproval(b: Backend) {
  const catalog = Schema.decodeUnknownSync(NexusPreset.Catalog)(
    await b.native.manage({ payload: { action: "preset.list" } }),
  )
  const preset = catalog.presets.find((entry) => entry.public_id === catalog.main_preset_public_id)
  return preset?.configuration.approval_mode
}

export async function readModes(b: Backend, id: string) {
  return {
    ...(await b.native.modes({ workspace: b.workspaceID, conversation: id })),
    available: true,
  }
}
export async function updateModes(b: Backend, id: string, patch: Partial<ModeValues>) {
  const keys = Object.keys(patch)
  if (
    !keys.length ||
    keys.some((k) => !["code_mode", "subagent"].includes(k) || typeof patch[k as keyof ModeValues] !== "boolean")
  )
    throw new BridgeError(400, "Expected a boolean Code mode or Subagent choice.")
  return {
    ...(await b.native.modes({ workspace: b.workspaceID, conversation: id, patch })),
    available: true,
  }
}
