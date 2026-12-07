import type { IntegrationAttempt, IntegrationAttemptStatus, IntegrationCommandAttempt } from "@opencode/client/promise"

export type ServerAttempt =
  | { kind: "oauth"; authorization: IntegrationAttempt }
  | { kind: "command"; command: IntegrationCommandAttempt }

export function attemptID(attempt: ServerAttempt) {
  return attempt.kind === "oauth" ? attempt.authorization.attemptID : attempt.command.attemptID
}

export function attemptDeadline(attempt: ServerAttempt, now: number, maxWaitMs: number) {
  const expires = attempt.kind === "oauth" ? attempt.authorization.time.expires : attempt.command.time.expires
  return Number.isFinite(expires) ? Math.min(now + maxWaitMs, expires) : now + maxWaitMs
}

export type AttemptPhase = "awaiting-code" | "polling" | "check-failed" | "complete" | "failed" | "expired"

export function initialAttemptPhase(attempt: ServerAttempt): AttemptPhase {
  return attempt.kind === "oauth" && attempt.authorization.mode === "code" ? "awaiting-code" : "polling"
}

export function transitionAttempt(
  phase: AttemptPhase,
  status: IntegrationAttemptStatus["status"] | "unreachable" | "resume",
): AttemptPhase {
  if (phase === "complete" || phase === "failed" || phase === "expired") return phase
  if (status === "unreachable") return "check-failed"
  if (status === "resume") return "polling"
  if (status === "pending") return phase === "awaiting-code" ? phase : "polling"
  return status
}
