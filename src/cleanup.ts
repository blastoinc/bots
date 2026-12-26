import { decide } from "./blasto-runtime.ts"

type Team = { bots?: { routing?: unknown }[] }

const marker = "database/retired-cleanup"
const cleaned = new WeakSet<object>()

/** Removes retired routing from a stored team when the Blasto rule says so. Returns the same team otherwise. */
export function withoutRouting<T extends Team>(key: string, team: T): T {
  const routing = team?.bots?.some(bot => bot && "routing" in bot) ? "yes" : "no"
  if (decide("strip-routing", [key, routing]) !== "yes") return team
  return { ...team, bots: team.bots!.map(({ routing: _, ...bot }) => bot) }
}

/** Deletes retired feature records so leftover installs match a clean slate. */
export function cleanupRemoved(db: SyncKvStorage, force = false) {
  if (!force && (cleaned.has(db) || db.get(marker))) return
  for (const [key] of Array.from(db.list({ prefix: "" }))) {
    if (decide("retired-key", [key]) === "yes") db.delete(key)
  }
  for (const [key, team] of Array.from(db.list<Team>({ prefix: "" }))) {
    const clean = withoutRouting(key, team)
    if (clean !== team) db.put(key, clean)
  }
  cleaned.add(db)
  if (force) db.put(marker, true)
}
