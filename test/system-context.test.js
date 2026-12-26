import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { parseAnswer, decision } = await import("../src/answers.ts")
const thread = "threads/chief/messages"

function setup(env = {}) {
  const data = new Map()
  const db = {
    get: k => structuredClone(data.get(k)),
    put: (k, v) => data.set(k, structuredClone(v)),
    delete: k => data.delete(k),
    list: ({ prefix, reverse, limit }) => {
      const rows = [...data].filter(([k]) => k.startsWith(prefix)).sort()
      return structuredClone((reverse ? rows.reverse() : rows).slice(0, limit))
    },
  }
  const app = () => new App(db, env, async () => {})
  async function api(route = thread, method = "GET", body, status = 200) {
    const res = await app().fetch(new Request("https://local/api/" + route, { method, body: JSON.stringify(body) }))
    const value = await res.json()
    assert.equal(res.status, status, JSON.stringify(value))
    return value
  }
  return { api, db, alarm: () => app().alarm() }
}

test("retired context and worksheet routes are gone", async () => {
  const { api } = setup()
  await api("context/system", "GET", undefined, 404)
  await api("worksheets", "GET", undefined, 404)
  await api("storage/config", "GET", undefined, 404)
  await api("remote-sessions", "GET", undefined, 404)
})

test("alarm presents structured or plain human questions", async t => {
  const { api, alarm, db } = setup({ FOREMAN_URL: "https://core.test" })
  const question = { question: "Which?", input_type: "multiselect", options: [{ value: "a", label: "Alpha" }], default_value: ["a"], allow_custom: true }
  let current = question
  t.mock.method(globalThis, "fetch", async (_, init) => {
    if (!init.body) return Response.json({ status: "needs_human", human_question: current })
    return Response.json({ task_ids: ["job"] })
  })
  await api(thread, "POST", { text: "I prefer tea." })
  for (const q of [question, "Anything else?"]) {
    current = q
    await alarm()
    const work = db.get("work/chief")
    db.put("work/chief", { ...work, due: 0 })
    await alarm()
    const msg = (await api(thread)).messages.at(-1)
    assert.deepEqual(msg.human_question, q === question ? q : { question: q, input_type: "text" })
    const reply = await api(thread, "POST", { answer: { selected: ["a"], custom: "b", note: "today" } })
    assert.equal(reply.text, "a, b, today")
  }
  assert.equal(decision(parseAnswer(["a", "b"])), "a, b")
  assert.equal(decision(parseAnswer("plain")), "plain")
})

test("room turns retain each bot's question and original text", async t => {
  const { api, alarm, db } = setup({ FOREMAN_URL: "https://core.test" })
  let count = 0
  t.mock.method(globalThis, "fetch", async (url, init) => url.pathname === "/api/capabilities" ? Response.json({ capabilities: {} }) : init.body
    ? Response.json({ task_ids: ["job"] })
    : Response.json({ status: "needs_human", human_question: { question: "Question " + ++count, input_type: "select",
      options: [{ value: "yes", label: "Yes" }] } }))
  const room = "threads/general/messages"
  await api(room, "POST", { text: "Plan a launch" })
  for (let i = 0; i < 2; i++) {
    await alarm()
    db.put("work/general", { ...db.get("work/general"), due: 0 })
    await alarm()
  }
  const { messages } = await api(room)
  assert.deepEqual(messages.slice(1).map(m => m.human_question.question), ["Question 1", "Question 2"])
  assert.ok(messages.slice(1).every(m => m.text === m.human_question.question))
})
