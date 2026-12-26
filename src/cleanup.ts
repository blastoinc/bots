type Team = { bots?: { routing?: unknown }[] }

const drop = (key: string) =>
  key === "system_context" || key.endsWith("/system_context") ||
  key === "storage/config" || key.endsWith("/storage/config") ||
  key === "chat_send_mode" || key.endsWith("/chat_send_mode") ||
  key === "connector" || key.endsWith("/connector") ||
  /(^|\/)(worksheet|remote|remote-alias|login|frame)\//.test(key)

/** Deletes retired feature records so leftover installs match a clean slate. */
export function cleanupRemoved(db: SyncKvStorage) {
  for (const [key] of Array.from(db.list({ prefix: "" }))) {
    if (drop(key)) db.delete(key)
  }
  for (const [key, team] of Array.from(db.list<Team>({ prefix: "" }))) {
    if (key !== "team" && !key.endsWith("/team")) continue
    if (!team?.bots?.some(bot => bot && "routing" in bot)) continue
    db.put(key, { ...team, bots: team.bots.map(({ routing: _, ...bot }) => bot) })
  }
}
