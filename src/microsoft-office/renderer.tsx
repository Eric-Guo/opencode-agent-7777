import { ErrorBoundary, Suspense, type ComponentProps } from "solid-js"
import { OfficePreview } from "@opencode/gui-plugins/microsoft-office/preview"
import { Loader } from "@opencode/ui/loader"
import { useLanguage } from "@/runtime/i18n/language"

export function MeetingOfficePreview(props: Omit<ComponentProps<typeof OfficePreview>, "host">) {
  const language = useLanguage()

  return (
    <ErrorBoundary fallback={<div class="file-panel-status">{language.t("files.previewUnavailable")}</div>}>
      <Suspense
        fallback={
          <div class="file-panel-status" role="status">
            <Loader />
            {language.t("files.loading")}
          </div>
        }
      >
        <OfficePreview
          {...props}
          host={{
            t(key, params) {
              if (key === "common.retry") return language.t("files.retry")

              if (key === "document.pageFailed" || key === "document.layoutFailed")
                return language.t("files.previewUnavailable")

              return language.t(`office.${key}`, params)
            },
            plural: (key, count) => language.plural(`office.${key}`, count),
            openExternal: (url) => {
              window.open(url, "_blank", "noopener,noreferrer")
            },
            copy: (text) => navigator.clipboard.writeText(text),
          }}
        />
      </Suspense>
    </ErrorBoundary>
  )
}
