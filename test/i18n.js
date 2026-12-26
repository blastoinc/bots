import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { register } from "node:module"

register("../scripts/loader.mjs", import.meta.url)
const { catalogs, translator, localize } = await import("../src/i18n/messages.ts")
const { normalizeLanguage, languageFromAcceptLanguage } = await import("../src/i18n/languages.ts")
const { localeFor, atTimeWord } = await import("../src/i18n/locale-format.ts")
const { formatDate, formatTime, formatDateTime, formatRelativeTime } = await import("../src/i18n/datetime.ts")
const { html, loginPage } = await import("../src/ui.ts")
const { App } = await import("../src/app.ts")
const { gate } = await import("../src/auth.ts")

const sources = readdirSync("src", { recursive: true }).filter(file => /\.[jt]sx?$/.test(file))
const read = file => readFileSync("src/" + file, "utf8")

test("catalogs have identical nonempty keys and placeholders", () => {
  const { en, es } = catalogs
  const slots = value => (value.match(/\{\{[\w.-]+\}\}|\{[\w.-]+\}/g) ?? []).sort()
  assert.deepEqual(Object.keys(en).sort(), Object.keys(es).sort())
  for (const key of Object.keys(en)) {
    assert.ok(en[key].trim() && es[key].trim(), key)
    assert.deepEqual(slots(en[key]), slots(es[key]), key)
  }
  assert.equal(translator("es")("direct", { name: "Ada" }), "Enviar mensaje a Ada")
})

test("Spanish UI and Help use formal usted and no prose em dashes", () => {
  const informal = [
    "tú|tu|tus|ti|te|contigo|tuy[oa]s?|puedes|quieres|tienes|decides|necesitas|debes|sabes|haces",
    "eliges|cambias|digas|puedas|quieras|tengas|hagas|necesites|incluyas|pegues|compartas|suscribes",
    "inténtalo|pruébalo|cópiala|mantén|haz|pon|ayudarte|enviarte",
  ].join("|")
  // Require a likely object for commands that are also common nouns.
  const commands = [
    "empieza|crea|elige|configura|contacta|instala|abre|selecciona|escribe|revisa|guarda|pulsa|usa",
    "vuelve|lee|descubre|conoce|conecta|activa|cambia|añade|agrega|envía|ejecuta|conserva|toma|observa",
    "espera|termina|ahorra|inicia|introduce|menciona|fija|recarga|busca|invita|vincula|investiga|deja",
    "comprueba|ajusta|asigna|edita|devuelve|genera|indica|oculta|pide|limita|dale|informa",
    String.raw`(?:prueba|descarga|consulta|copia)\s+(?:el|la|los|las|un|una|otro|otra|este|esta|su|sus|ahora|Blasto)`,
  ].join("|")
  // Restrict commands to instruction contexts so descriptions like "Blasto Core usa" pass.
  const start = String.raw`(?:^|[.!?¡¿:·,\n]|\s(?:y|e|o)\s+)(?:\s*(?:primero|luego)\s+)?\s*`
  const marker = new RegExp(String.raw`(?:(?<![\p{L}\p{N}_])(?:${informal})|${start}(?:${commands}))(?![\p{L}\p{N}_])`, "iu")
  function check(key, value) {
    const text = value.normalize("NFC").trim()
    const match = text.match(marker)
    if (match) assert.fail(key + " contains " + match[0].trim())
    if (!/^(?:\{\{?[\w.-]+\}\}?\s*·\s*)?\u2014$/u.test(text))
      assert.doesNotMatch(text, /\u2014/u, key)
  }

  // Frozen articles and fallback excerpts come from the same catalog.
  for (const [key, value] of Object.entries(catalogs.es)) check(key, value)
  for (const file of sources) {
    const src = read(file)
    for (const [, , value] of src.matchAll(/(?:["']es["']\s*\?|\bes\s*:)\s*(["'`])([\s\S]*?)\1/g)) check(file, value)
    for (const [, value] of src.matchAll(/<option lang="es"[^>]*>([^<]*)<\/option>/g)) check(file, value)
  }
})

test("literal t calls and dynamic UI keys resolve in both catalogs", () => {
  const keys = new Set(["bots", "rooms", "auto", "low", "medium", "high"])
  for (const file of sources)
    for (const [, key] of read(file).matchAll(/\bt\s*\(\s*["'`]([^"'`]+)["'`]/g)) keys.add(key)
  for (const catalog of Object.values(catalogs))
    for (const key of keys) assert.ok(Object.hasOwn(catalog, key), key)
})

test("AI routing and key controls have localized copy and formal Spanish instructions", () => {
  for (const key of ["aiOffline", "aiOnline", "autoRouter", "speedMode", "modeStandard", "modeFast", "modeSpeed",
    "tierDeep", "inheritSpeed", "speedDefault", "aiKeys", "aiPersonalOverride", "aiGlobalDefault", "aiNotConfigured",
    "aiClearGlobal", "aiClearUser", "aiKeyDenied", "aiKeysUnavailable", "aiKeyInvalid", "aiConfirmUser", "aiConfirmGlobal",
    "aiPersonalHelp", "aiGlobalHelp", "modelKeyChoice", "helpCoreBody"]) {
    assert.notEqual(catalogs.en[key], catalogs.es[key], key)
    for (const copy of Object.values(catalogs)) assert.doesNotMatch(copy[key], /\u2014/u, key)
  }
  assert.match(catalogs.es.aiPersonalHelp, /Su clave personal.*Elimínela/)
  assert.match(catalogs.es.aiConfirmUser, /¿Desea eliminar su clave personal/)
  assert.match(catalogs.es.modelKeyChoice, /abra Claves de proveedores de IA para administrar su clave/)
  for (const copy of Object.values(catalogs))
    assert.match(copy.helpCoreBody, /Luna.*Sol.*Astra.*Haiku 5\.5.*Sonnet 5\.6.*Opus 5\.5.*5\.6.*Grok.*4\.7.*Flash Lite.*Neon.*Carbon.*Fable/)
  assert.match(catalogs.es.helpCoreBody, /Deje el modelo del chat en Automática/)
  assert.match(catalogs.es.helpCoreBody, /Nunca pegue claves/)
})

test("UI has no fixed English clocks, date formatters or calendar lists", () => {
  for (const file of sources.filter(file => !file.startsWith("i18n/"))) {
    const src = read(file)
    assert.doesNotMatch(src, /(?:toLocale(?:Date|Time)?String|Intl\.DateTimeFormat)\s*\(\s*['"`]en(?:-US)?['"`]/i, file)
    assert.doesNotMatch(src, /['"`](?:Jan(?:uary)?|Sun(?:day)?|Mon(?:day)?)['"`]\s*,\s*['"`](?:Feb(?:ruary)?|Mon(?:day)?|Tue(?:sday)?)['"`]/i, file)
    assert.doesNotMatch(src, /['"`](?:AM|PM)['"`]/, file)
  }
})

test("BCP-47 primary language and weighted negotiation", () => {
  for (const tag of ["ES", "es-419", "es-MX"]) assert.equal(normalizeLanguage(tag), "es")
  assert.equal(normalizeLanguage("en-GB"), "en")
  assert.equal(normalizeLanguage("fr"), null)
  assert.equal(languageFromAcceptLanguage("fr, en;q=0.2, es-MX;q=0.8"), "es")
  assert.equal(languageFromAcceptLanguage("es;q=0.5,en;q=0.5"), "es")
  assert.equal(languageFromAcceptLanguage("es;q=0, en;q=bad, *"), null)
  assert.equal(localeFor("de"), "en-US")
})

test("localized calendar, clock, instant and relative time", () => {
  const instant = "2026-03-17T17:05:00Z"
  const options = { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }
  for (const [lang, locale] of [["en", "en-US"], ["es", "es-ES"]]) {
    assert.equal(localeFor(lang), locale)
    assert.equal(formatDateTime(instant, lang, options), new Intl.DateTimeFormat(locale, options).format(new Date(instant)))
  }
  assert.match(formatDate("2026-03-17", "en", "long"), /March 17, 2026/)
  assert.match(formatDate("2026-03-17", "es", "long"), /17 de marzo de 2026/)
  assert.match(formatTime("17:05", "en"), /5:05\s*PM/)
  assert.equal(formatTime("17:05", "es"), "17:05")
  assert.equal(atTimeWord("es"), "a las")
  assert.equal(formatRelativeTime(0, "es", 86400000), "ayer")
  assert.equal(formatRelativeTime(0, "en", 86400000), "yesterday")
  assert.equal(formatDateTime("invalid", "es"), "")
})

test("localized templates render valid inline scripts", () => {
  for (const lang of ["en", "es"]) {
    for (const page of [html(lang), loginPage(true, false, lang), loginPage(false, true, lang)]) {
      assert.ok(page.includes('<html lang="' + lang + '" dir="ltr">'))
      assert.match(page, /English[\s\S]*Español/)
      assert.doesNotMatch(page, /Agent Foreman|Foreman Team|blasto333/i)
      new Function(page.split("<script>").at(-1).split("</script>")[0])
    }
    assert.match(html(lang), /bindRepoPicker/)
    assert.match(html(lang), /vcs\/github\/repos/)
  }
})

test("Worker negotiates, persists either settings alias and preserves wire data", async () => {
  const data = new Map()
  const db = {
    get: key => structuredClone(data.get(key)),
    put: (key, value) => data.set(key, structuredClone(value)),
    list: ({ prefix, reverse }) => {
      const rows = [...data].filter(([key]) => key.startsWith(prefix)).sort()
      return reverse ? rows.reverse() : rows
    },
  }
  const request = (path, language, body, method = "PUT") => new Request("https://local/" + path, {
    headers: { "Accept-Language": language }, method: body ? method : "GET", body: JSON.stringify(body),
  })
  const api = async (...args) => (await new App(db, {}, async () => {}).fetch(request(...args))).json()
  const home = await gate(request("", "es-MX"), db)
  assert.match(await home.text(), /Crear propietario/)
  assert.equal((await api("api/state", "fr")).settings.locale, "en")
  const state = await api("api/state", "en;q=0.2,es")
  assert.equal(state.settings.locale, "es")
  assert.match(state.onboarding.messages[0].text, /bienvenida/)
  assert.equal(data.size, 0)
  await api("api/settings", "en", { preferred_language: "es-419" })
  await api("api/settings", "en", { max_hops: 3 })
  assert.equal((await api("api/state", "en")).settings.preferred_language, "es")
  assert.equal((await api("api/settings", "en", { locale: "fr" })).error, catalogs.es.invalidLanguage)
  const path = "api/threads/general/messages"
  await api(path, "en", { text: "Settings" }, "POST")
  const { messages } = await api(path, "en")
  assert.equal(messages[0].text, "Settings")
  assert.equal(messages[1].text, catalogs.es.offline)
  assert.ok(Number.isFinite(Date.parse(messages[0].created_at)))
  await api("api/settings", "es", { locale: "en-US" })
  assert.equal((await api(path, "es")).messages[1].text, catalogs.en.offline)
})

test("saved setup prompts and labels switch language without changing reply values", async () => {
  const { view, advance } = await import("../src/onboarding.ts")
  const setup = {
    step: "repo", revision: 1, providers: {},
    messages: [
      { sender: "Setup", text: "Welcome! What’s your Blasto Core URL?" },
      { sender: "Setup", text: "Happy to help! " + catalogs.en.askRepo },
    ],
  }
  const localized = view(setup, "es")
  assert.deepEqual(localized.messages.map(m => m.text), [catalogs.es.welcome, catalogs.es.askRepo])
  assert.deepEqual(localized.replies, ["Skip"])
  assert.deepEqual(localized.replyLabels, ["Omitir"])
  const next = await advance(setup, {}, { revision: 1, text: "Omitir" }, undefined, "es")
  assert.equal(next.step, "provider")
  assert.equal(view(next, "es").messages.at(-1).text, catalogs.es.askProvider)
  assert.equal(view(next, "en").messages.at(-1).text, catalogs.en.askProvider)
  const team = view({ ...setup, step: "team" }, "es")
  assert.deepEqual(team.replies, ["Finish", "Add provider"])
  assert.deepEqual(team.replyLabels, ["Finalizar", "Añadir proveedor"])
})

test("legacy Core job dumps become short notes in both languages", () => {
  const dump = "Blasto Core blocked exit code 1: {\"stderr\":\"worker failed\"}"
  assert.equal(localize(dump, "en"), catalogs.en.noteWorker)
  assert.equal(localize(dump, "es"), catalogs.es.noteWorker)
  assert.equal(localize("Blasto Core blocked Not logged in. OAuth token expired.", "en"), catalogs.en.noteAuth)
  assert.equal(localize("Blasto Core blocked Not logged in. OAuth token expired.", "es"), catalogs.es.noteAuth)
  assert.equal(localize(catalogs.en.trust_safety_blocked, "en"), catalogs.en.trust_safety_blocked)
  assert.equal(localize(catalogs.en.trust_safety_blocked, "es"), catalogs.es.trust_safety_blocked)
})
