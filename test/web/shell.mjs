import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
import { JSDOM, VirtualConsole } from "jsdom"
register("../../scripts/loader.mjs", import.meta.url)
const { html, loginPage, ssoPage, billingLocked } = await import("../../src/ui.ts")
const { kit } = await import("./kit.mjs")
const { App } = await import("../../src/app.ts")
const { catalogs } = await import("../../src/i18n/messages.ts")
const { en, es } = catalogs

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, message, tries = 100) {
  for (let i = 0; i < tries; i++) {
    const value = check()
    if (value) return value
    await wait(10)
  }
  assert.fail("Timed out: " + message)
}

function memory() {
  const data = new Map()
  return {
    get: key => structuredClone(data.get(key)),
    put: (key, value) => data.set(key, structuredClone(value)),
    delete: key => data.delete(key),
    list: ({ prefix = "", reverse } = {}) => {
      const rows = [...data].filter(([key]) => key.startsWith(prefix)).sort()
      return reverse ? rows.reverse() : rows
    },
  }
}

const appIds = ["command-center", "core", "vibe", "pulse", "bots", "admin"]

/** Opens a page against the real app, with a phone or desktop viewport. */
async function open(t, { page = html("en"), url = "https://bots.test/", phone = false, reply = () => undefined } = {}) {
  const app = new App(memory(), {}, async () => { throw Error("offline") })
  const calls = [], errors = []
  let closed = false
  const virtualConsole = new VirtualConsole()
  virtualConsole.on("jsdomError", error => { if (error.type !== "not implemented" && !/Not implemented|stylesheet/.test(error.message)) errors.push(error) })
  const dom = new JSDOM(page.replace(/<script src="\/blasto-ui\.js[^>]*><\/script>/, () => "<script>" + kit + "</script>")
    .replace(/<link rel="stylesheet"[^>]*>/, ""), {
    url, runScripts: "dangerously", pretendToBeVisual: true, virtualConsole,
    beforeParse(window) {
      const media = new Map()
      window.visits = []
      window.matchMedia = query => {
        if (!media.has(query)) {
          const list = { matches: query.includes("min-width") && !phone, addEventListener(type, fn) { if (type === "change") list.onchange = fn } }
          media.set(query, list)
        }
        return media.get(query)
      }
      window.ResizeObserver = class { observe() {} }
      window.structuredClone = structuredClone
      window.CSS = { escape: String }
      window.confirm = () => window.answer ?? true
      window.Element.prototype.scrollIntoView = () => {}
      // jsdom has no layout. Every shown element counts as visible.
      window.Element.prototype.getClientRects = function () { return this.isConnected && !this.closest("[hidden]") ? [{}] : [] }
      window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
      window.HTMLDialogElement.prototype.close = function () {
        if (!this.open) return
        this.open = false
        this.dispatchEvent(new window.Event("close"))
      }
      window.fetch = async (path, init = {}) => {
        const body = init.body instanceof window.FormData ? init.body : init.body ? JSON.parse(init.body) : undefined
        const call = { path, method: init.method || "GET", body }
        calls.push(call)
        const res = await reply(call) ?? await app.fetch(new Request(new URL(path, "https://bots.test"), { ...init, headers: { ...init.headers, "Accept-Language": "en" } }))
        // A closed page runs no more code, so neither the response nor its body arrives.
        const whileOpen = async value => { const result = await value; return closed ? new Promise(() => {}) : result }
        for (const read of ["json", "text", "blob", "arrayBuffer"]) {
          const original = res[read].bind(res)
          res[read] = () => whileOpen(original())
        }
        return whileOpen(res)
      }
    },
  })
  t.after(() => { closed = true; dom.window.close() })
  const { window } = dom, { document } = window
  const $ = id => document.getElementById(id)
  return { window, document, $, calls, errors, toasts: () => Array.from(document.querySelectorAll(".toast-message"), x => x.textContent) }
}
/** legacy shows the hidden workspace controls, as LEGACY_UI_ENABLED does. */
async function workspace(t, { legacy = false, ...options } = {}) {
  const page = await open(t, { page: html("en", {}, "", legacy), ...options })
  await until(() => page.$("newChat"), "sidebar")
  return page
}
/** Clicks through New chat to a new bot, the same way a person does. */
async function createBot({ $, document }, name) {
  $("newChat").click()
  $("pickNewBot").click()
  $("panel").querySelector("form").elements.name.value = name
  $("panel").querySelector(".primary").click()
  await until(() => $("nav").textContent.includes(name) && !$("composer").hidden, name)
  for (const dialog of document.querySelectorAll("dialog")) dialog.close()
}
/** What the page shows with styles applied to hidden features. */
const shown = element => !element.closest("[hidden]") && (element.ownerDocument.documentElement.hasAttribute("data-legacy-ui") || !element.closest("[data-hidden-feature]"))

test("the drawer opens from the menu or the bot name, locks scrolling and returns focus", async t => {
  const { $, document, window, errors } = await workspace(t, { phone: true })
  const sheet = $("navSheet"), menu = $("menu")
  assert.ok(sheet.contains($("nav")) && sheet.contains($("language")) && sheet.contains($("account")))
  assert.equal(sheet.hidden, true)
  for (const opener of [menu, $("botSwitch")]) {
    opener.focus()
    opener.click()
    assert.equal(sheet.hidden, false)
    assert.equal(opener.getAttribute("aria-expanded"), "true")
    assert.ok(document.documentElement.classList.contains("blasto-scroll-locked"))
    document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    assert.equal(sheet.hidden, true)
    assert.equal(document.activeElement, opener)
    assert.equal(document.documentElement.classList.contains("blasto-scroll-locked"), false)
  }
  menu.click()
  document.querySelector(".blasto-nav-backdrop").click()
  assert.equal(sheet.hidden, true)
  menu.click()
  $("newChat").click()
  assert.equal(sheet.hidden, true, "Choosing a page closes the drawer")
  assert.equal($("topTitle").textContent, en.newChat)
  menu.click()
  $("account").click()
  assert.equal(sheet.hidden, false, "The account menu opens inside the drawer")
  $("settings").click()
  assert.equal(sheet.hidden, true)
  assert.ok($("modal").open && $("settingsHome"))
  assert.deepEqual(errors, [])
})

test("the phone menu is first in the top bar and its drawer opens the other apps", async t => {
  const { $, document, window } = await workspace(t, { phone: true })
  const header = document.querySelector("header.blasto-topbar")
  assert.equal(header.firstElementChild, $("menu"))
  assert.deepEqual(Array.from(header.querySelectorAll("button,select,a")).filter(x => shown(x) && !x.closest("#appSwitch")),
    [$("menu"), header.querySelector(".blasto-topbar-brand"), $("botSwitch"), $("newChatTop"), $("logout")])
  $("menu").click()
  const apps = Array.from($("sheetApps").querySelectorAll("a"))
  assert.deepEqual(apps.map(app => app.dataset.blastoApp), appIds)
  assert.equal(apps[4].getAttribute("aria-current"), "page")
  apps[2].click()
  assert.deepEqual(window.visits, ["https://vibe.blasto.dev/"], "Closing the drawer keeps the navigation")
  assert.equal($("navSheet").hidden, true)
  $("newChatTop").click()
  assert.equal($("log").querySelector("h2").textContent, en.chooseBot)
})

test("wide screens keep the sidebar in the page and remember when it is collapsed", async t => {
  const { $, document, window } = await workspace(t)
  const root = document.documentElement, toggle = $("sidebarToggle")
  assert.equal($("navSheet").hidden, false)
  assert.equal($("navSheet").hasAttribute("role"), false)
  assert.equal($("botSwitch").disabled, true)
  assert.equal($("headerActions").parentElement.className, "blasto-topbar-nav")
  toggle.click()
  assert.equal(root.dataset.sidebar, "collapsed")
  assert.equal(toggle.getAttribute("aria-expanded"), "false")
  assert.equal(window.localStorage.getItem("blasto.bots.sidebar"), "collapsed")
  toggle.click()
  assert.equal(root.hasAttribute("data-sidebar"), false)
  assert.equal(toggle.getAttribute("aria-expanded"), "true")
  assert.equal(window.localStorage.getItem("blasto.bots.sidebar"), "open")
})

test("New chat offers every bot, and recent chats keep IDs only", async t => {
  const page = await workspace(t)
  const { $, window, errors } = page
  await createBot(page, "Ada")
  await createBot(page, "Bea")
  $("draft").value = "A private draft"
  $("newChat").click()
  const picks = Array.from($("log").querySelectorAll("[data-pick]"))
  const ada = picks.find(b => b.textContent === "Ada")
  assert.ok(ada && picks.some(b => b.textContent === "Bea"))
  assert.equal($("composer").hidden, true)
  ada.click()
  await until(() => $("topTitle").textContent === "Ada" && !$("composer").hidden, "chat with Ada")
  await until(() => $("log").textContent.includes(en.greeting), "greeting")
  assert.equal($("draft").value, "")
  assert.ok($("navList").textContent.includes(en.recents))
  const key = Object.keys(window.localStorage).find(k => k.startsWith("blasto.bots.recents."))
  const saved = window.localStorage.getItem(key)
  assert.equal(JSON.parse(saved)[0], ada.dataset.pick)
  assert.doesNotMatch(saved, /Ada|Bea|draft/)
  assert.deepEqual(errors, [])
})

test("only chat controls show by default, and the flag or ?legacy_ui=1 brings the rest back", async t => {
  const page = await workspace(t)
  await createBot(page, "Ada")
  const { $, window, document } = page
  await until(() => !$("vibe").hidden, "loaded chat")
  for (const id of ["helpOpen", "language", "settingsGear", "titleRow", "liveBrowser", "edit", "vibe", "pick", "createVibe",
    "speedMode", "contextMeter", "voice", "voiceBar", "workspace", "settingsNav", "schedules", "aiKeys", "systemContext", "plans",
    "vibeActivity", "openRemote", "workers", "health", "vcs", "security", "waitlist", "walk", "licenseNav", "trustOpen"]) {
    assert.ok($(id), id + " stays in the page")
    assert.equal(shown($(id)), false, id)
  }
  for (const selector of ['[data-open="setup"]', "[data-filter]", "[data-pin]", ".nav-item small", "header [data-blasto-theme-control]"])
    for (const element of document.querySelectorAll(selector)) assert.equal(shown(element), false, selector)
  for (const badge of $("nav").querySelectorAll(".badge")) assert.equal(shown(badge), false, "badge")
  for (const id of ["logout", "newChat", "navSearch", "account", "draft", "attach", "model", "send"]) assert.equal(shown($(id)), true, id)
  assert.equal(shown($("appSwitch").querySelector("button")), true)
  assert.equal($("appMenu").hidden, true)

  const draw = m => {
    const box = document.createElement("div")
    box.innerHTML = window.bubble({ id: "m", sender: "Ada", sender_type: "bot", text: "Done", created_at: Date.now(), ...m })
    document.body.append(box)
    return box
  }
  const plain = draw({ meta: { model: "claude-opus-5-6", provider: "claude", speed: "standard" } })
  for (const element of plain.querySelectorAll("small,.tech,.reply")) assert.equal(shown(element), false)
  assert.equal(plain.querySelector(".who").classList.contains("shown"), false)
  assert.equal(shown(draw({ reply_count: 2 }).querySelector(".reply")), true, "A message with replies keeps its thread link")
  assert.equal(draw({ to: "Bea" }).querySelector(".who").classList.contains("shown"), true, "A handoff says who is speaking")

  const css = html("en")
  assert.match(css, /:root:not\(\[data-legacy-ui\]\) \[data-hidden-feature\]\{display:none!important\}/)
  assert.match(css, /<html lang="en" dir="ltr">/)
  assert.match(html("en", {}, "", true), /<html lang="en" dir="ltr" data-legacy-ui>/)
  const legacy = await workspace(t, { page: css, url: "https://bots.test/?legacy_ui=1" })
  assert.ok(legacy.document.documentElement.hasAttribute("data-legacy-ui"))
  legacy.$("settings").click()
  assert.equal(legacy.$("settingsNav").hidden, false)
  assert.equal(shown(legacy.$("security")), true)
})

test("Settings shows appearance, language, sending, Memory and account, and signs out", async t => {
  const { $, document, calls, window, errors } = await workspace(t)
  $("account").click()
  assert.equal($("account").getAttribute("aria-expanded"), "true")
  $("settings").click()
  assert.equal($("accountMenu").hidden, true)
  const home = $("settingsHome"), rows = Array.from(home.children)
  assert.ok($("modal").open && $("modal").contains(home))
  assert.equal(rows.length, 5)
  rows.forEach((row, i) => assert.ok(row.textContent.startsWith([en.appearance, en.language, en.sendModeLabel, en.memory, en.accountName][i])))
  assert.deepEqual(Array.from(home.querySelectorAll("[data-blasto-theme-value]"), b => b.dataset.blastoThemeValue).sort(), ["dark", "light", "system"])
  const language = $("prefLanguage")
  language.value = "es"
  language.dispatchEvent(new window.Event("change"))
  await until(() => document.documentElement.lang === "es" && $("settingsHome")?.textContent.includes(es.appearance), "Spanish")
  assert.deepEqual(calls.find(c => c.path === "/api/settings" && c.method === "PUT").body, { preferred_language: "es" })
  assert.equal($("newChat").textContent, es.newChat)
  assert.equal($("signOutLabel").textContent, es.logout)
  $("settingsSignOut").click()
  await until(() => calls.some(c => c.path === "/api/logout" && c.method === "POST"), "sign out")
  assert.deepEqual(errors, [])
})

const memoryPath = "/api/context/system"
const memoryButton = (parent, label) => Array.from(parent.querySelectorAll("button")).find(b => b.textContent === label)
async function openMemory(t, options = {}) {
  const page = await workspace(t, options)
  page.$("settings").click()
  page.$("memoryOpen").click()
  await until(() => page.$("memoryRows"), "Memory")
  return page
}
async function expandMemory($) {
  const advanced = $("memoryAdvanced")
  assert.equal(advanced.open, false)
  advanced.open = true
  await until(() => advanced.contains($("memoryRows")), "advanced memory rows")
}

test("Memory starts with one personal list, quick add, inline edits and confirmed deletion and clear", async t => {
  const { $, calls, errors } = await openMemory(t, { phone: true })
  assert.equal($("memory").querySelector('[role="tab"]'), null)
  assert.equal($("memoryAdd").querySelectorAll("input").length, 1)
  assert.equal($("memoryAdd").querySelector("select"), null)
  assert.equal($("memoryRows").textContent, en.memoryEmpty)
  assert.ok($("memoryFooter").contains($("memoryImport")) && $("memoryFooter").contains($("memoryClear")))
  for (const id of ["memorySearch", "memoryFilters", "memoryGroup", "memoryForgotten", "memoryPeers", "memoryExport", "memorySync"])
    assert.ok(!$("memoryAdvanced").open && $("memoryAdvanced").contains($(id)), id)
  $("memoryLearn").click()
  await until(() => $("memoryLearn")?.getAttribute("aria-checked") === "false", "auto-learn off")
  $("memoryAdd").elements.content.value = "<tag> Loose leaf"
  $("memoryAdd").querySelector("button").click()
  await until(() => $("memoryRows")?.textContent.includes("<tag>"), "personal memory")
  assert.deepEqual(calls.find(x => x.path === memoryPath + "/learn").body,
    { scope: "user", explicit: true, entry: { category: "preference", content: "<tag> Loose leaf" } })
  assert.equal($("memoryRows").querySelector("tag, form, [aria-pressed]"), null)
  memoryButton($("memoryRows"), en.memoryEdit).click()
  const editor = $("memoryRows").querySelector("form")
  editor.elements.content.value = "Tea"
  editor.elements.category.value = "interest"
  memoryButton(editor, en.save).click()
  await until(() => $("memoryRows")?.textContent.includes("Tea"), "edited entry")
  assert.deepEqual(calls.find(x => x.method === "PATCH").body, { content: "Tea", category: "interest" })
  memoryButton($("memoryRows"), en.delete).click()
  assert.ok($("memoryDialog").open && $("memoryDialog").textContent.includes(en.memoryForget))
  $("memoryCancel").click()
  assert.equal(calls.some(x => x.method === "DELETE"), false)
  memoryButton($("memoryRows"), en.delete).click()
  $("memoryConfirm").click()
  await until(() => $("memoryRows")?.textContent === en.memoryEmpty, "forgotten entry")
  await expandMemory($)
  $("memoryForgotten").click()
  memoryButton($("memoryRows"), en.memoryRestore).click()
  await until(() => $("memoryRows") && memoryButton($("memoryRows"), en.pin), "restored entry")
  assert.deepEqual(calls.filter(x => x.method === "PATCH").at(-1).body, { active: true })
  memoryButton($("memoryRows"), en.pin).click()
  await until(() => $("memoryRows") && memoryButton($("memoryRows"), en.unpin), "pinned entry")
  $("memoryClear").click()
  assert.match($("memoryDialog").textContent, /1 personal/)
  $("memoryStop").click()
  $("memoryConfirm").click()
  await until(() => $("memoryRows") && !$("memoryDialog"), "cleared")
  assert.deepEqual(calls.find(x => x.path === memoryPath + "/clear").body, { scope: "user", confirm: "CLEAR", disable_auto_learn: true })
  assert.deepEqual(errors, [])
})

test("Memory filters a long list by text, app and category, with pinned entries first and optional grouping", async t => {
  const entries = Array.from({ length: 9 }, (_, i) => ({ content: "Entry " + i, category: i === 0 ? "background" : "goal",
    pinned: i === 7, source_service: i === 3 ? "command-center-mobile" : "vibe", active: true }))
  const { $, window } = await openMemory(t, { reply: ({ path }) => path.startsWith(memoryPath) ? Response.json({ entries }) : undefined })
  assert.equal($("memoryAdvanced").contains($("memorySearch")), false)
  assert.equal($("memoryRows").querySelector(".memory-text").textContent, "Entry 7")
  $("memorySearch").value = "absent"
  $("memorySearch").dispatchEvent(new window.Event("input"))
  assert.equal($("memoryRows").textContent, en.memoryNoMatch)
  $("memorySearch").value = ""
  await expandMemory($)
  $("memoryGroup").click()
  assert.equal($("memoryRows").querySelectorAll("h3").length, 2)
  const source = $("memoryFilters").querySelector('[name="source"]')
  source.value = "command-center-mobile"
  source.dispatchEvent(new window.Event("change"))
  assert.equal($("memoryRows").querySelectorAll(".memory-row").length, 1)
  assert.match($("memoryRows").textContent, /Entry 3/)
  const category = $("memoryFilters").querySelector('[name="category"]')
  category.value = "background"
  category.dispatchEvent(new window.Event("change"))
  assert.equal($("memoryRows").textContent, en.memoryNoMatch)
})

test("Memory exposes a read-only Company tab to members, including export but no write actions", async t => {
  for (const multi_user of [true, false]) {
    const entries = multi_user ? [] : [{ scope: "global", content: "Shared", active: true, source_service: "core", category: "goal" }]
    const { $, window, calls } = await openMemory(t, { reply: ({ path }) => path.startsWith(memoryPath) ?
      Response.json({ multi_user, entries, can_edit_global: false }) : undefined })
    $("memory").querySelector('[role="tab"]').dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight" }))
    assert.match($("memory").textContent, new RegExp(en.memoryReadOnly))
    await expandMemory($)
    for (const id of ["memoryAdd", "memoryClear", "memoryImport", "memoryPeers", "memorySync", "memoryLearn"])
      assert.equal($(id), null, id)
    assert.equal($("memoryRows").querySelector("button"), null)
    const form = $("memoryExport")
    assert.equal(form.elements.scope.value, "global")
    assert.ok([...form.elements.scope.options].some(o => o.value === "all"))
    form.elements.format.value = "markdown"
    window.URL.createObjectURL = () => "blob:export"
    window.URL.revokeObjectURL = () => {}
    const button = form.querySelector("button")
    button.click()
    await until(() => !button.disabled, "export complete")
    assert.ok(calls.some(c => c.path === memoryPath + "/export?scope=global&format=markdown&include_inactive=false"))
  }
})

test("Memory keeps company learning, required rules, attribution and suggestions inside Advanced", async t => {
  const entries = ["approved", "suggested"].map(status => ({ id: status, scope: "global", content: status, status,
    source_service: "bots", category: "goal", active: true, updated_by: "admin" }))
  const { $, calls } = await openMemory(t, { reply: ({ path, method }) => path.startsWith(memoryPath) ?
    Response.json(method === "GET" ? { entries, can_edit_global: true } : {}) : undefined })
  $("memory").querySelector('[data-scope="global"]').click()
  assert.equal($("memoryAdvanced").contains($("memoryLearn")), true)
  assert.equal($("memoryAdvanced").contains($("memorySuggested")), true)
  assert.doesNotMatch($("memoryRows").textContent, /suggested|admin|Required/)
  await expandMemory($)
  assert.match($("memoryRows").textContent, /Updated by admin/)
  for (const [button, expected] of [
    [en.memoryRequired, { required: true }], [en.memoryLearnGlobal, { global_auto_learn: true }], [en.memoryApprove, { ids: ["suggested"] }],
  ]) {
    const old = $("memory")
    memoryButton($("memoryAdvanced"), button).click()
    await until(() => $("memory") && old !== $("memory"), button)
    assert.deepEqual(calls.filter(c => c.method !== "GET").at(-1).body, expected)
  }
  memoryButton($("memorySuggested"), en.memoryDiscard).click()
  assert.ok($("memoryDialog").textContent.includes(en.memoryForgetGlobal))
  $("memoryCancel").click()
  $("memoryClear").click()
  assert.match($("memoryDialog").textContent, /2 company/)
  $("memoryConfirm").click()
  await until(() => !$("memoryDialog"), "company clear")
  assert.ok(calls.some(c => c.path.endsWith("/clear") && c.body.scope === "global"))
})

test("Memory preview groups editable choices, excludes dropped secrets and sends only checked rows to the selected target", async t => {
  const items = ["new", "duplicate", "forgotten_before", "secret_removed", "dropped_secret"].map((status, index) =>
    ({ status, index, content: "Preview " + index, selected: !index, category: index ? "goal" : "preference" }))
  const { $, calls, errors, window } = await openMemory(t, { reply: ({ path }) =>
    path.endsWith("/import/preview") ? Response.json({ preview_id: "imp_1", items, counts: { duplicate: 1, forgotten_before: 1 } }) :
    path.endsWith("/import/commit") ? Response.json({ error: { code: "not_found" } }, { status: 404 }) : undefined })
  $("memoryImport").click()
  const form = $("memoryUpload")
  form.elements.scope.value = "global"
  form.elements.source.value = "claude"
  form.elements.source.dispatchEvent(new window.Event("change"))
  assert.equal($("memoryHint").textContent, en.memoryHintClaude)
  assert.match(form.elements.file.accept, /\.zip.*\.mdc/)
  form.elements.text.value = "My goal is consistency"
  form.querySelector(".primary").click()
  const review = await until(() => $("memoryReview"), "review")
  assert.equal(review.querySelectorAll("h3").length, 2)
  assert.ok(review.textContent.includes(en.memoryForgottenGlobal))
  assert.equal(review.querySelector('[data-index="4"] input').disabled, true)
  assert.equal($("memoryCommit").textContent, en.memoryImportOne)
  review.querySelector('[data-index="0"] input').click()
  assert.equal($("memoryCommit").disabled, true)
  const choice = review.querySelector('[data-index="2"]')
  choice.querySelector("input").click()
  choice.querySelector("textarea").value = "Revised"
  choice.querySelector("select").value = "convention"
  $("memoryCommit").click()
  await until(() => review.textContent.includes(en.memoryExpired), "expired preview")
  assert.deepEqual(calls.find(c => c.path.endsWith("/preview")).body, { scope: "global", source: "claude", text: "My goal is consistency" })
  assert.deepEqual(calls.find(c => c.path.endsWith("/commit")).body, { scope: "global", preview_id: "imp_1", sync: true,
    items: [{ index: 2, content: "Revised", category: "convention" }] })
  $("memoryRestart").click()
  assert.equal($("memoryUpload").elements.text.value, "")
  assert.deepEqual(errors, [])
})

test("Memory sends only changed sync settings, clears tokens and reports each peer", async t => {
  const { $, calls } = await openMemory(t, { reply: ({ path }) => path.endsWith("/sync") ?
    Response.json({ peer_status: { core_url: "ok", pulse_url: "unsupported", command_center_url: "failed" } }) : undefined })
  await expandMemory($)
  const peers = $("memoryPeers")
  peers.elements.core_url.value = "https://core.test"
  peers.elements.core_token.value = "example"
  peers.querySelector("button").click()
  await until(() => $("memoryPeers")?.elements.core_remove, "token set")
  assert.equal(peers.elements.core_token.value, "")
  assert.deepEqual(calls.find(c => c.path === memoryPath + "/settings").body,
    { peers: { core_url: "https://core.test" }, peer_tokens: { core_token: "example" } })
  assert.equal($("memoryPeers").elements.core_token.value, "")
  $("memorySync").click()
  await until(() => $("memoryStatus")?.textContent.includes(en.synchronized), "peer status")
  assert.match($("memoryStatus").textContent, /Blasto Core · Synced.*Blasto Pulse · Sync unavailable.*Command Center · Sync failed/)
  $("memoryPeers").elements.core_remove.click()
  $("memoryPeers").querySelector("button").click()
  await until(() => $("memoryPeers") && !$("memoryPeers").elements.core_remove, "token removed")
  assert.deepEqual(calls.filter(c => c.path === memoryPath + "/settings").at(-1).body, { peers: {}, peer_tokens: { core_token: "" } })
})

test("Memory sends a dropped file as multipart and displays the result in the selected scope", async t => {
  let entries = []
  const item = { content: "Keep releases small", category: "convention", index: 0, status: "new", selected: true }
  const { $, window, calls } = await openMemory(t, { reply: ({ path }) => {
    if (path.endsWith("/preview")) return Response.json({ preview_id: "imp_file", items: [item], counts: { new: 1 } })
    if (path.endsWith("/commit")) {
      entries = [{ ...item, status: "approved", scope: "global", source_service: "bots", active: true }]
      return Response.json({ imported_count: 1, peers: { core_url: "ok" } })
    }
    if (path.startsWith(memoryPath)) return Response.json({ can_edit_global: true, entries })
  } })
  $("memoryImport").click()
  const form = $("memoryUpload")
  form.elements.scope.value = "global"
  form.elements.source.value = "cursor"
  const file = new window.File([item.content], "rules.mdc")
  // jsdom has no DataTransfer or FileList constructors.
  Object.defineProperty(form.elements.file, "files", { writable: true, value: [] })
  const drop = Object.assign(new window.Event("drop", { bubbles: true }), { dataTransfer: { files: [file] } })
  form.elements.file.dispatchEvent(drop)
  assert.ok(form.elements.text.disabled)
  form.querySelector(".primary").click()
  await until(() => $("memoryCommit"), "file preview")
  const upload = calls.find(c => c.path.endsWith("/preview")).body
  assert.equal(upload.get("file").name, "rules.mdc")
  assert.equal(upload.get("scope"), "global")
  assert.equal(upload.get("source"), "cursor")
  assert.equal(upload.has("text"), false)
  $("memoryCommit").click()
  await until(() => !$("memoryDialog") && $("memoryRows")?.textContent.includes(item.content), "imported")
  assert.equal($("memory").querySelector('[aria-selected="true"]').dataset.scope, "global")
  assert.match($("memoryStatus").textContent, /Blasto Core · Synced/)
})

test("Help links open while the Help button is hidden", async t => {
  for (const hash of ["#help/docs", "#help/assistant"]) {
    const { $, document, errors } = await workspace(t, { url: "https://bots.test/" + hash })
    assert.equal(shown($("helpOpen")), false)
    await until(() => document.querySelector("dialog[open]"), hash)
    assert.deepEqual(errors, [])
  }
})

test("settings keeps an unsent draft and restores chat navigation", async t => {
  const page = await workspace(t, { legacy: true })
  const { $, window } = page
  await createBot(page, "Ada")
  $("draft").value = "Keep this draft"
  $("settingsGear").click()
  await until(() => $("settingsHome"), "Settings view")
  assert.equal($("nav").hidden, true)
  $("backToChat").click()
  await until(() => !$("composer").hidden, "chat restored")
  assert.equal($("nav").hidden, false)
  assert.equal($("draft").value, "Keep this draft")
  const wide = window.matchMedia("(min-width: 1024px)")
  wide.matches = false
  wide.onchange()
  assert.equal($("navSheet").hidden, true, "A narrower window turns the sidebar into a drawer")
  assert.ok($("sheetTools").contains($("headerActions")))
  assert.equal($("draft").value, "Keep this draft")
})

test("the unread filter follows live unread counts", async t => {
  let unread = { total: 0, threads: {}, replies: {} }
  const page = await workspace(t, { legacy: true, reply: ({ path }) =>
    path === "/api/state/unread" ? Response.json(unread) : undefined })
  const { $ } = page
  for (const name of ["Ada", "Bea"]) await createBot(page, name)
  const ada = Array.from($("nav").querySelectorAll("[data-open]")).find(b => b.textContent.includes("Ada"))
  const bea = Array.from($("nav").querySelectorAll("[data-open]")).find(b => b.textContent.includes("Bea"))
  ada.click()
  await until(() => !$("composer").hidden, "direct chat")
  $("nav").querySelector("[data-filter=unread]").click()
  assert.equal($("nav").querySelector(`[data-open="${bea.dataset.open}"]`), null)
  unread = { total: 1, threads: { [bea.dataset.open]: 1 }, replies: {} }
  for (let i = 0; i < 80 && !$("nav").querySelector(`[data-open="${bea.dataset.open}"]`); i++) await wait(100)
  assert.ok($("nav").querySelector(`[data-open="${bea.dataset.open}"]`), "Unread chat appears without changing filters")
})

test("appearance follows the Core profile, saves changes and reports a local save", async t => {
  let synced = true
  const { $, document, calls, toasts } = await workspace(t, { reply: ({ path, method, body }) =>
    path === "/api/profile/theme" ? Response.json({ theme_preference: method === "PUT" ? body.theme_preference : "dark", synced }) : undefined })
  const root = document.documentElement
  await until(() => root.dataset.theme === "dark", "profile theme")
  assert.equal(calls.filter(c => c.method === "PUT").length, 0, "Reading the profile does not write it back")
  $("settings").click()
  const home = await until(() => $("settingsHome"), "Settings view")
  const control = await until(() => home.querySelector("[data-blasto-theme-value=light]"), "Appearance control")
  assert.match(home.querySelector("[data-blasto-theme-value=system]").textContent, /System.*Light/)
  control.click()
  assert.equal(root.dataset.theme, "light")
  assert.equal(control.getAttribute("aria-pressed"), "true")
  await until(() => toasts().includes(en.themeSaved), "synced notice")
  assert.deepEqual(calls.find(c => c.path === "/api/profile/theme" && c.method === "PUT").body, { theme_preference: "light" })
  synced = false
  home.querySelector("[data-blasto-theme-value=system]").click()
  await until(() => toasts().includes(en.themeLocal), "local notice")
})

test("a bot form shows unsaved, saving and saved states and guards against losing changes", async t => {
  const { $, window, calls, toasts } = await workspace(t, { legacy: true })
  $("newbots").click()
  const form = $("panel").querySelector("form")
  form.elements.name.value = "Ada"
  form.elements.name.dispatchEvent(new window.Event("input", { bubbles: true }))
  assert.equal(form.dataset.formState, "dirty")
  window.answer = false
  $("workers").click()
  assert.equal($("panel").hidden, false, "Declining keeps the form")
  const save = form.querySelector(".primary")
  save.click()
  assert.equal(save.getAttribute("aria-busy"), "true")
  assert.equal(save.disabled, true)
  await until(() => toasts().includes(en.created), "success notice")
  assert.equal(calls.filter(c => c.path === "/api/bots" && c.method === "POST").length, 1)
  assert.match($("nav").textContent, /Ada/)
})

test("failed work explains itself, and Retry never repeats a dispatch the server may have", async t => {
  let status = 500
  const page = await workspace(t, { reply: ({ path, method }) =>
    method === "POST" && path.endsWith("/messages") ? Response.json({ error: "Broken" }, { status }) : undefined })
  const { $, calls } = page
  await createBot(page, "Ada")
  await until(() => !$("send").disabled, "ready to send")
  const box = () => $("composer").querySelector(".action-error:not([hidden])")
  $("draft").value = "Hello"
  $("send").click()
  await until(box, "error")
  assert.match(box().textContent, /Broken/)
  assert.equal($("draft").value, "Hello", "The message is kept")
  assert.doesNotMatch(box().textContent, /Retry/)
  status = 400
  await until(() => !$("send").disabled, "ready again")
  $("send").click()
  await until(() => /Retry/.test(box()?.textContent), "definite rejection offers Retry")
  assert.equal(calls.filter(c => c.method === "POST" && c.path.endsWith("/messages")).length, 2)
})

test("panels open at once and keep a failed load with a retry", async t => {
  let fail = true
  const { $ } = await workspace(t, { reply: ({ path }) =>
    path === "/api/schedules" ? fail ? Response.json({ error: "Down" }, { status: 503 }) : Response.json({ schedules: [] }) : undefined })
  $("schedules").click()
  assert.equal($("modal").open, true)
  const strip = await until(() => $("modal").querySelector('.status-strip[data-kind=danger]'), "failed state")
  assert.match(strip.textContent, /Down/)
  fail = false
  strip.querySelector(".link-btn").click()
  await until(() => $("newSchedule"), "schedules")
  assert.match($("scheduleList").textContent, new RegExp(en.scheduleEmpty))
})

test("every sidebar page and panel opens without a script error", async t => {
  const { $, errors, window } = await workspace(t, { legacy: true })
  window.addEventListener("error", event => errors.push(event.error))
  for (const id of ["schedules", "systemContext", "plans", "vibeActivity", "vcs", "walk", "waitlist", "settings", "aiKeys", "workers", "health", "security", "openRemote", "helpOpen"]) {
    $(id).click()
    await wait(60)
    assert.deepEqual(errors, [], id)
    // A script mistake would surface as a failed state or an error notice.
    const failures = Array.from(window.document.querySelectorAll(".status-strip[data-kind=danger],.toast-error"), x => x.textContent)
    assert.doesNotMatch(failures.join("\n"), /undefined|is not a|null|before initialization/i, id)
    if (process.env.SHOW) console.log(id, failures)
    for (const dialog of window.document.querySelectorAll("dialog")) dialog.close()
  }
})

test("every Bots page has the same top bar and app switcher, signed in or out", async t => {
  const pages = [
    ["app", html("en"), true],
    ["login", loginPage(false, false, "en"), false],
    ["sso", ssoPage("en"), false],
    ["billing", billingLocked("en", "https://admin.blasto.dev/"), false],
  ]
  for (const phone of [false, true]) {
    for (const [name, page, signedIn] of pages) {
      const { $, document, window, calls } = await open(t, { page, phone, reply: ({ path }) =>
        path === "/api/app-switcher" ? Response.json({ error: "unauthorized" }, { status: 401 }) : undefined })
      const header = document.querySelector("header.blasto-topbar")
      assert.ok(header, name)
      const button = $("appSwitch").querySelector("button")
      assert.equal(button.getAttribute("aria-haspopup"), "menu", name)
      assert.equal(button.getAttribute("aria-label"), en.switcher_aria_label, name)
      assert.equal(button.querySelectorAll("circle").length, 9, name)
      assert.ok(header.contains(button), name)
      assert.equal(shown(button), true, name)
      assert.equal($("appSwitch").closest("[data-hidden-feature]"), null, name)
      assert.deepEqual(Array.from(header.children, x => x.className.replace("icon-btn ", "")), ["blasto-topbar-menu", "blasto-app-switcher",
        "blasto-topbar-brand", "blasto-topbar-title", "blasto-topbar-spacer", "blasto-topbar-actions", "blasto-topbar-account"], name)
      assert.equal(header.querySelector(".blasto-topbar-name").textContent, "Blasto Bots", name)
      // A bare nav selector would also restyle the top bar.
      assert.doesNotMatch(page, /(?:^|[,{;\s])nav,aside\{/)
      assert.match(page, /\.blasto-topbar-nav\{[^}]*padding:0/)
      if (signedIn) {
        assert.equal($("logout").textContent, en.logout, name)
        assert.equal(header.lastElementChild.lastElementChild, $("logout"), name)
        assert.ok($("accountMenu").contains($("signOut")), name)
      } else assert.equal($("logout"), null, name)
      button.click()
      assert.equal($("appMenu").hidden, false, name)
      const list = root => Array.from(root.querySelectorAll("a"), x => [x.dataset.blastoApp, x.getAttribute("href"), x.getAttribute("aria-current")])
      assert.deepEqual(list($("appMenu")).map(([id]) => id), appIds, name)
      assert.deepEqual(list($("appMenu")).filter(row => row[2]).map(([id]) => id), ["bots"], name)
      assert.deepEqual(list($("sheetApps")), list($("appMenu")), name)
      if (phone) {
        $("menu").click()
        assert.equal($("navSheet").hidden, false, name)
        assert.ok($("navSheet").contains($("sheetApps")), name)
        $("sheetApps").querySelector("[data-blasto-app=core]").click()
        assert.deepEqual(window.visits, ["https://core.blasto.dev/"], name)
        assert.equal($("navSheet").hidden, true, name)
      }
      // Finish the first unread poll so a closed page does not touch the document.
      if (signedIn) await until(() => calls.some(c => c.path === "/api/state/unread"), name)
    }
  }
})

test("sign-in shows a busy button, the prominent banner and the theme control", async t => {
  let release
  const { $, document, errors } = await open(t, { page: loginPage(false, false, "es"),
    reply: () => new Promise(resolve => { release = () => resolve(Response.json({ error: es.incorrect }, { status: 401 })) }) })
  const form = $("login"), button = form.querySelector("button")
  form.elements.username.value = "ana"
  form.elements.password.value = "wrong-password"
  button.click()
  assert.equal(button.disabled, true)
  await until(() => button.textContent.includes(es.signingIn), "pending label")
  release()
  await until(() => !$("auth-error").hidden, "banner")
  assert.match($("auth-error").textContent, new RegExp(es.incorrect))
  assert.equal(button.disabled, false)
  assert.equal(form.elements.password.value, "wrong-password")
  assert.equal(document.querySelectorAll("[data-blasto-theme-value]").length, 3)
  assert.deepEqual(errors, [])
})

test("chat shows plain status and keeps technical detail in closed toggles", async t => {
  const now = Date.now()
  const crisis = "You are not alone. Call or text 988 to talk with someone now."
  const meta = { provider: "claude", model: "claude-opus-5-6", name: "Opus 5.6", family: "Claude", speed: "standard" }
  const user = { id: "u1", sender: "You", sender_type: "user", text: "Read this", created_at: now, attachments: [] }
  let messages = [user], thinking = true
  const page = await workspace(t, { reply: ({ path, method }) =>
    method === "GET" && path.endsWith("/messages") ? Response.json({ messages, thinking, context_usage: {
      model: "claude-opus-5-6", context_window: 200000, reply_budget: 16384, input_budget: 183616, used_tokens: 91808, utilization_pct: 50,
      level: "low", memories_included: 1, memories_total: 2, files_included: 0, files_total: 0, recent_messages: 1, summarized_messages: 0,
    } }) : undefined })
  const { $, window, document, errors } = page
  await createBot(page, "Ada")
  await until(() => !$("thinking").hidden, "thinking")
  assert.equal($("thinkingLabel").textContent, en.thinking)

  const status = next => {
    window.working($("thinking"), true, next)
    return $("thinkingLabel").textContent
  }
  assert.equal(status([{ ...user, id: "u2", attachments: [{ id: "f" }] }]), en.readingFiles)
  const handoff = { id: "h1", sender: "Ada", sender_type: "bot", to: "Grace", text: "Please check" }
  assert.equal(status([user, handoff]), "Checking with Grace…")
  $("thinking").dataset.since = now - 60000
  assert.equal(status([user, handoff]), en.stillWorking)

  // Closed toggles hold the detail. Everything else in the view must be free of it.
  const visible = root => {
    const copy = root.cloneNode(true)
    copy.querySelectorAll("details:not([open]) > :not(summary)").forEach(x => x.remove())
    return copy.textContent
  }
  const jargon = /claude|opus|token|%|HTTP|JSON|Traceback/i
  await until(() => /91,808/.test($("contextUsage").textContent), "context usage")
  assert.equal($("contextMeter").open, false)
  assert.equal($("contextLabel").textContent, en.details)
  assert.doesNotMatch(visible($("contextMeter")), jargon)

  const note = text => ({ id: text, sender: "System", sender_type: "system", text, created_at: now })
  const draw = m => {
    const box = document.createElement("div")
    box.innerHTML = window.bubble(m)
    return box
  }
  const reply = draw({ id: "b1", sender: "Ada", sender_type: "bot", text: "Done", created_at: now, meta, schedule_name: "Morning brief" })
  assert.match(reply.querySelector("details.tech").textContent, /claude-opus-5-6/)
  assert.doesNotMatch(visible(reply), jargon)
  assert.match(visible(reply), /Morning brief/)
  for (const [raw, plain] of [
    ["Blasto Core returned HTTP 502", en.noteFailed], ["Blasto Core failed Traceback: KeyError", en.noteFailed],
    ["Unexpected token '<', \"<html>\" is not valid JSON", en.noteFailed], [es.http.replace("{{status}}", "500"), en.noteFailed],
    [en.timedOut, en.noteSlow], ["The operation was aborted due to timeout", en.noteSlow], [en.noReport, en.noteNoReply],
    [en.offline, en.noteOffline], [en.badToken, en.noteAccess], ["Maximum hop limit reached (4).", en.noteHandoffs],
    ["Vibe sync failed. Retry with event ID 12", en.noteVibe],
  ]) {
    const box = draw(note(raw))
    assert.ok(visible(box).startsWith(plain), raw)
    assert.equal(box.querySelector("details.tech small").textContent, raw, "The original stays available")
  }
  for (const text of [crisis, en.trust_safety_blocked, en.trust_approval_required, en.trust_uncertain, en.removed,
    en.replyRunning, en.replyQueued, en.replySlow, en.replyExpired, en.jobGone]) {
    const box = draw(note(text))
    assert.ok(visible(box).startsWith(text), text)
    assert.equal(box.querySelector("details"), null)
  }
  assert.deepEqual(errors, [])
})

test("archives, restores and deletes a conversation from the sidebar and header", async t => {
  for (const phone of [false, true]) {
    const page = await workspace(t, { phone })
    const { $, document, window } = page
    await createBot(page, "Ada")
    await until(() => $("nav").querySelector("[data-chat-menu]") && !$("chatMenuBtn").hidden, "chat actions")
    assert.equal($("chatMenuBtn").hidden, false)
    const id = $("nav").querySelector("[data-chat-menu]").dataset.chatMenu
    $("nav").querySelector("[data-chat-menu]").click()
    await until(() => $("chatMenu"), "menu")
    assert.equal($("chatMenu").querySelector("[data-chat-action=archive]").textContent, en.archive)
    $("chatMenu").querySelector("[data-chat-action=archive]").click()
    await until(() => !$("nav").querySelector("[data-open='" + id + "']"), "archived hidden")
    $("archivedToggle").click()
    await until(() => $("nav").querySelector("[data-open='" + id + "']"), "archived list")
    $("nav").querySelector("[data-chat-menu='" + id + "']").click()
    await until(() => $("chatMenu")?.querySelector("[data-chat-action=unarchive]"), "unarchive")
    $("chatMenu").querySelector("[data-chat-action=unarchive]").click()
    await until(() => $("archivedToggle").getAttribute("aria-pressed") === "true" && $("nav").textContent.includes(en.noArchived), "restored")
    $("archivedToggle").click()
    await until(() => $("nav").querySelector("[data-open='" + id + "']"), "active again")
    $("nav").querySelector("[data-chat-menu='" + id + "']").click()
    await until(() => $("chatMenu")?.querySelector("[data-chat-action=archive]"), "archive again")
    $("chatMenu").querySelector("[data-chat-action=archive]").click()
    await until(() => !$("nav").querySelector("[data-open='" + id + "']"), "archived again")
    $("archivedToggle").click()
    await until(() => $("nav").querySelector("[data-open='" + id + "']"), "open archived")
    $("nav").querySelector("[data-open='" + id + "']").click()
    await until(() => !$("composer").hidden && !$("send").disabled, "archived composer")
    $("draft").value = "Back in the list"
    $("composer").requestSubmit()
    await until(() => $("draft").value === "", "sent from archived")
    $("archivedToggle").click()
    await until(() => $("nav").querySelector("[data-open='" + id + "']"), "unarchived after send")
    $("chatMenuBtn").click()
    await until(() => $("chatMenu")?.querySelector("[data-chat-action=delete]"), "header menu")
    window.answer = false
    $("chatMenu").querySelector("[data-chat-action=delete]").click()
    await until(() => !$("chatMenu") && $("nav").querySelector("[data-open='" + id + "']"), "delete cancelled")
    window.answer = true
    $("chatMenuBtn").click()
    await until(() => $("chatMenu")?.querySelector("[data-chat-action=delete]"), "header menu again")
    $("chatMenu").querySelector("[data-chat-action=delete]").click()
    await until(() => !$("composer").hidden || $("log").textContent.includes(en.chooseBot) || $("nav").querySelector("[data-open]"), "after delete")
    assert.equal(document.querySelector("[data-chat-menu='" + id + "']") !== null, true)
  }
})

/** A chat where a bot is replying. The server side is a list the test controls. */
async function replying(t, name = "Ada") {
  const chat = { messages: [{ id: "u1", sender: "You", sender_type: "user", text: "Write a plan", created_at: Date.now() }], queued: undefined, thinking: true }
  const page = await workspace(t, { reply: ({ path, method, body }) => {
    if (method === "GET" && /\/messages(\?|$)/.test(path)) return Response.json(chat)
    if (method === "POST" && path.endsWith("/messages")) return Response.json({ id: "sent", ...body })
    if (path.includes("/queue/")) {
      const id = path.split("/").at(-1)
      chat.queued = chat.queued.filter(m => m.id !== id)
      if (!chat.queued.length) chat.queued = undefined
      return Response.json({ ok: true, api_version: "v1" })
    }
  } })
  await createBot(page, name)
  await until(() => !page.$("sendOther").hidden, "send choices")
  const send = async button => {
    const before = page.calls.length
    page.$("draft").value = "Next step"
    button.click()
    return until(() => page.calls.slice(before).find(c => c.method === "POST" && c.path.endsWith("/messages")), "message")
  }
  return { page, chat, send }
}

test("while a bot replies, the main button follows the preference and the other is one click away", async t => {
  const { page: { $, window, errors, calls }, chat, send } = await replying(t)
  assert.equal($("send").disabled, false)
  assert.deepEqual([$("send").dataset.label, $("send").ariaLabel, $("sendOther").textContent], [en.queue, en.queue, en.steer])
  assert.equal((await send($("send"))).body.send_mode, "queue")
  await until(() => !$("send").disabled && $("draft").value === "" && !$("send").dataset.state, "first send", 500)
  assert.equal((await send($("sendOther"))).body.send_mode, "steer")
  assert.equal($("log").textContent.includes("Write a plan"), true, "The history stays")
  assert.equal($("composer").querySelector("button:not([type])"), $("send"), "Enter anywhere in the composer uses the main button")

  $("account").click()
  $("settings").click()
  const mode = $("prefSendMode")
  assert.equal(mode.value, "queue")
  mode.value = "steer"
  mode.dispatchEvent(new window.Event("change"))
  await until(() => calls.some(c => c.path === "/api/settings" && c.method === "PUT"), "save")
  assert.deepEqual(calls.find(c => c.path === "/api/settings" && c.method === "PUT").body, { chat_send_mode: "steer" })
  await until(() => $("send").dataset.label === en.steer && $("sendOther").textContent === en.queue, "swapped buttons", 500)

  chat.thinking = false
  await until(() => $("sendOther").hidden, "one send button", 500)
  assert.equal($("send").dataset.label, undefined)
  assert.equal($("send").ariaLabel, en.send)
  assert.deepEqual(errors, [])
})

test("queued messages show in order and can be steered or removed", async t => {
  const { page: { $, calls, errors }, chat } = await replying(t)
  assert.equal($("queued").hidden, true)
  const at = new Date().toISOString()
  chat.queued = ["<b>one</b>", "two", "three"].map((text, i) => ({ id: "q" + i, text, created_at: at }))
  const rows = () => Array.from($("queued").querySelectorAll("[role=listitem]"), row => [row.querySelector(".badge").textContent, row.querySelector(".t").textContent])
  await until(() => rows().length === 3, "queue", 500)
  assert.deepEqual(rows(), [[en.nextUp, "<b>one</b>"], [en.queued, "two"], [en.queued, "three"]])
  assert.equal($("queued").querySelector(".t b"), null, "Message text is never markup")
  $("queued").querySelector("[data-unqueue=q0]").click()
  await until(() => rows().length === 2, "removed", 500)
  assert.deepEqual(rows()[0], [en.nextUp, "two"])
  $("queued").querySelector("[data-steer=q2]").click()
  await until(() => rows().length === 1, "steered", 500)
  const changes = calls.filter(c => c.path.includes("/queue/")).map(c => [c.method, c.path.split("/").at(-1), c.body])
  assert.deepEqual(changes, [["DELETE", "q0", undefined], ["POST", "q2", { send_mode: "steer" }]])
  assert.match($("log").textContent, /Write a plan/)
  assert.deepEqual(errors, [])
})

test("a stopped reply stays in the chat with a badge, and steering has its own status", async t => {
  const { page: { $, window }, chat } = await replying(t)
  const partial = { id: "b1", sender: "Ada", sender_type: "bot", text: "Step one", created_at: Date.now(), interrupted: true }
  const steered = { id: "u2", sender: "You", sender_type: "user", text: "Shorter", created_at: Date.now(), steered: true }
  chat.messages = [...chat.messages, partial, steered]
  await until(() => $("log").textContent.includes("Shorter"), "steered message", 500)
  assert.deepEqual(["Write a plan", "Step one", "Shorter"].map(text => $("log").textContent.includes(text)), [true, true, true])
  assert.equal($("log").querySelectorAll(".badge").length, 1)
  assert.equal($("log").querySelector(".badge").textContent, en.stopped)
  window.working($("thinking"), true, chat.messages)
  assert.equal($("thinkingLabel").textContent, en.steering)
})

test("a reply thread offers the same choices and queue", async t => {
  const { page: { $, window, calls, errors }, chat } = await replying(t)
  chat.parent = chat.messages[0]
  chat.queued = [{ id: "q1", text: "later", created_at: new Date().toISOString() }]
  window.openThread("u1")
  const form = await until(() => $("panel").querySelector("form"), "thread")
  const [send, other] = form.lastChild.children
  await until(() => !other.hidden, "thread choices", 500)
  assert.deepEqual([send.textContent, other.textContent], [en.queue, en.steer])
  assert.match(form.querySelector(".queued").textContent, /later/)
  form.querySelector("textarea").value = "Now"
  other.click()
  const { body } = await until(() => calls.find(c => c.method === "POST" && c.body?.parent_id === "u1"), "reply")
  assert.deepEqual([body.text, body.send_mode], ["Now", "steer"])
  assert.deepEqual(errors, [])
})

test("chat status copy is plain in both languages", () => {
  const keys = Object.keys(en).filter(key => /^note[A-Z]/.test(key))
  assert.equal(keys.length, 7)
  for (const catalog of [en, es])
    for (const key of [...keys, "thinking", "readingFiles", "askingBot", "stillWorking", "checkingConnection", "connectionRetry", "details",
      "steer", "steering", "queue", "queued", "nextUp", "stopped", "replyStopped", "sendModeHelp"])
      assert.doesNotMatch(catalog[key], /[\u2013\u2014]|token|HTTP|JSON|\bID\b/i, key)
})

const rich = "## Plan\n\n**Bold** and `code`\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n- one\n- two\n\n[Docs](https://blasto.dev) [bad](javascript:alert(1))\n\n<img src=x onerror=\"window.hacked=1\">"
function assertRich(box, where) {
  const body = box.querySelector(".blasto-md")
  assert.ok(body, where)
  assert.equal(body.querySelector("h2").textContent, "Plan", where)
  assert.equal(body.querySelector("strong").textContent, "Bold", where)
  assert.equal(body.querySelector("code").textContent, "code", where)
  assert.deepEqual(Array.from(body.querySelectorAll(".md-table th,.md-table td"), x => x.textContent), ["A", "B", "1", "2"], where)
  assert.equal(body.querySelectorAll("li").length, 2, where)
  assert.deepEqual(Array.from(body.querySelectorAll("a"), a => a.href), ["https://blasto.dev/"], where)
  assert.equal(body.querySelector("img"), null, where)
  assert.match(body.textContent, /<img src=x onerror=/, where)
  // pre-wrap would show stray whitespace between blocks.
  assert.equal(box.ownerDocument.defaultView.getComputedStyle(body).whiteSpace, "normal", where)
}
function assertPlain(box, where) {
  assert.equal(box.querySelector(".blasto-md,h2,strong,table,a,img"), null, where)
  assert.ok(box.textContent.includes(rich), where)
}

test("chat, threads and shared spaces format bot replies and keep human text plain", async t => {
  const now = new Date().toISOString()
  const user = { id: "u1", sender: "You", sender_type: "user", text: rich, created_at: now, reply_count: 1 }
  const bot = { id: "b1", sender: "Ada", sender_type: "bot", text: rich, created_at: now }
  const page = await workspace(t, { reply: ({ path, method }) => method === "GET" && /\/api\/threads\/[^/]+\/messages/.test(path)
    ? Response.json(path.includes("parent_id") ? { parent: user, messages: [bot], thinking: false, queued: [] }
      : { messages: [user, bot], thinking: false, queued: [] }) : undefined })
  const { $, window, document } = page
  await createBot(page, "Ada")
  await until(() => $("log").querySelector(".blasto-md"), "bot reply")
  assertRich($("log").querySelector(".bubble.bot"), "chat")
  assertPlain($("log").querySelector(".bubble.user"), "chat")

  window.openThread("u1")
  await until(() => $("panel").querySelector(".blasto-md"), "thread reply")
  assertRich($("panel").querySelector(".bubble.bot"), "thread")
  assertPlain($("panel").querySelector(".bubble.user"), "thread")

  const draw = m => {
    const box = document.createElement("div")
    box.innerHTML = window.bubble({ id: "m", created_at: now, ...m })
    document.body.append(box)
    return box
  }
  assertRich(draw({ ...bot, to: "Bea" }), "handoff")
  assertRich(draw({ content: rich, author: { kind: "bot", display_name: "Ada" } }), "space bot")
  assertPlain(draw({ content: rich, author: { kind: "human", display_name: "Bea" } }), "space human")
  assert.equal(window.hacked, undefined)
  assert.deepEqual(page.errors, [])
})

test("Help Assistant formats answers and keeps questions plain", async t => {
  const page = await workspace(t, { url: "https://bots.test/#help/assistant", reply: ({ path }) => path === "/api/help/ask"
    ? Response.json({ ok: true, answer: rich, citations: [{ id: "core-ai", title: "Core" }] }) : undefined })
  const { $, window } = page
  await until(() => $("helpQuestion"), "assistant")
  $("helpQuestion").value = rich
  $("helpForm").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }))
  await until(() => $("helpHistory").querySelector(".blasto-md"), "answer")
  const [question, answer] = $("helpHistory").querySelectorAll(".card")
  assertPlain(question, "question")
  assertRich(answer, "answer")
  assert.equal(answer.querySelector("[data-article]").textContent, "Core")
  assert.equal(window.hacked, undefined)
  assert.deepEqual(page.errors, [])
})
