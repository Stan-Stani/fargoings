import assert from "node:assert/strict"
import { test } from "node:test"
import { findMultiVenueGroups } from "../src/web/title-groups"

const row = (title: string, location: string | null, date = "2026-12-07") => ({
  title,
  location,
  date,
})

test("one program at several branches groups into one", () => {
  const groups = findMultiVenueGroups([
    row("Teen Take and Make Clay Critter", "Main Library, 101 4th St N"),
    row("Teen Take and Make Clay Critter", "Carlson Library, 2801 32nd Ave S"),
    row("Community Game Night", "Northport Library, 2714 N Broadway"),
    row("teen take and make  clay critter", "Northport Library, 2714 N Broadway"),
  ])
  assert.equal(groups.size, 1)
  assert.equal([...groups.values()][0].length, 3)
})

test("repeats at one venue, or on other days, are left alone", () => {
  const groups = findMultiVenueGroups([
    row("Storytime", "Main Library"),
    row("Storytime", "Main Library"),
    row("Trivia", "Bar A", "2026-12-07"),
    row("Trivia", "Bar B", "2026-12-08"),
  ])
  assert.equal(groups.size, 0)
})
