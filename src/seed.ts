import { en } from "./i18n/messages.ts"
import type { Bot, Room } from "./team.ts"

export function starters(): { bots: Bot[]; rooms: Room[] } {
  const bots = [
    [
      "chief",
      "Chief of Staff",
      en.chiefRole,
      "Clarify priorities, delegate when useful and summarize next actions.",
    ],
    [
      "engineer",
      "Engineer",
      en.engineerRole,
      "Give practical technical guidance. Explain tradeoffs and how to verify changes.",
    ],
  ].map(([id, name, role, system_instructions]): Bot => ({
    id,
    name,
    role,
    system_instructions,
    files: [],
    routing: { difficulty: "auto" },
  }))
  return { bots, rooms: [{ id: "general", name: "#general", members: bots.map((b) => b.id) }] }
}
