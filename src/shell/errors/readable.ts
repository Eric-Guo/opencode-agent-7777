import { translateSync } from "@/runtime/i18n/language"
import { formatServerError } from "@/runtime/server/errors"

export function readableError(error: unknown) {
  return formatServerError(error, translateSync, translateSync("error.requestFailed"))
}
