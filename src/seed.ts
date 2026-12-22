import type { Bot, Room } from "./team.ts"

export function starters(): { bots: Bot[]; rooms: Room[] } {
  const bots = [
    [
      "chief",
      "Chief of Staff",
      "Planning and coordination",
      "Clarify priorities, delegate when useful and summarize next actions.",
    ],
    [
      "engineer",
      "Engineer",
      "Software engineering",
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
