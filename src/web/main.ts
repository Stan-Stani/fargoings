import L from "leaflet"
import "leaflet.markercluster"
import "leaflet.markercluster/dist/MarkerCluster.css"
import "leaflet.markercluster/dist/MarkerCluster.Default.css"
import { createElement, Moon, SlidersHorizontal, Sun, SunMoon, X } from "lucide"
import { decode } from "he"
import { LOCATION_SEE_LINK } from "../enrichment/venues"
import { cityClock, isEarlierToday } from "./earlier-today"
import { findMultiVenueGroups } from "./title-groups"

type EventItem = {
  title: string
  date: string
  startTime: string | null
  endDate: string | null
  location: string | null
  city: string | null
  categories: string | null
  source: string
  url: string
  altUrl: string | null
  latitude: number | null
  longitude: number | null
  recurringCadence: "daily" | "weekly" | "biweekly" | null
  recurringCount: number | null
  ongoingThrough: string | null
  timeLabel: string | null
  possiblyCancelled: boolean
}

/** Slim shape served by /api/events/map — just what a marker needs. */
type MapEventItem = Pick<
  EventItem,
  "title" | "date" | "startTime" | "location" | "url" | "latitude" | "longitude"
>

type ViewMode = "list" | "map"

type EventsResponse = {
  items: EventItem[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

type MapEventsResponse = {
  items: MapEventItem[]
  total: number
  mappable: number
}

type ThemePreference = "auto" | "light" | "dark"

type CityConfigResponse = {
  cityId: string
  displayName: string
  branding: { siteTitle: string; tagline: string; htmlTitle: string }
  map: { center: [number, number]; desktopZoom: number; mobileZoom: number }
  timeZone: string
}

declare const __APP_VERSION__: string

const apiPath = "/api/events"
const pageSize = 50
let page = 1
let query = ""
let categoryFilter = ""
let datePreset = "all"
let totalPages = 1
let hasMore = false
let sortByCategoryWithinDay = false
let timeSortDir: "asc" | "desc" = "asc"
const showSportsStorageKey = "showSports"
let showSports = localStorage.getItem(showSportsStorageKey) === "1"
const showCampusStorageKey = "showCampus"
let showCampus = localStorage.getItem(showCampusStorageKey) === "1"
// Recurring series are collapsed to their next occurrence by default; this
// toggle opts into seeing every date.
const showRepeatsStorageKey = "showRepeats"
let showRepeats = localStorage.getItem(showRepeatsStorageKey) === "1"
let currentItems: EventItem[] = []
let totalResults = 0
let isLoading = false
let viewMode: ViewMode = "list"
let mapInstance: L.Map | null = null
let mapMarkers: L.LayerGroup | null = null
// Map view loads ALL matching events via /api/events/map (the list only has
// the pages fetched so far). Invalidated whenever a filter changes.
let mapItems: MapEventItem[] | null = null
let mapTotal = 0
let mapMappable = 0
let isMapLoading = false

// Same-venue events on the same day get collapsed into a clickable group
// header once this many share a (date, location) so dense venues (e.g.
// Paradox Comics & Games on a Friday) don't dominate the list.
const VENUE_GROUP_THRESHOLD = 3
// Today's events that have already started collapse into one "Earlier today"
// group once there are this many; a lone early event stays an ordinary row.
const EARLIER_TODAY_THRESHOLD = 2
const EARLIER_TODAY_SUMMARY_TITLES = 3
// How many rows the last render put in that group, to tell when the clock
// has moved enough to regroup a tab that was left open.
let renderedEarlierCount = 0
const expandedVenueGroups = new Set<string>()
const venueGroupRefs = new Map<
  string,
  { header: HTMLTableRowElement; children: HTMLTableRowElement[] }
>()

// Per-deployment city identity, fetched from /api/config at boot. The
// defaults are the Fargo values so an old API (deploy window) or a failed
// fetch leaves the original behavior untouched. The static <title>/<h1> in
// index.html double as the same fallback.
const cityUi = {
  htmlTitle: "Fargoings | Goings-On in Fargo",
  timeZone: "America/Chicago",
  map: {
    center: [46.877, -96.789] as [number, number],
    // Desktop feels better slightly zoomed out so the whole metro fits
    // comfortably.
    desktopZoom: 11,
    mobileZoom: 12,
  },
}

const cityConfigReady: Promise<void> = fetch("/api/config", {
  signal: AbortSignal.timeout(5000),
})
  .then((response) => (response.ok ? response.json() : null))
  .then((config: CityConfigResponse | null) => {
    if (!config) return
    cityUi.htmlTitle = config.branding.htmlTitle
    cityUi.map = config.map
    if (config.timeZone) cityUi.timeZone = config.timeZone
    document.title = config.branding.htmlTitle
    const siteTitleEl = document.getElementById("siteTitle")
    if (siteTitleEl) {
      siteTitleEl.textContent = config.branding.htmlTitle
    }
  })
  .catch(() => {})

function getInitialMapView(): { center: L.LatLngExpression; zoom: number } {
  const isDesktop = window.matchMedia("(min-width: 1024px)").matches
  return {
    center: cityUi.map.center,
    zoom: isDesktop ? cityUi.map.desktopZoom : cityUi.map.mobileZoom,
  }
}

const rowsEl = document.getElementById("rows") as HTMLTableSectionElement
const metaEl = document.getElementById("meta") as HTMLDivElement
const loadMoreBtn = document.getElementById("loadMoreBtn") as HTMLButtonElement
const searchInput = document.getElementById("search") as HTMLInputElement
const searchBtn = document.getElementById("searchBtn") as HTMLButtonElement
const clearBtn = document.getElementById("clearBtn") as HTMLButtonElement
const dateSortHeaderEl = document.getElementById(
  "dateSortHeader",
) as HTMLTableCellElement
const categorySortHeaderEl = document.getElementById(
  "categorySortHeader",
) as HTMLTableCellElement
const mobileCategorySortBtnEl = document.getElementById(
  "mobileCategorySortBtn",
) as HTMLButtonElement | null
const versionBadgeEl = document.getElementById("versionBadge") as HTMLDivElement
const tableWrapEl = document.querySelector(
  ".table-wrap",
) as HTMLDivElement | null
const viewToggleBtn = document.getElementById(
  "viewToggleBtn",
) as HTMLButtonElement
const filtersToggleBtnEl = document.getElementById(
  "filtersToggleBtn",
) as HTMLButtonElement | null
const filtersMenuEl = document.getElementById(
  "filtersMenu",
) as HTMLDivElement | null
const filtersCloseBtnEl = document.getElementById(
  "filtersCloseBtn",
) as HTMLButtonElement | null
const tableWrapContainerEl = document.getElementById(
  "tableWrapContainer",
) as HTMLDivElement
const mapContainerEl = document.getElementById("mapContainer") as HTMLDivElement
const categoryFilterEl = document.getElementById(
  "categoryFilter",
) as HTMLSelectElement
const showSportsToggleEl = document.getElementById(
  "showSportsToggle",
) as HTMLInputElement
const showCampusToggleEl = document.getElementById(
  "showCampusToggle",
) as HTMLInputElement
const showRepeatsToggleEl = document.getElementById(
  "showRepeatsToggle",
) as HTMLInputElement
const themeToggleBtn = document.getElementById(
  "themeToggle",
) as HTMLButtonElement
const themeStorageKey = "themePreference"

filtersCloseBtnEl?.replaceChildren(
  createElement(X, {
    width: 16,
    height: 16,
    "aria-hidden": "true",
    focusable: "false",
  }),
)

filtersToggleBtnEl?.replaceChildren(
  createElement(SlidersHorizontal, {
    width: 16,
    height: 16,
    "aria-hidden": "true",
    focusable: "false",
  }),
)

function hasActiveFilters(): boolean {
  return (
    Boolean(query) ||
    Boolean(categoryFilter) ||
    (datePreset !== "all" && datePreset !== "") ||
    sortByCategoryWithinDay
  )
}

function syncFiltersToggleButtonState(): void {
  if (!filtersToggleBtnEl) return

  const active = hasActiveFilters()
  filtersToggleBtnEl.dataset.activeFilters = active ? "true" : "false"

  const isOpen = filtersMenuEl ? filtersMenuEl.dataset.open !== "false" : false
  const baseLabel = isOpen ? "Close filters" : "Open filters"
  const label = active ? `${baseLabel} (active)` : baseLabel
  filtersToggleBtnEl.setAttribute("aria-label", label)
  filtersToggleBtnEl.title = label
}

function setFiltersMenuOpen(isOpen: boolean): void {
  if (!filtersMenuEl || !filtersToggleBtnEl) return
  filtersMenuEl.dataset.open = isOpen ? "true" : "false"
  filtersToggleBtnEl.setAttribute("aria-expanded", isOpen ? "true" : "false")

  syncFiltersToggleButtonState()
}

function syncFiltersMenuToViewport(): void {
  if (!filtersMenuEl || !filtersToggleBtnEl) return
  const isMobile = window.matchMedia("(max-width: 640px)").matches
  setFiltersMenuOpen(!isMobile)
}

function getStoredThemePreference(): ThemePreference {
  const stored = localStorage.getItem(themeStorageKey)
  if (stored === "light" || stored === "dark" || stored === "auto") {
    return stored
  }
  return "auto"
}

function applyThemePreference(preference: ThemePreference): void {
  const root = document.documentElement
  if (preference === "auto") {
    root.removeAttribute("data-theme")
  } else {
    root.setAttribute("data-theme", preference)
  }
}

function setThemeToggleLabel(preference: ThemePreference): void {
  const icon =
    preference === "auto" ? SunMoon : preference === "dark" ? Moon : Sun
  const label =
    preference === "auto"
      ? "Theme: Auto (system)"
      : preference === "dark"
        ? "Theme: Dark"
        : "Theme: Light"

  themeToggleBtn.replaceChildren(
    createElement(icon, {
      width: 16,
      height: 16,
      "aria-hidden": "true",
      focusable: "false",
    }),
  )

  themeToggleBtn.setAttribute("aria-label", label)
  themeToggleBtn.title = label
}

function setThemePreference(preference: ThemePreference): void {
  localStorage.setItem(themeStorageKey, preference)
  applyThemePreference(preference)
  setThemeToggleLabel(preference)
}

function cycleThemePreference(current: ThemePreference): ThemePreference {
  if (current === "auto") return "dark"
  if (current === "dark") return "light"
  return "auto"
}

versionBadgeEl.textContent = `v${__APP_VERSION__}`

let themePreference = getStoredThemePreference()
applyThemePreference(themePreference)
setThemeToggleLabel(themePreference)

themeToggleBtn.addEventListener("click", () => {
  themePreference = cycleThemePreference(themePreference)
  setThemePreference(themePreference)
})

if (filtersToggleBtnEl && filtersMenuEl) {
  // Default: closed on mobile, open on desktop.
  syncFiltersMenuToViewport()
  syncFiltersToggleButtonState()

  filtersToggleBtnEl.addEventListener("click", () => {
    const currentlyOpen = filtersMenuEl.dataset.open !== "false"
    setFiltersMenuOpen(!currentlyOpen)
  })

  const mobileMq = window.matchMedia("(max-width: 640px)")
  mobileMq.addEventListener("change", () => {
    // Keep desktop consistent (always open). On mobile we default to closed.
    syncFiltersMenuToViewport()
  })

  filtersCloseBtnEl?.addEventListener("click", () => {
    setFiltersMenuOpen(false)
    filtersToggleBtnEl.focus()
  })

  document.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "Escape") return
    if (filtersMenuEl.dataset.open === "false") return
    setFiltersMenuOpen(false)
    filtersToggleBtnEl.focus()
  })
}

function formatDay(date: string): string {
  const [year, month, day] = date.split("-").map(Number)
  const localDate = new Date(year, month - 1, day)
  const dayOfWeek = localDate.toLocaleDateString(undefined, {
    weekday: "short",
  })
  return `${dayOfWeek}, ${month}/${day}/${year}`
}

function formatTime(time: string | null): string {
  if (!time) return ""
  const [h, m] = time.split(":").map(Number)
  const hour = h % 12 || 12
  const ampm = h < 12 ? "AM" : "PM"
  return `${hour}:${String(m).padStart(2, "0")} ${ampm}`
}

function formatDate(date: string, time: string | null): string {
  const t = formatTime(time)
  return t ? `${formatDay(date)} ${t}` : formatDay(date)
}

function formatDayLabel(date: string): string {
  const [year, month, day] = date.split("-").map(Number)
  const localDate = new Date(year, month - 1, day)
  return localDate.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  })
}

/** "2027-01-31" → "Jan 31". */
function formatShortDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number)
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })
}

function formatCategory(categoriesRaw: string | null): string {
  return categoriesRaw || "N/A"
}

function getHostFromUrl(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

function formatSourceHostLabel(host: string): string {
  return host.replace(/^www\./i, "")
}

function isMobileCardLayoutActive(): boolean {
  return window.matchMedia("(max-width: 640px)").matches
}

function createSourceChip(url: string, label: string): HTMLAnchorElement {
  const sourceChip = document.createElement("a")
  sourceChip.className = "source-chip"
  sourceChip.href = url
  sourceChip.target = "_blank"
  sourceChip.rel = "noreferrer noopener"
  sourceChip.title = url

  const faviconDomain = label.includes(".") ? label : getHostFromUrl(url)
  const sourceFavicon = document.createElement("img")
  sourceFavicon.className = "source-favicon"
  sourceFavicon.src = `https://www.google.com/s2/favicons?sz=64&domain_url=${encodeURIComponent(faviconDomain)}`
  sourceFavicon.alt = ""
  sourceFavicon.loading = "lazy"
  sourceFavicon.decoding = "async"
  sourceFavicon.setAttribute("aria-hidden", "true")

  const sourceLabel = document.createElement("span")
  sourceLabel.textContent = label

  sourceChip.appendChild(sourceFavicon)
  sourceChip.appendChild(sourceLabel)

  return sourceChip
}

function createSourceIconLink(url: string, source?: string): HTMLAnchorElement {
  const sourceIconLink = document.createElement("a")
  sourceIconLink.className = "source-icon-link"
  sourceIconLink.href = url
  sourceIconLink.target = "_blank"
  sourceIconLink.rel = "noreferrer noopener"
  const faviconDomain =
    source && source.includes(".") ? source : getHostFromUrl(url)
  sourceIconLink.title = formatSourceHostLabel(faviconDomain)
  sourceIconLink.setAttribute(
    "aria-label",
    `Open source: ${sourceIconLink.title}`,
  )

  const sourceFavicon = document.createElement("img")
  sourceFavicon.className = "source-favicon"
  sourceFavicon.src = `https://www.google.com/s2/favicons?sz=64&domain_url=${encodeURIComponent(faviconDomain)}`
  sourceFavicon.alt = ""
  sourceFavicon.loading = "lazy"
  sourceFavicon.decoding = "async"
  sourceFavicon.setAttribute("aria-hidden", "true")

  sourceIconLink.appendChild(sourceFavicon)
  return sourceIconLink
}

function updateCategorySortHeader(): void {
  if (sortByCategoryWithinDay) {
    categorySortHeaderEl.textContent = "Category (A→Z)"
    categorySortHeaderEl.title =
      "Sorted by category within each day. Click to restore default order."
    categorySortHeaderEl.setAttribute("aria-sort", "ascending")
    if (mobileCategorySortBtnEl) {
      mobileCategorySortBtnEl.textContent = "Category sort: On (A→Z)"
      mobileCategorySortBtnEl.title =
        "Sorted by category within each day. Tap to restore default order."
      mobileCategorySortBtnEl.setAttribute("aria-pressed", "true")
    }
  } else {
    categorySortHeaderEl.textContent = "Category"
    categorySortHeaderEl.title =
      "Default order. Click to sort within each day by category (A→Z)."
    categorySortHeaderEl.setAttribute("aria-sort", "none")
    if (mobileCategorySortBtnEl) {
      mobileCategorySortBtnEl.textContent = "Category sort: Off"
      mobileCategorySortBtnEl.title =
        "Default order. Tap to sort within each day by category (A→Z)."
      mobileCategorySortBtnEl.setAttribute("aria-pressed", "false")
    }
  }
}

function updateDateSortHeader(): void {
  const indicator = timeSortDir === "asc" ? "▲" : "▼"
  const dirLabel = timeSortDir === "asc" ? "oldest first" : "newest first"
  dateSortHeaderEl.textContent = `Date ${indicator}`
  dateSortHeaderEl.title = `Sorted by time (${dirLabel}). Click to reverse.`
  dateSortHeaderEl.setAttribute(
    "aria-sort",
    timeSortDir === "asc" ? "ascending" : "descending",
  )
}

function toggleTimeSort(): void {
  timeSortDir = timeSortDir === "asc" ? "desc" : "asc"
  updateDateSortHeader()
  page = 1
  load("replace")
}

function initMap(): void {
  if (mapInstance) return
  const initial = getInitialMapView()
  mapInstance = L.map("mapContainer").setView(initial.center, initial.zoom)
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  }).addTo(mapInstance)
  // Clustered markers: dense venues (Paradox runs several events per day at
  // identical coords) stack exactly on top of each other otherwise.
  mapMarkers = L.markerClusterGroup({
    maxClusterRadius: 40,
    spiderfyOnMaxZoom: true,
    showCoverageOnHover: false,
  }).addTo(mapInstance)
}

function renderMap(items: MapEventItem[]): void {
  if (!mapInstance || !mapMarkers) return
  mapMarkers.clearLayers()

  const mappable = items.filter(
    (item) => item.latitude != null && item.longitude != null,
  )

  for (const item of mappable) {
    const lat = item.latitude as number
    const lng = item.longitude as number
    const dateStr = formatDate(item.date, item.startTime)
    // Built as nodes, not an HTML string: titles and locations come from
    // third-party sites and must render as text.
    const popup = document.createElement("div")
    const titleEl = document.createElement("strong")
    titleEl.textContent = item.title
    popup.append(titleEl, document.createElement("br"))
    popup.append(dateStr, document.createElement("br"))
    if (item.location) {
      popup.append(item.location, document.createElement("br"))
    }
    const eventLink = document.createElement("a")
    eventLink.href = item.url
    eventLink.target = "_blank"
    eventLink.rel = "noreferrer noopener"
    eventLink.textContent = "View event"
    popup.append(eventLink)
    L.marker([lat, lng]).bindPopup(popup).addTo(mapMarkers)
  }

  if (mappable.length === 1) {
    const only = mappable[0]
    mapInstance.setView(
      [only.latitude as number, only.longitude as number],
      14,
      { animate: false },
    )
    return
  }

  if (mappable.length > 1) {
    const bounds = L.latLngBounds(
      mappable.map(
        (item) =>
          [item.latitude as number, item.longitude as number] as [
            number,
            number,
          ],
      ),
    )

    mapInstance.fitBounds(bounds, {
      padding: [24, 24],
      maxZoom: 14,
      animate: false,
    })
    return
  }

  const initial = getInitialMapView()
  mapInstance.setView(initial.center, initial.zoom, { animate: false })
}

function updateListMeta(): void {
  metaEl.textContent =
    "Showing " +
    currentItems.length +
    " of " +
    totalResults +
    " results" +
    (query ? ' for "' + query + '"' : "")
}

function updateMapMeta(): void {
  const unmapped = mapTotal - mapMappable
  metaEl.textContent =
    `Showing ${mapMappable} markers` +
    (unmapped > 0 ? ` (${unmapped} events without coordinates)` : "")
}

async function loadMapEvents(): Promise<void> {
  if (isMapLoading) return
  isMapLoading = true

  const params = new URLSearchParams()
  if (query) params.set("q", query)
  if (categoryFilter) params.set("category", categoryFilter)
  if (datePreset && datePreset !== "all") params.set("preset", datePreset)
  if (showSports) params.set("sports", "show")
  if (showCampus) params.set("campus", "show")
  if (showRepeats) params.set("repeats", "all")

  try {
    const response = await fetch("/api/events/map?" + params.toString(), {
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) {
      const bodyPreview = (await response.text()).slice(0, 200)
      throw new Error(
        `HTTP ${response.status} ${response.statusText}: ${bodyPreview}`,
      )
    }
    const data = (await response.json()) as MapEventsResponse
    mapItems = data.items || []
    mapTotal = data.total
    mapMappable = data.mappable
    if (viewMode === "map") {
      renderMap(mapItems)
      updateMapMeta()
    }
  } catch (error) {
    console.error("❌ Failed to load map events:", error)
    if (viewMode === "map") {
      metaEl.textContent =
        "Error loading map events. " +
        (error instanceof Error ? error.message : String(error))
    }
  } finally {
    isMapLoading = false
  }
}

function setViewMode(mode: ViewMode): void {
  viewMode = mode
  viewToggleBtn.textContent = mode === "list" ? "Map view" : "List view"
  viewToggleBtn.setAttribute(
    "aria-label",
    mode === "list" ? "Switch to map view" : "Switch to list view",
  )

  if (mode === "map") {
    tableWrapContainerEl.style.display = "none"
    mapContainerEl.style.display = "block"
    metaEl.textContent = "Loading map…"
    // The map centers on the active city, so its first init waits for
    // /api/config (already settled long before a human can toggle views).
    void cityConfigReady.then(() => {
      if (viewMode !== "map") return
      initMap()
      // Leaflet needs a size recalculation when the container becomes visible.
      queueMicrotask(() => {
        mapInstance?.invalidateSize()
      })
      // Map view shows ALL matching events, fetched separately from the
      // list's pagination.
      if (mapItems) {
        renderMap(mapItems)
        updateMapMeta()
      } else {
        loadMapEvents()
      }
    })
  } else {
    mapContainerEl.style.display = "none"
    // Important on mobile: CSS sets #tableWrapContainer to `display: contents` so
    // `.table-wrap` remains the flex child and provides the scrollable region.
    // Forcing `display: block` here breaks scrolling because `body` is
    // `overflow: hidden` on small screens.
    tableWrapContainerEl.style.display = ""
    updateListMeta()
  }

  updateLoadMoreUi()
}

function toggleCategorySortWithinDay(): void {
  sortByCategoryWithinDay = !sortByCategoryWithinDay
  updateCategorySortHeader()
  syncFiltersToggleButtonState()
  renderRows(sortItemsByCategoryWithinDay(currentItems))
}

function sortItemsByCategoryWithinDay(items: EventItem[]): EventItem[] {
  if (!sortByCategoryWithinDay) {
    return items
  }

  const sorted: EventItem[] = []
  let currentDate = ""
  let currentGroup: EventItem[] = []

  const flushGroup = () => {
    if (currentGroup.length === 0) {
      return
    }

    currentGroup.sort((a, b) => {
      const categoryA = formatCategory(a.categories)
      const categoryB = formatCategory(b.categories)
      return categoryA.localeCompare(categoryB, undefined, {
        sensitivity: "base",
      })
    })

    sorted.push(...currentGroup)
    currentGroup = []
  }

  for (const item of items) {
    if (item.date !== currentDate) {
      flushGroup()
      currentDate = item.date
    }
    currentGroup.push(item)
  }

  flushGroup()
  return sorted
}

function buildEventRow(item: EventItem): HTMLTableRowElement {
  const tr = document.createElement("tr")
  tr.className = "event-row"

  // The title is the event's link in both layouts (keyboard, middle-click and
  // copy-link all work). On mobile the rest of the card opens it too.
  tr.addEventListener("click", (event: MouseEvent) => {
    const targetElement = event.target as Element | null
    if (targetElement?.closest("a") || !isMobileCardLayoutActive()) {
      return
    }
    window.open(item.url, "_blank", "noopener,noreferrer")
  })

  const titleTd = document.createElement("td")
  titleTd.setAttribute("data-label", "Title")
  titleTd.className = "title-cell"
  const titleLink = document.createElement("a")
  titleLink.className = "event-title"
  titleLink.href = item.url
  titleLink.target = "_blank"
  titleLink.rel = "noreferrer noopener"
  titleLink.textContent = item.title
  titleTd.appendChild(titleLink)

  // A multi-day run: one row stands in for all of it. Without an end date the
  // run reaches past what the source has told us about.
  if (item.ongoingThrough || item.recurringCadence === "daily") {
    const chip = document.createElement("span")
    chip.className = "recurring-chip"
    chip.textContent = item.ongoingThrough
      ? `through ${formatShortDate(item.ongoingThrough)}`
      : "ongoing"
    titleTd.appendChild(chip)
  } else if (item.recurringCadence) {
    const chip = document.createElement("span")
    chip.className = "recurring-chip"
    // Collapsed mode shows one row standing in for the series; show-all mode
    // shows every date, so the chip just labels the cadence.
    chip.textContent = showRepeats
      ? item.recurringCadence
      : `repeats ${item.recurringCadence}` +
        (item.recurringCount && item.recurringCount > 1
          ? ` · ${item.recurringCount} upcoming`
          : "")
    titleTd.appendChild(chip)
  }

  if (item.possiblyCancelled) {
    const chip = document.createElement("span")
    chip.className = "cancelled-chip"
    // Soft copy on purpose: a vanished aggregator listing is sometimes just
    // churn, not a cancellation — the source link is right there to check.
    chip.textContent = "possibly cancelled"
    chip.title =
      "This event no longer appears on the source site — check before going"
    titleTd.appendChild(chip)
  }

  const dateTd = document.createElement("td")
  dateTd.setAttribute("data-label", "Date")
  dateTd.className = "datetime-cell"
  const dayPart = document.createElement("span")
  dayPart.className = "datetime-day"
  dayPart.textContent = formatDay(item.date)
  dateTd.appendChild(dayPart)
  const timeText = formatTime(item.startTime) || item.timeLabel
  if (timeText) {
    dateTd.appendChild(document.createTextNode(" "))
    const timeEl = document.createElement("span")
    timeEl.className = "datetime-time"
    timeEl.textContent = timeText
    dateTd.appendChild(timeEl)
  }

  const locationTd = document.createElement("td")
  locationTd.setAttribute("data-label", "Location")
  locationTd.className = "location-cell"
  if (item.location === LOCATION_SEE_LINK) {
    locationTd.textContent = item.location
  } else if (item.location) {
    const mapsQuery = encodeURIComponent(
      item.city ? `${item.location}, ${item.city}` : item.location,
    )
    const locationLink = document.createElement("a")
    locationLink.href = `https://maps.google.com/?q=${mapsQuery}`
    locationLink.target = "_blank"
    locationLink.rel = "noreferrer noopener"
    locationLink.textContent = item.location
    locationLink.className = "location-link"
    locationTd.appendChild(locationLink)
  } else {
    locationTd.textContent = "N/A"
  }

  const categoryTd = document.createElement("td")
  categoryTd.setAttribute("data-label", "Category")
  categoryTd.className = "category-cell"

  const categoryInline = document.createElement("div")
  categoryInline.className = "category-inline"

  const categoryPill = document.createElement("span")
  categoryPill.className = "category-pill"
  categoryPill.textContent = formatCategory(item.categories)
  categoryInline.appendChild(categoryPill)

  const sourceIconsInline = document.createElement("div")
  sourceIconsInline.className = "source-icons-inline"
  sourceIconsInline.appendChild(createSourceIconLink(item.url, item.source))
  if (item.altUrl) {
    sourceIconsInline.appendChild(createSourceIconLink(item.altUrl))
  }
  categoryInline.appendChild(sourceIconsInline)

  categoryTd.appendChild(categoryInline)

  const sourceTd = document.createElement("td")
  sourceTd.setAttribute("data-label", "Source")
  sourceTd.className = "source-cell"
  const sourceList = document.createElement("div")
  sourceList.className = "source-list"

  sourceList.appendChild(createSourceChip(item.url, item.source))

  if (item.altUrl) {
    const altSourceLabel = formatSourceHostLabel(getHostFromUrl(item.altUrl))
    sourceList.appendChild(createSourceChip(item.altUrl, altSourceLabel))
  }

  const sourceMeta = document.createElement("div")
  sourceMeta.className = "source-meta"
  sourceMeta.textContent = formatSourceHostLabel(getHostFromUrl(item.url))

  sourceTd.appendChild(sourceList)
  sourceTd.appendChild(sourceMeta)

  tr.appendChild(titleTd)
  tr.appendChild(dateTd)
  tr.appendChild(locationTd)
  tr.appendChild(categoryTd)
  tr.appendChild(sourceTd)
  return tr
}

function venueGroupKey(item: EventItem): string | null {
  if (!item.location || item.location === LOCATION_SEE_LINK) return null
  return `${item.date}|${item.location}`
}

function formatTimeShort(time: string): string {
  const [h, m] = time.split(":").map(Number)
  const hour = h % 12 || 12
  const ampm = h < 12 ? "AM" : "PM"
  return `${hour}:${String(m).padStart(2, "0")} ${ampm}`
}

function formatGroupTimeRange(groupItems: EventItem[]): string {
  const times = groupItems
    .map((g) => g.startTime)
    .filter((t): t is string => Boolean(t))
  if (times.length === 0) return ""
  const min = times.reduce((a, b) => (a < b ? a : b))
  const max = times.reduce((a, b) => (a > b ? a : b))
  return min === max
    ? formatTimeShort(min)
    : `${formatTimeShort(min)} – ${formatTimeShort(max)}`
}

// Locations are typically "Venue Name, Street Address". Splitting on the first
// comma lets the header show the venue name bold and the address muted.
function splitVenueLocation(location: string): {
  name: string
  address: string
} {
  const idx = location.indexOf(",")
  if (idx === -1) return { name: location.trim(), address: "" }
  return {
    name: location.slice(0, idx).trim(),
    address: location.slice(idx + 1).trim(),
  }
}

function commonStringPrefix(strings: string[]): string {
  if (strings.length < 2) return ""
  let prefix = strings[0]
  for (const s of strings.slice(1)) {
    let i = 0
    while (i < prefix.length && i < s.length && prefix[i] === s[i]) i++
    prefix = prefix.slice(0, i)
    if (!prefix) return ""
  }
  return prefix
}

function summarizeGroupTitles(groupItems: EventItem[]): {
  prefix: string
  suffixes: string[]
} {
  const titles = groupItems.map((g) => g.title.trim())
  const raw = commonStringPrefix(titles)
  // Trim trailing separators so the prefix lands on a word boundary.
  const trimmed = raw.replace(/[\s:\-–—,]+$/, "")
  const words = trimmed.split(/\s+/).filter(Boolean)
  // Need ≥2 words and ≥5 chars for the abbreviation to be useful, else fall
  // back to showing full titles without a prefix chip.
  if (trimmed.length < 5 || words.length < 2) {
    return { prefix: "", suffixes: titles }
  }
  const suffixes = titles.map((t) =>
    t.slice(raw.length).replace(/^[\s:\-–—,]+/, "").trim(),
  )
  // Initials from capitalized words ("Friday Night Magic" → "FNM"). Fall back
  // to the full prefix if it doesn't yield ≥2 caps (e.g. "open mic" stays
  // verbatim instead of becoming "om").
  const initials = words
    .filter((w) => /^[A-Z]/.test(w))
    .map((w) => w[0])
    .join("")
  const prefix = initials.length >= 2 ? initials : trimmed
  return { prefix, suffixes }
}

function applyVenueGroupState(key: string): void {
  const refs = venueGroupRefs.get(key)
  if (!refs) return
  const expanded = expandedVenueGroups.has(key)
  refs.header.dataset.expanded = expanded ? "true" : "false"
  refs.header.setAttribute("aria-expanded", expanded ? "true" : "false")
  for (const child of refs.children) {
    child.classList.toggle("venue-group-hidden", !expanded)
  }
}

function toggleVenueGroup(key: string): void {
  if (expandedVenueGroups.has(key)) {
    expandedVenueGroups.delete(key)
  } else {
    expandedVenueGroups.add(key)
  }
  applyVenueGroupState(key)
}

type GroupHeaderOptions = {
  key: string
  /** Bold headline, with the muted address after it when there is one. */
  name: string
  address?: string
  /** What a screen reader calls the group. */
  ariaName: string
  groupItems: EventItem[]
  /** Second line: what's inside, with any shared title prefix as a chip. */
  summary: { prefix: string; suffixes: string[] }
}

// One collapsible header row for a set of event rows: a venue's events on a
// day, or today's events that have already started.
function buildGroupHeader(options: GroupHeaderOptions): HTMLTableRowElement {
  const { key, name, address, ariaName, groupItems, summary } = options
  const tr = document.createElement("tr")
  tr.className = "venue-group-header"
  tr.tabIndex = 0
  tr.setAttribute("role", "button")
  tr.setAttribute(
    "aria-label",
    `${ariaName}: ${groupItems.length} events. Click to expand.`,
  )

  const td = document.createElement("td")
  td.colSpan = 5

  const headline = document.createElement("div")
  headline.className = "venue-group-headline"

  const chevron = document.createElement("span")
  chevron.className = "venue-group-chevron"
  chevron.setAttribute("aria-hidden", "true")
  chevron.textContent = "▶"
  headline.appendChild(chevron)

  const nameEl = document.createElement("span")
  nameEl.className = "venue-group-name"
  nameEl.textContent = name
  headline.appendChild(nameEl)

  if (address) {
    const addressEl = document.createElement("span")
    addressEl.className = "venue-group-address"
    addressEl.textContent = `· ${address}`
    headline.appendChild(addressEl)
  }

  const countPill = document.createElement("span")
  countPill.className = "venue-group-count-pill"
  countPill.textContent = `${groupItems.length} events`
  headline.appendChild(countPill)

  const timeRange = formatGroupTimeRange(groupItems)
  if (timeRange) {
    const timeEl = document.createElement("span")
    timeEl.className = "venue-group-time-range"
    timeEl.textContent = timeRange
    headline.appendChild(timeEl)
  }

  td.appendChild(headline)

  // Salient-contents summary line: list distinctive parts of the event titles,
  // factoring out any common prefix into a small chip.
  if (summary.suffixes.length > 0) {
    const summaryEl = document.createElement("div")
    summaryEl.className = "venue-group-summary"

    if (summary.prefix) {
      const prefixEl = document.createElement("span")
      prefixEl.className = "venue-group-summary-prefix"
      prefixEl.textContent = summary.prefix
      summaryEl.appendChild(prefixEl)
    }

    const partsEl = document.createElement("span")
    partsEl.className = "venue-group-summary-parts"
    partsEl.textContent = summary.suffixes.join(" · ")
    summaryEl.appendChild(partsEl)

    td.appendChild(summaryEl)
  }

  tr.appendChild(td)

  tr.addEventListener("click", () => toggleVenueGroup(key))
  tr.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      toggleVenueGroup(key)
    }
  })

  return tr
}

// Today's events that started a while ago, when there are enough of them to
// be worth collapsing. Depends on the clock, so it's recomputed per render.
function findEarlierToday(items: EventItem[]): EventItem[] {
  const now = cityClock(cityUi.timeZone)
  const earlier = items.filter((item) => isEarlierToday(item, now))
  return earlier.length >= EARLIER_TODAY_THRESHOLD ? earlier : []
}

// Adds a group's header and child rows to the table and registers them so
// the header can show and hide the children.
function appendGroupRows(
  header: HTMLTableRowElement,
  key: string,
  groupItems: EventItem[],
  childClass?: string,
): void {
  rowsEl.appendChild(header)
  const childRows: HTMLTableRowElement[] = []
  groupItems.forEach((child, idx) => {
    const childTr = buildEventRow(child)
    childTr.classList.add("venue-group-child")
    if (childClass) childTr.classList.add(childClass)
    if (idx === groupItems.length - 1) {
      childTr.classList.add("venue-group-child-last")
    }
    rowsEl.appendChild(childTr)
    childRows.push(childTr)
  })
  venueGroupRefs.set(key, { header, children: childRows })
  applyVenueGroupState(key)
}

function renderRows(items: EventItem[]): void {
  rowsEl.innerHTML = ""
  venueGroupRefs.clear()

  // Today's already-started events collapse into one "Earlier today" group,
  // so the day opens on what can still be attended. They leave the venue
  // grouping below: a venue's count should only cover the rows shown with it.
  const earlierItems = findEarlierToday(items)
  const earlierSet = new Set(earlierItems)
  renderedEarlierCount = earlierItems.length
  const earlierDate = earlierItems[0]?.date ?? ""
  let earlierEmitted = false
  const emitEarlierGroup = () => {
    earlierEmitted = true
    const titles = earlierItems.map((item) => item.title.trim())
    const shown = titles.slice(0, EARLIER_TODAY_SUMMARY_TITLES)
    if (titles.length > shown.length) {
      shown.push(`+${titles.length - shown.length} more`)
    }
    const key = `earlier|${earlierDate}`
    const header = buildGroupHeader({
      key,
      name: "Earlier today",
      ariaName: "Earlier today",
      groupItems: earlierItems,
      summary: { prefix: "", suffixes: shown },
    })
    appendGroupRows(header, key, earlierItems, "earlier-today-child")
  }

  // One program at several venues on a day collapses under its title. Those
  // rows leave the venue grouping below, like the earlier-today ones.
  const titleGroupOf = new Map<EventItem, string>()
  const titleGroups = sortByCategoryWithinDay
    ? new Map<string, EventItem[]>()
    : findMultiVenueGroups(items.filter((item) => !earlierSet.has(item)))
  for (const [k, groupItems] of titleGroups) {
    for (const item of groupItems) titleGroupOf.set(item, k)
  }

  // Pre-pass: count items per (date, location) to identify collapsible groups.
  // Grouping is suppressed while category-sort-within-day is active, since
  // that mode breaks adjacency expectations and the collapse benefit is
  // mostly visual.
  const groupSizes = new Map<string, EventItem[]>()
  if (!sortByCategoryWithinDay) {
    for (const item of items) {
      if (earlierSet.has(item) || titleGroupOf.has(item)) continue
      const k = venueGroupKey(item)
      if (!k) continue
      const arr = groupSizes.get(k) || []
      arr.push(item)
      groupSizes.set(k, arr)
    }
  }

  const collapsibleGroups = new Set<string>()
  for (const [k, arr] of groupSizes) {
    if (arr.length >= VENUE_GROUP_THRESHOLD) collapsibleGroups.add(k)
  }

  const emittedHeaders = new Set<string>()
  let lastDate = ""

  for (const item of items) {
    if (item.date !== lastDate) {
      const dayMarkerRow = document.createElement("tr")
      dayMarkerRow.className = "day-marker"
      const dayMarkerCell = document.createElement("td")
      dayMarkerCell.colSpan = 5
      dayMarkerCell.textContent = formatDayLabel(item.date)
      dayMarkerRow.appendChild(dayMarkerCell)
      rowsEl.appendChild(dayMarkerRow)
      lastDate = item.date
      // Oldest-first, the group leads the day. Newest-first it closes the
      // day instead (emitted after the loop, today being the last day shown).
      if (
        item.date === earlierDate &&
        earlierItems.length > 0 &&
        timeSortDir === "asc"
      ) {
        emitEarlierGroup()
      }
    }

    if (earlierSet.has(item)) continue

    const titleKey = titleGroupOf.get(item)
    if (titleKey) {
      if (emittedHeaders.has(titleKey)) continue
      const groupItems = titleGroups.get(titleKey)!
      const venues = groupItems.map((child) =>
        child.location ? splitVenueLocation(child.location).name : "Location TBA",
      )
      const header = buildGroupHeader({
        key: titleKey,
        name: item.title,
        ariaName: `${item.title}, at ${groupItems.length} locations`,
        groupItems,
        summary: { prefix: "", suffixes: venues },
      })
      appendGroupRows(header, titleKey, groupItems)
      emittedHeaders.add(titleKey)
      continue
    }

    const k = venueGroupKey(item)
    if (k && collapsibleGroups.has(k)) {
      // Emit the full group (header + children) on first encounter; skip
      // subsequent items of the same group since they're already rendered.
      if (emittedHeaders.has(k)) continue
      const groupItems = groupSizes.get(k)!
      const header = buildGroupHeader({
        key: k,
        ...splitVenueLocation(item.location!),
        ariaName: item.location!,
        groupItems,
        summary: summarizeGroupTitles(groupItems),
      })
      appendGroupRows(header, k, groupItems)
      emittedHeaders.add(k)
    } else {
      rowsEl.appendChild(buildEventRow(item))
    }
  }

  if (earlierItems.length > 0 && !earlierEmitted) emitEarlierGroup()
}

function updateLoadMoreUi(): void {
  // In map view we hide pagination controls (markers reflect the list's loaded items).
  if (viewMode === "map") {
    loadMoreBtn.style.display = "none"
    loadMoreBtn.disabled = true
    return
  }

  loadMoreBtn.style.display = hasMore ? "" : "none"
  loadMoreBtn.disabled = !hasMore || isLoading
}

function renderErrorState(message: string): void {
  rowsEl.innerHTML = ""
  venueGroupRefs.clear()

  const tr = document.createElement("tr")
  tr.className = "error-row"
  const td = document.createElement("td")
  td.colSpan = 5

  const messageEl = document.createElement("div")
  messageEl.className = "error-message"
  messageEl.textContent = `Couldn't load events. ${message}`
  td.appendChild(messageEl)

  const retryBtn = document.createElement("button")
  retryBtn.type = "button"
  retryBtn.textContent = "Retry"
  retryBtn.addEventListener("click", () => {
    load("replace")
  })
  td.appendChild(retryBtn)

  tr.appendChild(td)
  rowsEl.appendChild(tr)
}

async function load(mode: "replace" | "append" = "replace"): Promise<void> {
  if (isLoading) {
    return
  }

  isLoading = true
  updateLoadMoreUi()

  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    sort: timeSortDir,
  })
  if (query) params.set("q", query)
  if (categoryFilter) params.set("category", categoryFilter)
  if (datePreset && datePreset !== "all") params.set("preset", datePreset)
  if (showSports) params.set("sports", "show")
  if (showCampus) params.set("campus", "show")
  if (showRepeats) params.set("repeats", "all")

  try {
    // Timeout so a hung request can't strand the UI on "Loading…" forever.
    const response = await fetch(apiPath + "?" + params.toString(), {
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) {
      const bodyPreview = (await response.text()).slice(0, 200)
      throw new Error(
        `HTTP ${response.status} ${response.statusText}: ${bodyPreview}`,
      )
    }

    const data = (await response.json()) as EventsResponse
    const newItems = data.items || []

    page = data.page || page
    totalPages = data.totalPages || 1
    totalResults = data.total

    // Always re-render from the full currentItems set so venue grouping stays
    // consistent across paginated loads. (For 50–500 rows the cost is trivial
    // and the alternative — appending only new rows — would break group
    // headers whose count depends on items spanning multiple pages.)
    const previousScrollTop = tableWrapEl?.scrollTop ?? 0
    if (mode === "replace") {
      currentItems = newItems
    } else {
      currentItems = currentItems.concat(newItems)
    }
    renderRows(sortItemsByCategoryWithinDay(currentItems))
    if (mode === "replace") {
      tableWrapEl?.scrollTo({ top: 0, left: 0, behavior: "auto" })
    } else {
      tableWrapEl?.scrollTo({ top: previousScrollTop, left: 0, behavior: "auto" })
    }

    if (viewMode === "list") {
      updateListMeta()
    }

    hasMore =
      page < totalPages &&
      currentItems.length < data.total &&
      newItems.length > 0
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    metaEl.textContent = "Error loading events. " + message
    console.error("❌ Failed to load events:", error)
    if (mode === "replace") {
      // Replace the empty table with an explicit error + retry affordance;
      // a failed "append" keeps the rows already loaded.
      currentItems = []
      hasMore = false
      renderErrorState(message)
    }
  } finally {
    isLoading = false
    updateLoadMoreUi()
  }
}

/**
 * Re-query after a filter change: reset list pagination and invalidate the
 * map's all-events cache (refetching it immediately if the map is visible).
 */
function applyFiltersChanged(): void {
  page = 1
  mapItems = null
  load("replace")
  if (viewMode === "map") {
    loadMapEvents()
  }
}

// "Earlier today" follows the clock. When a tab that was left open comes
// back into view, regroup if more events have moved into it since.
document.addEventListener("visibilitychange", () => {
  if (
    document.visibilityState !== "visible" ||
    isLoading ||
    currentItems.length === 0 ||
    findEarlierToday(currentItems).length === renderedEarlierCount
  ) {
    return
  }
  const scrollTop = tableWrapEl?.scrollTop ?? 0
  renderRows(sortItemsByCategoryWithinDay(currentItems))
  tableWrapEl?.scrollTo({ top: scrollTop, left: 0, behavior: "auto" })
})

loadMoreBtn.addEventListener("click", () => {
  if (!hasMore) {
    return
  }
  page += 1
  load("append")
})

searchBtn.addEventListener("click", () => {
  query = searchInput.value.trim()
  syncFiltersToggleButtonState()
  applyFiltersChanged()
})

clearBtn.addEventListener("click", () => {
  searchInput.value = ""
  query = ""
  categoryFilter = ""
  categoryFilterEl.value = ""
  syncFiltersToggleButtonState()
  applyFiltersChanged()
})

searchInput.addEventListener("keydown", (event: KeyboardEvent) => {
  if (event.key === "Enter") {
    searchBtn.click()
  }
})

dateSortHeaderEl.tabIndex = 0
dateSortHeaderEl.setAttribute("role", "button")
dateSortHeaderEl.setAttribute("aria-label", "Toggle time sort direction")
dateSortHeaderEl.addEventListener("click", () => {
  toggleTimeSort()
})
dateSortHeaderEl.addEventListener("keydown", (event: KeyboardEvent) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault()
    toggleTimeSort()
  }
})

categorySortHeaderEl.addEventListener("click", () => {
  toggleCategorySortWithinDay()
})

mobileCategorySortBtnEl?.addEventListener("click", () => {
  toggleCategorySortWithinDay()
})

categorySortHeaderEl.tabIndex = 0
categorySortHeaderEl.setAttribute("role", "button")
categorySortHeaderEl.setAttribute(
  "aria-label",
  "Toggle category sorting within each day",
)
categorySortHeaderEl.addEventListener("keydown", (event: KeyboardEvent) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault()
    toggleCategorySortWithinDay()
  }
})

const presetBtns = document.querySelectorAll<HTMLButtonElement>(
  ".preset-btn[data-preset]",
)

function setDatePreset(preset: string): void {
  datePreset = preset
  syncFiltersToggleButtonState()
  presetBtns.forEach((btn) => {
    btn.setAttribute(
      "aria-pressed",
      btn.dataset.preset === preset ? "true" : "false",
    )
  })
  applyFiltersChanged()
}

presetBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    setDatePreset(btn.dataset.preset ?? "all")
  })
})

categoryFilterEl.addEventListener("change", () => {
  categoryFilter = categoryFilterEl.value
  syncFiltersToggleButtonState()
  applyFiltersChanged()
})

showSportsToggleEl.checked = showSports
showSportsToggleEl.addEventListener("change", () => {
  showSports = showSportsToggleEl.checked
  localStorage.setItem(showSportsStorageKey, showSports ? "1" : "0")
  applyFiltersChanged()
})

showCampusToggleEl.checked = showCampus
showCampusToggleEl.addEventListener("change", () => {
  showCampus = showCampusToggleEl.checked
  localStorage.setItem(showCampusStorageKey, showCampus ? "1" : "0")
  applyFiltersChanged()
})

showRepeatsToggleEl.checked = showRepeats
showRepeatsToggleEl.addEventListener("change", () => {
  showRepeats = showRepeatsToggleEl.checked
  localStorage.setItem(showRepeatsStorageKey, showRepeats ? "1" : "0")
  applyFiltersChanged()
})

async function populateCategoryFilter(): Promise<void> {
  try {
    const res = await fetch("/api/categories")
    if (!res.ok) return
    const data = (await res.json()) as { categories: string[] }
    for (const cat of data.categories) {
      const opt = document.createElement("option")
      opt.value = cat
      // Keep raw value for filtering (matches DB), but decode for display.
      opt.textContent = decode(cat)
      categoryFilterEl.appendChild(opt)
    }
  } catch {
    // non-critical; filter just stays as "All categories"
  }
}

viewToggleBtn.addEventListener("click", () => {
  setViewMode(viewMode === "list" ? "map" : "list")
})

updateCategorySortHeader()
updateDateSortHeader()

populateCategoryFilter()
load("replace")
