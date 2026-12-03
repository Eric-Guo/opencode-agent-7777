import {
  SessionReview,
  type SessionReviewDiffStyle,
  type SessionReviewLineComment,
} from "@opencode/session-ui/session-review"
import { Button } from "@opencode/ui/button"
import { Spinner } from "@opencode/ui/spinner"
import { Show, createMemo, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { sessionEvents } from "@/runtime/server/sync-session-compact"
import { readableError } from "@/shell/errors/readable"
import type { ComposerCardTarget } from "@/session/composer/region"
import { reviewCommentCard } from "./comment"
import { createReviewModel } from "./model"
import { ReviewDescription, ReviewEmpty, ReviewTitle } from "./parts"
import { projectTimelineHistory } from "@/session/timeline/controller-projection"
import { selectSessionUserMessages } from "@/session/session-domain"

export default function ReviewPanel(props: {
  runtime: SessionRuntime
  target?: ComposerCardTarget
  close: (focus: VoidFunction) => void
}) {
  const language = useLanguage()
  const [view, setView] = createStore({ diffStyle: "unified" as SessionReviewDiffStyle })
  const review = createReviewModel({
    client: props.runtime.api,
    sessionID: props.runtime.id,
    directory: props.runtime.view().session.location.directory,
    signal: props.runtime.signal,
  })
  const prompts = createMemo(() => {
    const { sessionMessages, session } = props.runtime.view()
    const history = projectTimelineHistory(sessionMessages, session.revert?.messageID)
    return selectSessionUserMessages(history.messages).filter((message) => props.runtime.deliveredPrompt(message.id))
  })
  const addComment = createMemo(() => {
    const target = props.target
    const snapshot = review.state
    if (!target || snapshot.status !== "ready") return
    return (comment: SessionReviewLineComment) => {
      if (review.state !== snapshot || props.target !== target) return
      const diff = snapshot.diffs.find((entry) => entry.file === comment.file)
      if (diff && target.add(reviewCommentCard(comment, diff))) props.close(target.focus)
    }
  })
  onCleanup(review.dispose)
  onCleanup(sessionEvents.listen(review.event))
  void review.refresh()

  return (
    <>
      <div class="flex flex-wrap items-center gap-3 border-b border-border-weak-base px-4 py-2">
        <div class="min-w-0 flex-1 basis-64 space-y-2">
          <ReviewTitle review={review} prompts={prompts()} />
          <ReviewDescription review={review} />
        </div>
        <Button
          variant="ghost"
          size="small"
          disabled={review.state.status === "loading"}
          onClick={() => void review.refresh()}
        >
          {language.t("review.refresh")}
        </Button>
      </div>
      <Show when={review.state.status === "loading"}>
        <div class="flex items-center justify-center gap-2 p-6" role="status">
          <Spinner class="size-4" />
          {language.t("review.loading")}
        </div>
      </Show>
      <Show when={review.state.status === "error" || review.state.status === "timed-out"}>
        <div class="flex flex-col items-center gap-2 p-6 text-13-regular" role="alert">
          <span>{language.t("review.loadFailed")}</span>
          <span class="max-w-full break-words text-text-weak">
            {review.state.status === "timed-out" ? language.t("review.timeout") : readableError(review.state.error)}
          </span>
          <Button variant="neutral" onClick={() => void review.refresh()}>
            {language.t("review.retry")}
          </Button>
        </div>
      </Show>
      <Show when={review.state.status === "ready"}>
        <SessionReview
          class="min-h-0 flex-1"
          classes={{ header: "px-4 !h-auto min-h-12 !py-2 max-sm:!flex max-sm:flex-wrap max-sm:gap-2" }}
          diffs={review.state.diffs}
          onLineComment={addComment()}
          diffStyle={view.diffStyle}
          onDiffStyleChange={(style) => setView("diffStyle", style)}
          empty={<ReviewEmpty review={review} />}
        />
      </Show>
    </>
  )
}
