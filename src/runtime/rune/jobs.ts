// One in-flight read and one trailing refresh. A failure leaves the last confirmed
// Jobs visible, even when the parent session is idle.
export function jobRefresh<T>(read: () => Promise<T>, publish: (jobs: T) => void, unavailable: () => void) {
  let state: "idle" | "reading" | "pending" | "closed" = "idle"
  const complete = () => {
    const pending = state === "pending"
    if (state === "closed") return
    state = "idle"
    if (pending) refresh()
  }
  function refresh() {
    if (state === "closed") return
    if (state !== "idle") {
      state = "pending"
      return
    }
    state = "reading"
    void read()
      .then(
        (jobs) => {
          if (state !== "closed") publish(jobs)
        },
        () => {
          if (state !== "closed") unavailable()
        },
      )
      .finally(complete)
  }
  return {
    refresh,
    close: () => {
      state = "closed"
    },
  }
}
