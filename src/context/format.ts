export function createSessionContextFormatter(locale: string) {
  const number = new Intl.NumberFormat(locale)
  const dateTime = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  })
  return {
    number: (value: number | undefined) => (value === undefined ? "—" : number.format(value)),
    time(value: number | undefined) {
      if (typeof value !== "number") return
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return
      return { iso: date.toISOString(), text: dateTime.format(date) }
    },
  }
}
