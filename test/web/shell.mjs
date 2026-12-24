import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
import { JSDOM, VirtualConsole } from "jsdom"
register("../../scripts/loader.mjs", import.meta.url)
const { html, loginPage, ssoPage, billingLocked } = await import("../../src/ui.ts")
const { js } = await import("../../src/blasto-ui.ts")
const { App } = await import("../../src/app.ts")
const { catalogs } = await import("../../src/i18n/messages.ts")
const { en, es } = catalogs

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, message) {
  for (let i = 0; i < 100; i++) {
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

/** Opens a page against the real app, with a phone or desktop viewport. */
async function open(t, { page = html("en"), phone = false, reply = () => undefined } = {}) {
  const app = new App(memory(), {}, async () => { throw Error("offline") })
  const calls = [], errors = []
  let closed = false
  const virtualConsole = new VirtualConsole()
  virtualConsole.on("jsdomError", error => { if (error.type !== "not implemented" && !/Not implemented|stylesheet/.test(error.message)) errors.push(error) })
  const dom = new JSDOM(page.replace(/<script src="\/blasto-ui\.js[^>]*><\/script>/, () => "<script>" + js + "</script>")
    .replace(/<link rel="stylesheet"[^>]*>/, ""), {
    url: "https://bots.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole,
    beforeParse(window) {
      const media = new Map()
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
        const call = { path, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined }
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
async function workspace(t, options) {
  const page = await open(t, options)
  await until(() => page.$("settings"), "sidebar")
  return page
}

test("the phone sheet holds navigation and tools, locks scrolling and returns focus", async t => {
  const { $, document, window, errors } = await workspace(t, { phone: true })
  const sheet = $("navSheet"), menu = $("menu")
  assert.ok(sheet.contains($("nav")) && sheet.contains($("language")))
  assert.equal($("logout").parentElement, document.querySelector("header"))
  assert.equal(sheet.hidden, true)
  menu.focus()
  menu.click()
  assert.equal(sheet.hidden, false)
  assert.equal(menu.getAttribute("aria-expanded"), "true")
  assert.ok(document.documentElement.classList.contains("blasto-scroll-locked"))
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
  assert.equal(sheet.hidden, true)
  assert.equal(document.activeElement, menu)
  assert.equal(document.documentElement.classList.contains("blasto-scroll-locked"), false)
  menu.click()
  document.querySelector(".blasto-nav-backdrop").click()
  assert.equal(sheet.hidden, true)
  menu.click()
  $("settings").click()
  assert.equal(sheet.hidden, true, "Choosing a page closes the sheet")
  $("workers").click()
  assert.equal($("workers").getAttribute("aria-current"), "page")
  assert.equal($("topTitle").textContent, en.workers)
  assert.deepEqual(errors, [])
})

test("wide screens keep navigation in the page", async t => {
  const { $, document } = await workspace(t)
  assert.equal($("nav").parentElement, document.querySelector("main"))
  assert.equal($("headerActions").parentElement.className, "blasto-topbar-nav")
  assert.equal($("logout").parentElement, document.querySelector("header"))
})

test("settings keeps an unsent draft and restores chat navigation", async t => {
  const { $, window } = await workspace(t)
  $("nav").querySelector('[data-open]:not([data-open="setup"])')?.click()
  if ($("composer").hidden) {
    $("newbots").click()
    $("panel").querySelector("form").elements.name.value = "Ada"
    $("panel").querySelector(".primary").click()
    await until(() => !$("composer").hidden, "direct chat")
  }
  $("draft").value = "Keep this draft"
  $("settingsGear").click()
  await until(() => $("settingsHome"), "Settings view")
  assert.equal($("nav").hidden, true)
  $("backToChat").click()
  await until(() => !$("composer").hidden, "chat restored")
  assert.equal($("nav").hidden, false)
  assert.equal($("draft").value, "Keep this draft")
  window.matchMedia("(min-width: 768px)").matches = false
  $("settingsGear").click()
  await until(() => $("settingsHome"), "Settings after resize")
  window.matchMedia("(min-width: 768px)").onchange?.({ matches: false })
  assert.equal($("nav").hidden, false, "Phone layout keeps the chat list available")
})

test("the unread filter follows live unread counts", async t => {
  let unread = { total: 0, threads: {}, replies: {} }
  const { $ } = await workspace(t, { reply: ({ path }) =>
    path === "/api/state/unread" ? Response.json(unread) : undefined })
  for (const name of ["Ada", "Bea"]) {
    $("newbots").click()
    $("panel").querySelector("form").elements.name.value = name
    $("panel").querySelector(".primary").click()
    await until(() => $("nav").textContent.includes(name), name)
    for (const dialog of $("panel").ownerDocument.querySelectorAll("dialog")) dialog.close()
  }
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
  const { $, window, calls, toasts } = await workspace(t)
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
  const { $, calls } = await workspace(t, { reply: ({ path, method }) =>
    method === "POST" && path.endsWith("/messages") ? Response.json({ error: "Broken" }, { status }) : undefined })
  $("nav").querySelector('[data-open]:not([data-open="setup"])')?.click()
  if ($("composer").hidden) {
    $("newbots").click()
    $("panel").querySelector("form").elements.name.value = "Ada"
    $("panel").querySelector(".primary").click()
    await until(() => !$("composer").hidden, "direct chat")
  }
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
  const { $, errors, window } = await workspace(t)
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

test("every Bots page uses the unified top bar, switcher and signed-in Sign out", async t => {
  const pages = [
    ["app", html("en"), true],
    ["login", loginPage(false, false, "en"), false],
    ["sso", ssoPage("en"), false],
    ["billing", billingLocked("en", "https://admin.blasto.dev/"), false],
  ]
  for (const [name, page, signedIn] of pages) {
    const { $, document } = await open(t, { page, reply: ({ path }) =>
      path === "/api/app-switcher" ? Response.json({ error: "unauthorized" }, { status: 401 }) : undefined })
    const header = document.querySelector("header.blasto-topbar")
    assert.ok(header, name)
    const button = $("appSwitch").querySelector("button")
    assert.equal(button.getAttribute("aria-haspopup"), "menu", name)
    assert.match(button.textContent, /Blasto Bots/, name)
    assert.match(button.textContent, /▾/, name)
    assert.ok(header.querySelector(".blasto-topbar-nav"), name)
    if (signedIn) {
      assert.match(page, /#nav,aside\{/)
      assert.doesNotMatch(page, /(?:^|[,{;\s])nav,aside\{/)
      assert.match(page, /\.blasto-topbar-nav\{[^}]*padding:0/)
    }
    if (signedIn) {
      assert.equal($("logout").textContent, en.logout, name)
      assert.equal(header.lastElementChild, $("logout"), name)
    } else assert.equal($("logout"), null, name)
    button.click()
    assert.equal($("appMenu").hidden, false, name)
    assert.equal($("appRows").children.length, 6, name)
    assert.equal($("appRows").children[4].getAttribute("aria-current"), "page", name)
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
  const { $, window, document, errors } = await workspace(t, { reply: ({ path, method }) =>
    method === "GET" && path.endsWith("/messages") ? Response.json({ messages, thinking, context_usage: {
      model: "claude-opus-5-6", context_window: 200000, reply_budget: 16384, input_budget: 183616, used_tokens: 91808, utilization_pct: 50,
      level: "low", memories_included: 1, memories_total: 2, files_included: 0, files_total: 0, recent_messages: 1, summarized_messages: 0,
    } }) : undefined })
  $("newbots").click()
  $("panel").querySelector("form").elements.name.value = "Ada"
  $("panel").querySelector(".primary").click()
  await until(() => !$("composer").hidden && !$("thinking").hidden, "thinking")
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
  for (const text of [crisis, en.trust_safety_blocked, en.trust_approval_required, en.trust_uncertain, en.removed]) {
    const box = draw(note(text))
    assert.ok(visible(box).startsWith(text), text)
    assert.equal(box.querySelector("details"), null)
  }
  assert.deepEqual(errors, [])
})

test("chat status copy is plain in both languages", () => {
  const keys = Object.keys(en).filter(key => /^note[A-Z]/.test(key))
  assert.equal(keys.length, 7)
  for (const catalog of [en, es])
    for (const key of [...keys, "thinking", "readingFiles", "askingBot", "stillWorking", "checkingConnection", "connectionRetry", "details"])
      assert.doesNotMatch(catalog[key], /[\u2013\u2014]|token|HTTP|JSON|\bID\b/i, key)
})
