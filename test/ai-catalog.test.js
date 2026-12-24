import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const {
  LiveCatalog, coreCatalog, migrateModel, modelChoices, modelName, savedSpeedMode, speedMode, usable, voiceCatalog,
} = await import("../src/models.ts")

test("the built-in picker lists all current chat families and separates speed modes from model tiers", () => {
  const choices = modelChoices()
  assert.deepEqual(choices.map(m => m.model), [
    "auto", "gpt-6-luna", "gpt-6.2-sol", "gpt-6.3-astra",
    "claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-5", "claude-opus-5-6",
    "grok-4.20-0309-non-reasoning", "grok-4.20-0309-reasoning", "grok-4.3", "grok-4.7",
    "gemini-3.5-flash-lite", "gemini-4-neon", "gemini-4-carbon", "gemini-4-fable",
  ])
  for (const m of choices) {
    assert.equal(migrateModel(m.model), m.model)
    assert.equal(m.speed_mode, "standard")
    assert.deepEqual(m.speed_modes, ["standard", "fast", "speed"])
    assert.equal(m.online, null)
  }
  assert.deepEqual(choices.slice(1, 4).map(m => [m.name, m.speed]), [
    ["Luna", "fast"], ["Sol", "standard"], ["Astra", "deep"],
  ])
  assert.equal(choices.at(-1).family, "Gemini")
  assert.equal(choices.at(-1).name, "Fable")
  assert.equal(choices.find(m => m.model.endsWith("-non-reasoning")).speed, "fast")
  assert.equal(speedMode(undefined), "standard")
  for (const mode of ["standard", "fast", "speed"]) assert.equal(speedMode(mode), mode)
  for (const value of ["deep", "fastest", 1, false]) {
    assert.throws(() => speedMode(value))
    assert.equal(savedSpeedMode(value), "standard")
  }
})

test("known chat aliases migrate idempotently while auto, custom models and voice IDs stay intact", () => {
  const migrations = {
    "gpt-6-luna": ["gpt-4o-mini", "gpt-4.1-nano", "gpt-5-mini", "codex-mini-latest"],
    "gpt-6.2-sol": ["gpt-4o", "gpt-4.1", "gpt-5", "gpt-5.3", "gpt-5.4-2026-05-12"],
    "gpt-6.3-astra": ["codex", "gpt-5-codex", "gpt-5.2-codex", "gpt-5.4-pro"],
    "claude-opus-5-6": ["opus", "claude-opus-4", "claude-opus-4.5", "claude-opus-4-6"],
    "claude-sonnet-5-6": ["sonnet", "claude-3-5-sonnet-latest", "claude-3-7-sonnet-20250219", "claude-sonnet-4"],
    "claude-haiku-5-5": ["haiku", "claude-3-5-haiku", "claude-haiku-4-5"],
    "grok-4.7": ["grok-2", "grok-3", "grok-4", "grok-4.1"],
    "gemini-3.5-flash-lite": ["gemini-2.0-flash-lite", "gemini-2.5-flash-lite"],
    "gemini-4-neon": ["gemini-1.5-flash", "gemini-2.0-flash-001", "gemini-2.5-flash"],
    "gemini-4-fable": ["gemini-1.5-pro", "gemini-2.0-pro", "gemini-2.5-pro"],
    "openai/gpt-6-luna": ["openai/gpt-4o-mini"],
  }
  for (const [target, aliases] of Object.entries(migrations)) {
    for (const alias of aliases) assert.equal(modelName(alias), target, alias)
    assert.equal(migrateModel(target), target)
  }
  for (const id of ["", "auto", "shared/opus", "gpt-5-custom", "tenant/gpt-5", "constructor", ...voiceCatalog().map(m => m.model)])
    assert.equal(migrateModel(id), id)
  assert.equal(modelName(""), "auto")
})

test("provider and model status override legacy connected flags and only online allowed models can route", () => {
  const catalog = coreCatalog({
    auto_model_selection: false,
    model_aliases: { "gpt-5": "gpt-6.3-astra", auto: "gpt-6-luna", bad: "not valid" },
    providers: [
      { provider: "codex", connected: true, online: false, default_model: "gpt-5",
        speed_mode: "fast", speed_modes: ["standard", "fast"], models: [{ model: "gpt-5", tiers: ["high"] }] },
      { provider: "openai", connected: true, status: "online", models: [
        { model: "gpt-6.3-astra", speed_mode: "speed", speed_modes: ["speed"], speed: "deep" },
        { model: "gpt-6.2-sol", status: "offline" }, { model: "gpt-6-luna", allowed: false },
      ] },
    ],
  })
  assert.equal(catalog.auto_model_selection, false)
  assert.equal(modelName("auto", catalog.model_aliases), "auto")
  assert.equal(modelName("bad", catalog.model_aliases), "bad")
  assert.equal(catalog.providers[0].default_model, "gpt-6.3-astra")
  assert.equal(catalog.providers[0].status, "offline")
  assert.equal(catalog.models[0].speed_mode, "fast")
  assert.deepEqual(catalog.models[0].speed_modes, ["standard", "fast"])
  assert.deepEqual(catalog.models.map(usable), [false, true, false, false])
  assert.deepEqual(modelChoices(catalog).map(m => [m.model, m.provider, m.status, m.speed_mode]), [
    ["auto", null, null, "standard"], ["gpt-6.3-astra", "openai", "online", "speed"],
    ["gpt-6.2-sol", "openai", "offline", "standard"],
  ])
})

test("legacy config with no worker exposes configured models as offline and omits private config", () => {
  const catalog = coreCatalog({ config: { providers: {
    codex: {},
    custom: { model: "my-model", options: { api_key: "private-value", tier_models: { high: "my-big-model" } } },
  } } })
  assert.doesNotMatch(JSON.stringify(catalog), /private-value|api_key|options/)
  assert.ok(catalog.providers.every(p => p.online === false && p.status === "offline"))
  const choices = modelChoices(catalog)
  assert.deepEqual(choices.map(m => m.model), [
    "auto", "gpt-6-luna", "gpt-6.2-sol", "gpt-6.3-astra", "my-big-model", "my-model",
  ])
  assert.ok(choices.slice(1).every(m => !usable(m) && m.status === "offline"))
  assert.deepEqual(modelChoices(coreCatalog({ providers: [] })), modelChoices())
})

test("aliased models combine tiers without re-enabling a denied model", () => {
  const catalog = coreCatalog({ providers: [{
    provider: "codex", connected: true, default_model: "gpt-5",
    models: [
      { model: "gpt-5", tiers: ["medium"] },
      { model: "gpt-6.2-sol", tiers: ["high"], allowed: false },
    ],
  }] })
  assert.equal(catalog.models.length, 1)
  assert.deepEqual(catalog.models[0].tiers, ["medium", "high"])
  assert.equal(usable(catalog.models[0]), false)
  assert.deepEqual(modelChoices(catalog, ["gpt-5"]).map(m => m.model), ["auto"])
})

test("empty worker lists fall back to configured providers while preserving the Core router preference", async () => {
  const core_binding = { async fetch(req) {
    if (new URL(req.url).pathname === "/api/ai/models")
      return Response.json({ providers: [], auto_model_selection: false, speed_modes: ["standard", "fast"],
        model_aliases: { "grok-3": "grok-4.3" } })
    return Response.json({ config: { providers: { grok: { model: "grok-3" } } } })
  } }
  const live = await new LiveCatalog().read({ core_url: "https://core.test", core_token: "test-token", core_binding })
  assert.equal(live.auto_model_selection, false)
  assert.deepEqual(modelChoices(live)[0].speed_modes, ["standard", "fast"])
  assert.deepEqual(live.models.map(m => [m.model, m.status, m.speed_modes]), [["grok-4.3", "offline", ["standard", "fast"]]])
})

test("live catalog prefers the scoped models route and falls back to scoped config on older Core", async () => {
  const calls = []
  const core_binding = { async fetch(req) {
    const path = new URL(req.url).pathname
    const user = req.headers.get("X-Blasto-User-Id")
    calls.push([req.method, path, user])
    if (path === "/api/ai/models") return user === "first"
      ? Response.json({ providers: [{ provider: "openai", online: true, models: [{ model: "gpt-6-luna" }] }] })
      : new Response(null, { status: 404 })
    return Response.json({ model_catalog: [{ provider: "second-provider", connected: false, default_model: "offline-model" }] })
  } }
  const settings = { core_url: "https://core.test", core_token: "test-token", core_user_id: "first", core_binding }
  const cache = new LiveCatalog()
  const first = await cache.read(settings)
  assert.equal(first.models[0].online, true)
  assert.equal(await cache.read(settings), first)
  const second = await cache.read({ ...settings, core_user_id: "second" })
  assert.equal(cache.peek(settings), undefined)
  assert.deepEqual(second.models.map(m => [m.model, m.status]), [["offline-model", "offline"]])
  assert.deepEqual(calls, [
    ["GET", "/api/ai/models", "first"], ["GET", "/api/ai/models", "second"], ["GET", "/api/config", "second"],
  ])
})
