import { decide } from "./blasto-runtime.ts"

type Team = { bots?: { routing?: unknown }[] }

const marker = "database/retired-cleanup"
const cleaned = new WeakSet<object>()

/** Deletes retired feature records so leftover installs match a clean slate. */
export function cleanupRemoved(db: SyncKvStorage, force = false) {
  if (!force && (cleaned.has(db) || db.get(marker))) return
  for (const [key] of Array.from(db.list({ prefix: "" }))) {
    if (decide("retired-key", [key]) === "yes") db.delete(key)
  }
  for (const [key, team] of Array.from(db.list<Team>({ prefix: "" }))) {
    const routing = team?.bots?.some(bot => bot && "routing" in bot) ? "yes" : "no"
    if (decide("strip-routing", [key, routing]) !== "yes") continue
    db.put(key, { ...team, bots: team.bots!.map(({ routing: _, ...bot }) => bot) })
  }
  cleaned.add(db)
  if (force) db.put(marker, true)
}
