/**
 * Which of today's events started long enough ago to step out of the way.
 *
 * Sources publish a start time and almost never an end time, so "over" can't
 * be known. An event counts as earlier once it started more than the grace
 * period ago; the list collapses those rows rather than hiding them, so a
 * long event that is still going stays one click away.
 */
export const EARLIER_TODAY_GRACE_MINUTES = 120

/** The date (YYYY-MM-DD) and minutes past midnight on a city's wall clock. */
export type CityClock = { date: string; minutes: number }

export function cityClock(timeZone: string, at: Date = new Date()): CityClock {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)
  const part = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? ""
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    minutes: Number(part("hour")) * 60 + Number(part("minute")),
  }
}

export type EarlierTodayCandidate = {
  date: string
  startTime: string | null
  endDate?: string | null
  ongoingThrough?: string | null
  recurringCadence?: string | null
}

export function isEarlierToday(
  item: EarlierTodayCandidate,
  now: CityClock,
): boolean {
  // No start time means "all day / time TBA": it can't be called earlier.
  if (item.date !== now.date || !item.startTime) return false
  // A multi-day run is still on, whatever start time its row carries.
  if (item.ongoingThrough || item.recurringCadence === "daily") return false
  if (item.endDate && item.endDate > item.date) return false

  const [hours, minutes] = item.startTime.split(":").map(Number)
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return false
  return hours * 60 + minutes + EARLIER_TODAY_GRACE_MINUTES <= now.minutes
}
