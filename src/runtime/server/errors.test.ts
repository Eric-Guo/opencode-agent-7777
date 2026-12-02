import { describe, expect, test } from "bun:test"
import type { SessionNotFoundError } from "@opencode/client/promise"
import type { ConfigInvalidError, ProviderModelNotFoundError } from "./errors"
import { formatServerError, isSessionNotFoundError, parseReadableConfigInvalidError } from "./errors"

function fill(text: string, vars?: Record<string, string | number>) {
  if (!vars) return text
  return text.replace(/{{\s*(\w+)\s*}}/g, (_, key: string) => {
    const value = vars[key]
    if (value === undefined) return ""
    return String(value)
  })
}

function useLanguageMock() {
  const dict: Record<string, string> = {
    "error.chain.unknown": "Erro desconhecido",
    "error.chain.configInvalid": "Arquivo de config em {{path}} invalido",
    "error.chain.configInvalidWithMessage": "Arquivo de config em {{path}} invalido: {{message}}",
    "error.chain.modelNotFound": "Modelo nao encontrado: {{provider}}/{{model}}",
    "error.chain.didYouMean": "Voce quis dizer: {{suggestions}}",
    "error.chain.checkConfig": "Revise provider/model no config",
  }
  return {
    t(key: string, vars?: Record<string, string | number>) {
      const text = dict[key]
      if (!text) return key
      return fill(text, vars)
    },
  }
}

const language = useLanguageMock()

describe("parseReadableConfigInvalidError", () => {
  test("formats issues with file path", () => {
    const error = {
      name: "ConfigInvalidError",
      data: {
        path: "opencode.config.ts",
        issues: [
          { path: ["settings", "host"], message: "Required" },
          { path: ["mode"], message: "Invalid" },
        ],
      },
    } satisfies ConfigInvalidError

    const result = parseReadableConfigInvalidError(error, language.t)

    expect(result).toBe(
      ["Arquivo de config em opencode.config.ts invalido: settings.host: Required", "mode: Invalid"].join("\n"),
    )
  })

  test("uses trimmed message when issues are missing", () => {
    const error = {
      name: "ConfigInvalidError",
      data: {
        path: "config",
        message: "  Bad value  ",
      },
    } satisfies ConfigInvalidError

    const result = parseReadableConfigInvalidError(error, language.t)

    expect(result).toBe("Arquivo de config em config invalido: Bad value")
  })
})

describe("formatServerError", () => {
  test.each([
    { type: "quota_exceeded", message: "All configured Kimi accounts are cooling down.", status: 429 },
    { _tag: "SessionBusyError", message: "Session is running" },
    { name: "UnknownError", data: { message: "Server failed" } },
  ])("preserves structured and legacy messages, including SDK causes", (body) => {
    const message = body.message ?? body.data?.message ?? ""
    expect(formatServerError(body)).toBe(message)
    expect(formatServerError(new Error("Unknown error", { cause: body }))).toBe(message)
    expect(formatServerError(new Error("Request failed", { cause: { body, status: 429 } }))).toBe(message)
  })

  test("uses the fallback for empty or malformed message payloads", () => {
    for (const error of [{ message: "" }, { message: 1 }, { data: { message: null } }]) {
      expect(formatServerError(error, undefined, "Request failed")).toBe("Request failed")
    }
  })

  test.each([
    {
      name: "ConfigInvalidError",
      data: { issues: [{ path: ["model"], message: 42 }], message: "Invalid configuration" },
      expected: "Invalid configuration",
    },
    {
      name: "ProviderModelNotFoundError",
      message: "Model unavailable",
      data: { providerID: "fixture", message: "Nested detail" },
      expected: "Model unavailable",
    },
  ])("keeps the server message when $name details are malformed", ({ expected, ...body }) => {
    expect(formatServerError(body, language.t)).toBe(expected)
    expect(formatServerError(new Error("Request failed", { cause: { body } }), language.t)).toBe(expected)
  })

  test("uses the outer error or supplied fallback when malformed details have no message", () => {
    const body = { name: "ProviderModelNotFoundError", data: { providerID: "fixture" } }
    expect(formatServerError(new Error("Request failed", { cause: body }), language.t)).toBe("Request failed")
    expect(formatServerError(body, language.t, "Fallback")).toBe("Fallback")
  })

  test("formats config invalid errors", () => {
    const error = {
      name: "ConfigInvalidError",
      data: {
        message: "Missing host",
      },
    } satisfies ConfigInvalidError

    const result = formatServerError(error, language.t)

    expect(result).toBe("Arquivo de config em config invalido: Missing host")
  })

  test("preserves array indices in config issue paths", () => {
    const error = {
      name: "ConfigInvalidError",
      data: { issues: [{ message: "Invalid", path: ["models", 0, "id"] }] },
    } satisfies ConfigInvalidError
    expect(formatServerError(error, language.t)).toBe("Arquivo de config em config invalido: models.0.id: Invalid")
  })

  test("returns error messages", () => {
    expect(formatServerError(new Error("Request failed with status 503"), language.t)).toBe(
      "Request failed with status 503",
    )
  })

  test("returns provided string errors", () => {
    expect(formatServerError("Failed to connect to server", language.t)).toBe("Failed to connect to server")
  })

  test("uses translated unknown fallback", () => {
    expect(formatServerError(0, language.t)).toBe("Erro desconhecido")
  })

  test("falls back for unknown error objects and names", () => {
    expect(formatServerError({ name: "ServerTimeoutError", data: { seconds: 30 } }, language.t)).toBe(
      "Erro desconhecido",
    )
  })

  test("formats provider model errors using provider/model", () => {
    const error = {
      name: "ProviderModelNotFoundError",
      data: {
        providerID: "openai",
        modelID: "gpt-4.1",
      },
    } satisfies ProviderModelNotFoundError

    expect(formatServerError(error, language.t)).toBe(
      ["Modelo nao encontrado: openai/gpt-4.1", "Revise provider/model no config"].join("\n"),
    )
  })

  test("formats provider model suggestions", () => {
    const error = {
      name: "ProviderModelNotFoundError",
      data: {
        providerID: "x",
        modelID: "y",
        suggestions: ["x/y2", "x/y3"],
      },
    } satisfies ProviderModelNotFoundError

    expect(formatServerError(error, language.t)).toBe(
      ["Modelo nao encontrado: x/y", "Voce quis dizer: x/y2, x/y3", "Revise provider/model no config"].join("\n"),
    )
  })

  test("unwraps SDK-wrapped errors from cause.body", () => {
    const body = {
      name: "ConfigInvalidError",
      data: {
        message: "Missing host",
      },
    } satisfies ConfigInvalidError

    const wrapped = new Error("ConfigInvalidError", { cause: { body, status: 400 } })

    expect(formatServerError(wrapped, language.t)).toBe("Arquivo de config em config invalido: Missing host")
  })
})

describe("isSessionNotFoundError", () => {
  test("matches an error wrapped by Solid", () => {
    const body = {
      _tag: "SessionNotFoundError",
      sessionID: "ses_missing",
      message: "Session not found",
    } satisfies SessionNotFoundError

    expect(isSessionNotFoundError(new Error("Unknown error", { cause: body }), body.sessionID)).toBe(true)
  })

  test("matches an SDK-wrapped error for the requested session", () => {
    const body = {
      _tag: "SessionNotFoundError",
      sessionID: "ses_missing",
      message: "Session not found",
    } satisfies SessionNotFoundError

    expect(isSessionNotFoundError(new Error(body.message, { cause: { body, status: 404 } }), body.sessionID)).toBe(true)
  })

  test("matches the legacy server error for the requested session", () => {
    const body = {
      name: "NotFoundError",
      data: {
        message: "Session not found: ses_missing",
      },
    }

    expect(isSessionNotFoundError(new Error(body.data.message, { cause: { body, status: 404 } }), "ses_missing")).toBe(
      true,
    )
  })

  test("rejects errors for other sessions and other 404 responses", () => {
    const body = {
      _tag: "SessionNotFoundError",
      sessionID: "ses_parent",
      message: "Session not found",
    } satisfies SessionNotFoundError

    expect(isSessionNotFoundError(new Error(body.message, { cause: { body, status: 404 } }), "ses_tab")).toBe(false)
    expect(
      isSessionNotFoundError(
        new Error("Session not found: ses_parent", {
          cause: {
            body: { name: "NotFoundError", data: { message: "Session not found: ses_parent" } },
            status: 404,
          },
        }),
        "ses_tab",
      ),
    ).toBe(false)
    expect(
      isSessionNotFoundError(
        new Error("Provider not found", {
          cause: { body: { _tag: "ProviderNotFoundError", providerID: "missing" }, status: 404 },
        }),
        "ses_tab",
      ),
    ).toBe(false)
  })
})
