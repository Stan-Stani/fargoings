import assert from "node:assert/strict"
import { test } from "node:test"
import { cityClock, isEarlierToday } from "../src/web/earlier-today"

const onePm = { date: "2026-12-03", minutes: 13 * 60 }
const event = (overrides: Partial<Parameters<typeof isEarlierToday>[0]> = {}) => ({
  date: "2026-12-03",
  startTime: "09:30:00",
  endDate: "2026-12-03",
  ongoingThrough: null,
  recurringCadence: null,
  ...overrides,
})

test("a morning event is earlier by early afternoon", () => {
  assert.equal(isEarlierToday(event(), onePm), true)
})

test("an event inside the two-hour grace period is not earlier yet", () => {
  assert.equal(isEarlierToday(event({ startTime: "11:01:00" }), onePm), false)
  assert.equal(isEarlierToday(event({ startTime: "11:00:00" }), onePm), true)
})

test("an event later today, or on another day, is never earlier", () => {
  assert.equal(isEarlierToday(event({ startTime: "19:00:00" }), onePm), false)
  assert.equal(isEarlierToday(event({ date: "2026-12-04" }), onePm), false)
})

test("an event with no start time is never earlier", () => {
  assert.equal(isEarlierToday(event({ startTime: null }), onePm), false)
  assert.equal(isEarlierToday(event({ startTime: "TBA" }), onePm), false)
})

test("a multi-day run stays in the list whatever its start time", () => {
  assert.equal(
    isEarlierToday(event({ ongoingThrough: "2026-12-05" }), onePm),
    false,
  )
  assert.equal(isEarlierToday(event({ recurringCadence: "daily" }), onePm), false)
  assert.equal(isEarlierToday(event({ endDate: "2026-12-04" }), onePm), false)
})

test("a weekly series' occurrence today can be earlier", () => {
  assert.equal(isEarlierToday(event({ recurringCadence: "weekly" }), onePm), true)
})

test("cityClock reads the city's wall clock, not UTC", () => {
  // 03:30 UTC on Dec 4 is 9:30 PM on Dec 3 in Fargo.
  const clock = cityClock("America/Chicago", new Date("2026-12-04T03:30:00Z"))
  assert.deepEqual(clock, { date: "2026-12-03", minutes: 21 * 60 + 30 })
})

test("cityClock reports midnight as minute zero", () => {
  const clock = cityClock("America/Chicago", new Date("2026-12-04T06:00:00Z"))
  assert.deepEqual(clock, { date: "2026-12-04", minutes: 0 })
})
