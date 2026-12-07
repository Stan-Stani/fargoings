/**
 * One program run at several venues on the same day (a library's craft hour
 * at every branch) lists as one row per venue. Venue grouping can't catch
 * it, since the venues differ, so these group by title instead.
 */
export type TitleGroupCandidate = {
  date: string
  title: string
  location: string | null
}

export function titleGroupKey(item: TitleGroupCandidate): string {
  return `title|${item.date}|${item.title.trim().replace(/\s+/g, " ").toLowerCase()}`
}

/** Same-day, same-title rows at two or more different venues, by group key. */
export function findMultiVenueGroups<T extends TitleGroupCandidate>(
  items: T[],
): Map<string, T[]> {
  const byKey = new Map<string, T[]>()
  for (const item of items) {
    const key = titleGroupKey(item)
    const group = byKey.get(key) ?? []
    group.push(item)
    byKey.set(key, group)
  }
  for (const [key, group] of byKey) {
    const venues = new Set(group.map((item) => item.location ?? ""))
    if (group.length < 2 || venues.size < 2) byKey.delete(key)
  }
  return byKey
}
