import type { PermissionRequest } from "@opencode/client/promise"
import { PermissionPrompt, type PermissionPromptProps } from "./permission-prompt"
import { isTranslationKey, useLanguage } from "@/runtime/i18n/language"

export function SessionPermissionDock(props: {
  request: PermissionRequest
  responding: boolean
  onDecide: PermissionPromptProps["onDecide"]
}) {
  const language = useLanguage()
  const description = () => {
    const key = `settings.permissions.tool.${props.request.action}.description`
    return isTranslationKey(key) ? language.t(key) : undefined
  }

  return (
    <PermissionPrompt
      title={language.t("notification.permission.title")}
      description={description()}
      resources={props.request.resources}
      responding={props.responding}
      onDecide={props.onDecide}
    />
  )
}
