import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
import { JSDOM, ResourceLoader, VirtualConsole } from "jsdom"
register("../../scripts/loader.mjs", import.meta.url)
const { loginPage, pageFiles, ssoPage } = await import("../../src/ui.ts")
const { html } = await import("./page.mjs")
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
    list: ({ prefix = "", startAfter = "", end, reverse, limit } = {}) => {
      const rows = [...data].filter(([key]) => key.startsWith(prefix) && key > startAfter && (end === undefined || key < end)).sort()
      return (reverse ? rows.reverse() : rows).slice(0, limit)
    },
  }
}

const appIds = ["command-center", "core", "vibe", "pulse", "bots"]
/** The addresses that the operator configured. */
const appUrls = Object.fromEntries(appIds.map(id => [id, "https://" + id + ".test"]))

/** Files that the page asks for later, such as the words of another language. */
class Files extends ResourceLoader {
  async fetch(url) {
    const { pathname, search } = new URL(url), [text, , hash] = pageFiles()[pathname]
    assert.equal(search, "?v=" + hash)
    return Buffer.from(text)
  }
}

/** Opens a page against the real app, with a phone or desktop viewport. */
async function open(t, { page = html("en"), url = "https://bots.test/", phone = false, reply = () => undefined } = {}) {
  const db = memory()
  const app = new App(db, {}, async () => { throw Error("offline") })
  const calls = [], errors = [], times = [], marks = new Set()
  let closed = false
  const virtualConsole = new VirtualConsole()
  virtualConsole.on("jsdomError", error => { if (error.type !== "not implemented" && !/Not implemented|stylesheet/.test(error.message)) errors.push(error) })
  const dom = new JSDOM(page.replace(/<script src="\/blasto-ui\.js[^>]*><\/script>/, () => "<script>" + kit + "</script>")
    .replace(/<link rel="stylesheet"[^>]*>/, ""), {
    url, runScripts: "dangerously", resources: new Files(), pretendToBeVisual: true, virtualConsole,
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
      Object.assign(window.performance, {
        mark: name => { marks.add(name) }, clearMarks: name => { marks.delete(name) },
        getEntriesByName: name => marks.has(name) ? [{ name }] : [],
        measure: (name, start) => { assert.ok(start === undefined || marks.has(start), start); times.push(name) },
      })
      window.structuredClone = structuredClone
      window.CSS = { escape: String }
      for (const name of ["alert", "confirm", "prompt"]) window[name] = () => errors.push(Error("The browser's own " + name + " opened"))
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
        const { signal, ...rest } = init
        const call = { path, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined, signal }
        calls.push(call)
        const aborted = new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)))
        const respond = async () => {
          const req = new Request(new URL(path, "https://bots.test"), { ...rest, headers: { ...init.headers, "Accept-Language": "en" } })
          await app.hold(req)
          return app.fetch(req)
        }
        const res = await Promise.race([aborted, (async () => await reply(call) ?? await respond())()])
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
  return { window, document, $, calls, errors, times, db, toasts: () => Array.from(document.querySelectorAll(".toast-message"), x => x.textContent) }
}
async function workspace(t, options = {}) {
  const page = await open(t, options)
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
const shown = element => !element.closest("[hidden]")
/** Answers the shared question the way a person does, after checking its text and button. */
async function answer(document, yes, message, label) {
  const dialog = await until(() => document.querySelector("dialog.blasto-dialog"), message)
  assert.equal(document.querySelectorAll("dialog.blasto-dialog").length, 1)
  assert.equal(dialog.querySelector(".blasto-dialog-message").textContent, message)
  const [no, accept] = dialog.querySelectorAll("button")
  assert.equal(accept.textContent, label)
  if (yes) accept.click()
  else no.click()
  await until(() => !dialog.isConnected, "question closed")
  await wait(0)
}

test("the drawer opens from the menu or the bot name, locks scrolling and returns focus", async t => {
  const { $, document, window, errors } = await workspace(t, { phone: true })
  const sheet = $("navSheet"), menu = $("menu")
  assert.ok(sheet.contains($("nav")) && sheet.contains($("account")))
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
  const { $, document, window } = await workspace(t, { phone: true, page: html("en", appUrls) })
  const header = document.querySelector("header.blasto-topbar")
  assert.equal(header.firstElementChild, $("menu"))
  assert.deepEqual(Array.from(header.querySelectorAll("button,select,a")).filter(x => shown(x) && !x.closest("#appSwitch")),
    [$("menu"), header.querySelector(".blasto-topbar-brand"), $("botSwitch"), $("newChatTop"), $("logout")])
  $("menu").click()
  const apps = Array.from($("sheetApps").querySelectorAll("a"))
  assert.deepEqual(apps.map(app => app.dataset.blastoApp), appIds)
  assert.equal(apps[4].getAttribute("aria-current"), "page")
  apps[2].click()
  assert.deepEqual(window.visits, ["https://vibe.test/"], "Closing the drawer keeps the navigation")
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

test("the chat view keeps only the controls a conversation needs", async t => {
  const page = await workspace(t, { page: html("en", appUrls) })
  await createBot(page, "Ada")
  const { $, window, document } = page
  await until(() => !$("composer").hidden, "loaded chat")
  for (const id of ["settingsGear", "titleRow", "liveBrowser", "edit", "vibe", "pick", "createVibe",
    "speedMode", "contextMeter", "voice", "voiceBar", "workspace", "settingsNav", "schedules", "systemContext", "plans",
    "vibeActivity", "openRemote", "workers", "health", "vcs", "security", "waitlist", "walk", "licenseNav", "trustOpen", "sendOther"]) {
    assert.equal($(id), null, id)
  }
  assert.doesNotMatch(html("en"), /legacy_ui|data-hidden-feature|data-legacy-ui/)
  for (const id of ["logout", "newChat", "navSearch", "account", "draft", "attach", "send"]) assert.equal(shown($(id)), true, id)
  assert.ok($("helpOpen"))
  assert.equal(shown($("appSwitch").querySelector("button")), true)
  assert.equal($("appMenu").hidden, true)

  const draw = m => {
    const box = document.createElement("div")
    box.innerHTML = window.bubble({ id: "m", sender: "Ada", sender_type: "bot", text: "Done", created_at: Date.now(), ...m })
    document.body.append(box)
    return box
  }
  assert.equal(draw({ reply_count: 2 }).querySelector(".reply") !== null, true, "A message with replies keeps its thread link")
  assert.equal(draw({ to: "Bea" }).querySelector(".who").classList.contains("shown"), true, "A handoff says who is speaking")
  assert.match(html("en"), /<html lang="en" dir="ltr">/)
})

test("Settings shows only appearance, language, sending and account, and signs out", async t => {
  const { $, document, calls, window, errors } = await workspace(t, { page: html("en", appUrls) })
  assert.equal($("accountLabel").textContent, en.settings)
  assert.equal($("account").getAttribute("aria-label"), en.settings)
  $("account").click()
  assert.equal($("account").getAttribute("aria-expanded"), "true")
  $("settings").click()
  assert.equal($("accountMenu").hidden, true)
  const home = $("settingsHome"), rows = Array.from(home.children)
  assert.ok($("modal").open && $("modal").contains(home))
  assert.equal(rows.length, 6)
  rows.forEach((row, i) => assert.ok(row.textContent.startsWith([en.appearance, en.language, en.aiKeys, en.accountName, en.machines, en.moreInCore][i])))
  assert.deepEqual(Array.from(home.querySelectorAll("a"), a => a.getAttribute("href")),
    ["https://core.test/#machines", "https://core.test"])
  assert.deepEqual(Array.from(home.querySelectorAll("[data-blasto-theme-value]"), b => b.dataset.blastoThemeValue).sort(), ["dark", "light", "system"])
  const language = $("prefLanguage")
  language.value = "es"
  language.dispatchEvent(new window.Event("change"))
  await until(() => document.documentElement.lang === "es" && $("settingsHome")?.textContent.includes(es.appearance), "Spanish")
  assert.deepEqual(calls.find(c => c.path === "/api/settings" && c.method === "PUT").body, { preferred_language: "es" })
  assert.equal($("accountLabel").textContent, es.settings)
  assert.equal($("account").getAttribute("aria-label"), es.settings)
  assert.equal($("newChat").textContent, es.newChat)
  assert.equal($("signOutLabel").textContent, es.logout)
  $("settingsSignOut").click()
  await until(() => calls.some(c => c.path === "/api/logout" && c.method === "POST"), "sign out")
  assert.deepEqual(errors, [])
})

test("Help links open from the address", async t => {
  for (const hash of ["#help/docs", "#help/assistant"]) {
    const { $, document, errors } = await workspace(t, { url: "https://bots.test/" + hash })
    assert.ok($("helpOpen"))
    await until(() => document.querySelector("dialog[open]"), hash)
    assert.deepEqual(errors, [])
  }
})

test("settings keeps an unsent draft and restores chat navigation", async t => {
  const page = await workspace(t)
  const { $, window } = page
  await createBot(page, "Ada")
  $("draft").value = "Keep this draft"
  $("settings").click()
  await until(() => $("settingsHome"), "Settings view")
  $("modal").close()
  await until(() => !$("composer").hidden, "chat restored")
  assert.equal($("draft").value, "Keep this draft")
  const wide = window.matchMedia("(min-width: 1024px)")
  wide.matches = false
  wide.onchange()
  assert.equal($("navSheet").hidden, true, "A narrower window turns the sidebar into a drawer")
  assert.equal($("draft").value, "Keep this draft")
})

test("unread counts appear on the chat list", async t => {
  let unread = { total: 0, threads: {}, replies: {} }
  const page = await workspace(t, { reply: ({ path }) =>
    path === "/api/state/unread" ? Response.json(unread) : undefined })
  const { $ } = page
  for (const name of ["Ada", "Bea"]) await createBot(page, name)
  const ada = Array.from($("nav").querySelectorAll("[data-open]")).find(b => b.textContent.includes("Ada"))
  const bea = Array.from($("nav").querySelectorAll("[data-open]")).find(b => b.textContent.includes("Bea"))
  ada.click()
  await until(() => !$("composer").hidden, "Ada chat")
  unread = { total: 1, threads: { [bea.dataset.open]: 1 }, replies: {} }
  for (let i = 0; i < 80 && !$("nav").querySelector(`[data-unread="${bea.dataset.open}"]`)?.textContent; i++) await wait(100)
  assert.equal($("nav").querySelector(`[data-unread="${bea.dataset.open}"]`).textContent, "1")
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
  const { $, document, window, calls, toasts } = await workspace(t)
  $("newChat").click()
  $("pickNewBot").click()
  const form = $("panel").querySelector("form")
  form.elements.name.value = "Ada"
  form.elements.name.dispatchEvent(new window.Event("input", { bubbles: true }))
  assert.equal(form.dataset.formState, "dirty")
  $("newChat").click()
  $("newChat").click()
  assert.ok($("pickNewBot"), "Nothing moves before the answer")
  await answer(document, false, en.discardChanges, en.discard)
  assert.equal($("panel").hidden, false, "Declining keeps the form")
  assert.deepEqual([form.elements.name.value, form.dataset.formState], ["Ada", "dirty"])
  const save = form.querySelector(".primary")
  save.click()
  assert.equal(save.getAttribute("aria-busy"), "true")
  assert.equal(save.disabled, true)
  await until(() => toasts().includes(en.created), "success notice")
  assert.equal(calls.filter(c => c.path === "/api/bots" && c.method === "POST").length, 1)
  assert.match($("nav").textContent, /Ada/)
})

test("leaving unsaved work waits for the answer in every place that asks", async t => {
  const page = await workspace(t), { $, document, window, calls, errors } = page
  await createBot(page, "Ada")
  const change = field => { field.value = "Draft"; field.dispatchEvent(new window.Event("input", { bubbles: true })) }
  const ask = (yes, message = en.discardChanges, label = en.discard) => answer(document, yes, message, label)
  const edit = async () => {
    $("newChat").click()
    if (document.querySelector("dialog.blasto-dialog")) await ask(true)
    $("pickNewBot").click()
    const form = $("panel").querySelector("form")
    change(form.elements.name)
    return form
  }

  // The language list goes back to the current language. Nothing is saved.
  let form = await edit()
  $("language").value = "es"
  $("language").dispatchEvent(new window.Event("change", { bubbles: true }))
  await ask(false)
  assert.equal($("language").value, "en")
  assert.equal(calls.filter(c => c.path === "/api/settings" && c.method === "PUT").length, 0)

  // Signing out and closing the form keep it too.
  $("logout").click()
  await ask(false)
  assert.equal(calls.filter(c => c.path === "/api/logout").length, 0)
  form.querySelector("button").click()
  await ask(false)
  assert.deepEqual([$("panel").hidden, form.elements.name.value, form.dataset.formState], [false, "Draft", "dirty"])

  // A chat in the sidebar opens only after the answer, even when the list was drawn again meanwhile.
  const chat = () => $("nav").querySelector("[data-open]:not([data-open=setup])")
  const before = $("log").innerHTML
  chat().click()
  assert.equal($("log").innerHTML, before)
  chat().replaceWith(Object.assign(chat().cloneNode(true), { onclick: chat().onclick }))
  await ask(true)
  await until(() => !$("composer").hidden, "the chat")
  assert.notEqual(form.dataset.formState, "dirty")

  // Escape and the browser's own cancel leave a dialog open until the person agrees.
  $("newChat").click()
  $("pickNewGroup").click()
  const modal = $("modal"), group = modal.querySelector("form")
  change(group.elements.name)
  for (const event of [new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }), new window.Event("cancel", { cancelable: true })]) {
    ;(event.type === "cancel" ? modal : group.elements.name).dispatchEvent(event)
    assert.equal(event.defaultPrevented, true)
    // Cancelling the question itself is not held back.
    const own = new window.Event("cancel", { cancelable: true })
    document.querySelector("dialog.blasto-dialog").dispatchEvent(own)
    assert.equal(own.defaultPrevented, false)
    await ask(false)
    assert.deepEqual([modal.open, group.elements.name.value], [true, "Draft"])
  }
  group.querySelector("button").click()
  await ask(true)
  assert.equal(modal.open, false)
  assert.deepEqual(errors, [])
})

test("a stored AI key is cleared only after the person agrees", async t => {
  const page = await workspace(t, { reply: ({ path }) => path.startsWith("/api/ai/keys/")
    ? Response.json({ source: "user", configured: true, hint: "****abcd", user_override: true, global_configured: false }) : undefined })
  const { window, document, calls, errors } = page
  window.eval("openAiKeys()")
  const clear = await until(() => document.querySelector("#keyList .btn-danger:not([hidden])"), "clear button")
  await until(() => !clear.closest("[hidden]"), "loaded keys")
  const sent = () => calls.filter(c => c.method === "DELETE").length
  const message = en.aiConfirmUser.replace("{{provider}}", "OpenAI")
  clear.click()
  assert.equal(clear.getAttribute("aria-busy") === "true", false, "The button waits for the answer")
  await answer(document, false, message, en.aiClearUser)
  assert.equal(sent(), 0)
  clear.click()
  await answer(document, true, message, en.aiClearUser)
  await until(() => sent() === 1, "cleared")
  assert.deepEqual(errors, [])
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

test("settings opens at once", async t => {
  const { $ } = await workspace(t)
  $("settings").click()
  assert.equal($("modal").open, true)
  await until(() => $("settingsHome"), "settings")
})

test("every sidebar page and panel opens without a script error", async t => {
  const { $, errors, window } = await workspace(t)
  window.addEventListener("error", event => errors.push(event.error))
  for (const id of ["settings", "helpOpen"]) {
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

test("without other addresses the page links to no Blasto app and hides the switcher", async t => {
  const { $, document } = await workspace(t)
  $("settings").click()
  assert.ok($("settingsHome").textContent.includes(en.moreInCore))
  assert.deepEqual(Array.from($("settingsHome").querySelectorAll("a")), [])
  assert.equal($("appSwitch").querySelector("button").hidden, true)
  assert.equal(document.querySelector("a[href*='blasto.dev']"), null)
})

test("every Bots page has the same top bar and app switcher, signed in or out", async t => {
  const pages = [
    ["app", html("en", appUrls), true],
    ["login", loginPage(false, false, "en", "", "", appUrls), false],
    ["sso", ssoPage("en", "", "", appUrls), false],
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
        assert.deepEqual(window.visits, ["https://core.test/"], name)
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
  // The top bar and the phone menu each hold the control with its three choices.
  assert.deepEqual(Array.from(document.querySelectorAll("[data-blasto-theme-control]"), control => control.querySelectorAll("[data-blasto-theme-value]").length), [3, 3])
  assert.deepEqual(errors, [])
})

test("chat shows plain status and keeps technical detail in closed toggles", async t => {
  const now = Date.now()
  const other = "A note that the page does not know."
  const meta = { provider: "claude", model: "claude-opus-5-6", name: "Opus 5.6", family: "Claude", speed: "standard" }
  const user = { id: "u1", sender: "You", sender_type: "user", text: "Read this", created_at: now, attachments: [] }
  let messages = [user], thinking = true
  const page = await workspace(t, { reply: ({ path, method }) =>
    isRead({ path, method }) ? Response.json({ messages, thinking, context_usage: {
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

  const note = text => ({ id: text, sender: "System", sender_type: "system", text, created_at: now })
  const draw = m => {
    const box = document.createElement("div")
    box.innerHTML = window.bubble(m)
    return box
  }
  const reply = draw({ id: "b1", sender: "Ada", sender_type: "bot", text: "Done", created_at: now, meta, schedule_name: "Morning brief" })
  assert.equal(reply.querySelector("details.tech"), null)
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
  for (const text of [other, en.trust_approval_required, en.trust_uncertain, en.removed,
    en.replyRunning, en.replyModelOffline, en.replyNoWorker, en.replyQueued, en.replySlow, en.replyExpired, en.jobGone, en.noteAuth, en.noteWorker]) {
    const box = draw(note(text))
    assert.ok(visible(box).startsWith(text), text)
    assert.equal(box.querySelector("details"), null)
  }
  assert.deepEqual(errors, [])
})

test("archives, restores and deletes a conversation from the sidebar and header", async t => {
  for (const phone of [false, true]) {
    const page = await workspace(t, { phone })
    const { $, document, calls } = page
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
    $("chatMenu").querySelector("[data-chat-action=delete]").click()
    await answer(document, false, en.confirmDeleteConversation, en.deleteConversation)
    await until(() => !$("chatMenu") && $("nav").querySelector("[data-open='" + id + "']"), "delete cancelled")
    assert.equal(calls.filter(c => c.method === "DELETE").length, 0)
    $("chatMenuBtn").click()
    await until(() => $("chatMenu")?.querySelector("[data-chat-action=delete]"), "header menu again")
    $("chatMenu").querySelector("[data-chat-action=delete]").click()
    await answer(document, true, en.confirmDeleteConversation, en.deleteConversation)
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
  await until(() => page.$("send").dataset.label === en.queue, "queue button")
  const send = async button => {
    const before = page.calls.length
    page.$("draft").value = "Next step"
    button.click()
    return until(() => page.calls.slice(before).find(c => c.method === "POST" && c.path.endsWith("/messages")), "message")
  }
  return { page, chat, send }
}

test("while a bot replies, a new message always waits in the queue", async t => {
  const { page: { $, errors }, chat, send } = await replying(t)
  assert.equal($("send").disabled, false)
  assert.deepEqual([$("send").dataset.label, $("send").ariaLabel], [en.queue, en.queue])
  assert.equal((await send($("send"))).body.send_mode, "queue")
  await until(() => !$("send").disabled && $("draft").value === "" && !$("send").dataset.state, "first send", 500)
  assert.equal($("log").textContent.includes("Write a plan"), true, "The history stays")
  chat.thinking = false
  await until(() => $("send").dataset.label === undefined, "one send button", 500)
  assert.equal($("send").ariaLabel, en.send)
  assert.deepEqual(errors, [])
})

test("queued messages show in order and can be removed", async t => {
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
  const changes = calls.filter(c => c.path.includes("/queue/")).map(c => [c.method, c.path.split("/").at(-1), c.body])
  assert.deepEqual(changes, [["DELETE", "q0", undefined]])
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
  const send = form.lastChild.querySelector("button")
  await until(() => send.textContent === en.queue || send.dataset.label === en.queue, "thread queue", 500)
  assert.match(form.querySelector(".queued").textContent, /later/)
  form.querySelector("textarea").value = "Now"
  send.click()
  const { body } = await until(() => calls.find(c => c.method === "POST" && c.body?.parent_id === "u1"), "reply")
  assert.deepEqual([body.text, body.send_mode], ["Now", "queue"])
  assert.deepEqual(errors, [])
})

test("chat status copy is plain in both languages", () => {
  const keys = Object.keys(en).filter(key => /^note[A-Z]/.test(key))
  assert.equal(keys.length, 9)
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

test("opening a shared chat clears the previous draft and files", async t => {
  const page = await workspace(t)
  const { $, window } = page
  await createBot(page, "Ada")
  $("draft").value = "Private draft"
  const { space } = await window.api("spaces", "POST", { name: "Team", description: "", scope: "workspace" })
  await window.load()
  await window.openSpace(space.id)
  await until(() => $("topTitle").textContent === "Team", "shared chat")
  assert.equal($("draft").value, "")
  assert.equal($("attachments").hidden, true)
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

/** A window that can move to the background and back. */
function tabs({ window, document }) {
  let hidden = false
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden })
  return value => {
    hidden = value
    document.dispatchEvent(new window.Event("visibilitychange"))
  }
}
const isRead = c => c.method === "GET" && /\/messages(\?|$)/.test(c.path)
const isSend = c => c.method === "POST" && c.path.endsWith("/messages")
const held = () => {
  const gate = {}
  gate.answer = new Promise(resolve => { gate.open = (body, status = 200) => resolve(Response.json(body, { status })) })
  return gate
}

test("the page starts with one request per answer, side by side", async t => {
  const state = held()
  let blocked = true
  const { $, calls, errors } = await open(t, { reply: ({ path }) => path === "/api/state" && blocked ? state.answer.then(() => undefined) :
    path === "/api/app-switcher" ? Response.json({ switcher: { revision: 1, entitled_apps: [] } }) : undefined })
  await until(() => calls.some(c => c.path === "/api/state"), "state")
  assert.ok(calls.some(c => c.path === "/api/spaces"), "Shared chats do not wait for the state")
  blocked = false
  state.open({})
  await until(() => $("newChat"), "sidebar")
  await until(() => calls.some(c => c.path === "/api/state/unread"), "first read")
  for (const path of ["/api/state", "/api/spaces", "/api/app-switcher", "/api/profile/theme"])
    assert.equal(calls.filter(c => c.path === path).length, 1, path)
  assert.deepEqual(errors, [])
})

test("shared chats are listed after a reload even when the open chat is already a recent one", async t => {
  const page = await workspace(t, { reply: ({ path, method }) => path === "/api/spaces" && method === "GET"
    ? Response.json({ spaces: [{ id: "s1", name: "Launch team", can_post: true }] }) : undefined })
  await until(() => page.$("nav").textContent.includes("Launch team"), "shared chat")
  assert.deepEqual(page.errors, [])
})

test("a hidden tab reads only unread counts, and coming back reads the chat at once", async t => {
  const page = await workspace(t)
  const { $, window, calls } = page
  await createBot(page, "Ada")
  await until(() => !$("send").disabled, "ready")
  const hide = tabs(page)
  hide(true)
  assert.equal(window.eval("pace(true)"), 60000)
  let before = calls.length
  await window.eval("poll(version)")
  assert.deepEqual(calls.slice(before).map(c => c.path), ["/api/state/unread"])
  before = calls.length
  hide(false)
  assert.equal(calls.slice(before).filter(isRead).length, 1)
  assert.deepEqual([window.eval("pace(true)"), window.eval("pace(false)")], [1500, 6000])
})

test("chat reads never overlap, and a request made meanwhile runs right after", async t => {
  let gate
  const page = await workspace(t, { reply: c => isRead(c) && gate ? gate.answer : undefined })
  const { $, window, calls } = page
  await createBot(page, "Ada")
  await until(() => !$("send").disabled, "ready")
  gate = held()
  const before = calls.length, reads = () => calls.slice(before).filter(isRead).length
  window.eval("poll(version);poll(version);poll(version)")
  await wait(30)
  assert.equal(reads(), 1)
  const first = gate
  gate = undefined
  first.open({ messages: [], thinking: false })
  await until(() => reads() === 2, "one more read")
  await wait(50)
  assert.equal(reads(), 2)
})

/** Gives the chat list a size, because jsdom has no layout. Every message is 100 pixels high. */
function layout({ $, window }) {
  const log = $("log")
  Object.defineProperty(log, "scrollHeight", { get: () => log.children.length * 100 })
  window.Element.prototype.getBoundingClientRect = function () {
    const top = this.parentNode === log ? [...log.children].indexOf(this) * 100 - log.scrollTop : 0
    return { top, bottom: top + 100 }
  }
  return log
}

test("a chat opens with its newest messages, loads older ones in place and then reads only changes", async t => {
  const page = await workspace(t)
  const { $, window, calls, errors, db } = page
  const log = layout(page), shown = () => Array.from(log.querySelectorAll(".bubble"), x => Number(x.textContent.match(/\d+/)[0]))
  const add = (from, to) => {
    for (let i = from; i <= to; i++) db.put("msg/engineer/" + String(i).padStart(16, "0"), { id: "m" + i, thread: "engineer", sender_type: "user",
      sender: "You", text: String(i), hop: 0, created_at: new Date(1.7e12 + i).toISOString() })
    db.put("seq", to)
  }
  add(1, 120)
  const reads = () => calls.filter(c => isRead(c) && c.path.includes("/engineer/")).map(c => c.path.split("?")[1])
  window.select("engineer")
  await until(() => shown().length === 50, "newest page")
  assert.deepEqual([shown()[0], shown().at(-1), log.scrollTop], [71, 120, 5000])
  assert.deepEqual(reads(), ["limit=50"])
  // Coming near the top brings the page before it. The message on the screen keeps its place.
  log.scrollTop = 300
  const reading = log.children[3]
  log.dispatchEvent(new window.Event("scroll"))
  assert.equal(log.dataset.older, en.loadingNow)
  log.dispatchEvent(new window.Event("scroll"))
  await until(() => shown().length === 100, "older page")
  assert.equal(reading.getBoundingClientRect().top, 0)
  assert.equal(log.dataset.older, undefined)
  await wait(20)
  assert.deepEqual([shown()[0], reads().length], [21, 2], "One read at a time, and none while the reader is far from the top")
  // The next read asks only for changes.
  add(121, 121)
  await window.eval("poll(version)")
  assert.match(reads().at(-1), /^after=/)
  assert.deepEqual([shown().length, shown()[0], shown().at(-1)], [101, 21, 121])
  log.scrollTop = 0
  log.dispatchEvent(new window.Event("scroll"))
  await until(() => shown().length === 121, "first page")
  log.scrollTop = 0
  log.dispatchEvent(new window.Event("scroll"))
  await wait(20)
  assert.equal(reads().length, 4, "Nothing is left to load")
  // A reply on a message that is loaded shows its count, wherever it is.
  window.eval("api('threads/engineer/messages','POST',{text:'Reply',parent_id:'m5'})")
  await until(() => db.get("replies/engineer"), "reply")
  await window.eval("poll(version)")
  assert.match(log.children[4].textContent, /1/)
  assert.ok(log.querySelector('[data-reply="m5"]'))
  assert.equal(shown().length, 121)
  // Coming back shows everything that was loaded, then asks for changes.
  window.select("chief")
  window.select("engineer")
  assert.equal(shown().length, 121)
  await until(() => !$("send").disabled, "read again")
  assert.match(reads().at(-1), /^after=/)
  assert.deepEqual(errors, [])
})

test("a chat that started over is replaced, and short pages load older ones until the screen is full", async t => {
  const messages = Array.from({ length: 60 }, (_, i) => ({ id: "m" + i, sender_type: "user", sender: "You", text: "Line " + i, created_at: new Date(1.7e12 + i).toISOString() }))
  let answer = { messages: messages.slice(50), has_more: true, cursor: "a", thinking: false }
  const page = await workspace(t, { reply: c => !isRead(c) ? undefined : Response.json(c.path.includes("before=m50")
    ? { messages: messages.slice(0, 50), has_more: false, cursor: "old", thinking: false } : answer) })
  const { $, window, calls } = page
  window.select("chief")
  await until(() => $("log").querySelectorAll(".bubble").length === 60, "both pages")
  answer = { messages: [], cursor: "b", thinking: false }
  await window.eval("poll(version)")
  assert.match(calls.filter(isRead).at(-1).path, /after=a$/, "An older page never moves the cursor back")
  answer = { messages: [{ ...messages[3], text: "Changed", reply_count: 2 }, { ...messages[1], id: "unknown" }, { ...messages[59], id: "new", text: "New" }], cursor: "c", thinking: false }
  await window.eval("poll(version)")
  const text = $("log").textContent
  assert.match(text, /Changed/)
  assert.match(text, /New/)
  assert.equal($("log").querySelectorAll(".bubble").length, 61, "A changed message that is not loaded stays out")
  answer = { reset: true, messages: [messages[0]], has_more: false, cursor: "d", thinking: false }
  await window.eval("poll(version)")
  assert.equal($("log").querySelectorAll(".bubble").length, 1)
})

test("a change to an older message is kept while the page that holds it is still on its way", async t => {
  const page = await workspace(t), { $, window, calls, errors, db } = page
  const log = layout(page), count = id => log.querySelector('[data-reply="' + id + '"]')?.textContent
  for (let i = 1; i <= 120; i++) db.put("msg/engineer/" + String(i).padStart(16, "0"), { id: "m" + i, thread: "engineer", sender_type: "user",
    sender: "You", text: "Line " + i, hop: 0, created_at: new Date(1.7e12 + i).toISOString() })
  db.put("seq", 120)
  // The server answers the older page at once, but the answer takes a while to arrive.
  const request = window.fetch
  let arrive
  const slow = new Promise(resolve => { arrive = resolve })
  window.fetch = async (path, init) => {
    const res = await request(path, init)
    if (path.endsWith("before=m71")) await slow
    return res
  }
  const reply = parent_id => window.eval("api('threads/engineer/messages','POST',{text:'Reply',parent_id:'" + parent_id + "'})")
  window.select("engineer")
  await until(() => log.querySelectorAll(".bubble").length === 50, "newest page")
  log.scrollTop = 0
  log.dispatchEvent(new window.Event("scroll"))
  await until(() => calls.some(c => c.path.endsWith("before=m71")), "older page asked for")
  await wait(20)
  // One change is in the page on its way, the other in the page before that one. Both reach the page first.
  await reply("m40")
  await reply("m10")
  await window.eval("poll(version)")
  assert.equal(log.querySelectorAll(".bubble").length, 50, "Neither message is loaded yet")
  arrive()
  await until(() => log.querySelectorAll(".bubble").length === 100, "older page")
  assert.match(count("m40"), /^1/, "The new count, not the one the page was sent with")
  assert.equal(log.querySelectorAll("[data-reply]").length, 1)
  // It was used once. From here on newer changes win.
  assert.deepEqual(window.eval("[...opened.get('engineer').skipped.keys()].join()"), "m10")
  await reply("m40")
  await window.eval("poll(version)")
  assert.match(count("m40"), /^2/)
  log.scrollTop = 0
  log.dispatchEvent(new window.Event("scroll"))
  await until(() => log.querySelectorAll(".bubble").length === 120, "first page")
  assert.match(count("m10"), /^1/)
  assert.equal(window.eval("opened.get('engineer').skipped.size"), 0)
  assert.deepEqual(errors, [])
})

const line = (id, text = id, more) => ({ id, sender: "You", sender_type: "user", text, created_at: new Date(1.7e12 + Number(id.slice(1))).toISOString(), ...more })
const spoken = (id, text, more) => line(id, text, { sender: "Ada", sender_type: "bot", ...more })
const pointer = (page, element, pointerType = "mouse") => {
  const event = new page.window.Event("pointerover", { bubbles: true })
  event.pointerType = pointerType
  element.dispatchEvent(event)
}

test("only new and changed messages are drawn again", async t => {
  const human_question = { question: "Which one?", options: [{ value: "a", label: "A" }], input_type: "text" }
  const chat = { messages: [line("m1"), spoken("m2", "**Done**"), line("m3"), spoken("m4", "Which one?", { human_question })], thinking: false }
  const page = await workspace(t, { reply: c => isRead(c) ? Response.json(chat) : undefined })
  const { $, window, errors } = page
  await createBot(page, "Ada")
  await until(() => $("log").children.length === 4, "chat")
  const [one, two, three, four] = $("log").children
  four.querySelector("[name=value]").value = "Half an answer"
  chat.messages = [chat.messages[0], { ...chat.messages[1], reply_count: 2 }, ...chat.messages.slice(2), spoken("m5", "One more thing")]
  await window.eval("poll(version)")
  const now = [...$("log").children]
  assert.equal(now.length, 5)
  assert.deepEqual([now[0] === one, now[1] === two, now[2] === three, now[3] === four], [true, false, true, true])
  assert.match(now[1].textContent, /2/)
  assert.equal(four.querySelector("[name=value]").value, "Half an answer")
  assert.equal(four.querySelectorAll("form").length, 1)
  // An answer closes the question.
  chat.messages = [...chat.messages, line("m6", "A")]
  await window.eval("poll(version)")
  assert.equal($("log").querySelector("form"), null)
  assert.equal($("log").children[3], four)
  chat.messages = []
  await window.eval("poll(version)")
  assert.equal($("log").querySelectorAll(".bubble").length, 0)
  assert.ok($("log").querySelector(".empty"))
  assert.deepEqual(errors, [])
})

test("a reader who scrolled up stays there, and every chat keeps its place, text and files", async t => {
  for (const lang of ["en", "es"]) {
    const chats = { chief: [], engineer: [] }
    for (let i = 1; i <= 30; i++) for (const id in chats) chats[id].push(line("m" + i, id + " " + i))
    const page = await workspace(t, { page: html(lang), reply: c => isRead(c) ? Response.json({ messages: chats[c.path.split("/")[3]], thinking: false }) : undefined })
    const { $, window } = page, log = layout(page)
    window.applyLanguage(lang)
    window.select("chief")
    await until(() => !$("send").disabled && log.children.length === 30, "chat")
    assert.equal(log.scrollTop, 3000)
    assert.equal($("toEnd").hidden, true)
    log.scrollTop = 1040
    log.dispatchEvent(new window.Event("scroll"))
    assert.equal($("toEnd").hidden, false)
    assert.equal($("toEnd").getAttribute("aria-label"), catalogs[lang].toNewest)
    chats.chief = [...chats.chief, line("m31")]
    await window.eval("poll(version)")
    assert.deepEqual([log.children.length, log.scrollTop], [31, 1040])
    $("draft").value = "For later"
    window.eval("pending=[{file:new File(['x'],'note.txt')}];drawFiles()")
    window.select("engineer")
    await until(() => !$("send").disabled && log.children.length === 30, "other chat")
    assert.deepEqual([$("draft").value, $("attachments").hidden, log.scrollTop, $("toEnd").hidden], ["", true, 3000, true])
    // A new message at the end is followed.
    chats.engineer = [...chats.engineer, line("m31")]
    await window.eval("poll(version)")
    assert.equal(log.scrollTop, 3100)
    window.select("chief")
    assert.deepEqual([$("draft").value, log.children.length, log.scrollTop], ["For later", 31, 1040])
    assert.match($("attachments").textContent, /note\.txt/)
    $("toEnd").click()
    assert.equal(log.scrollTop, 3100)
    // A failure from before goes above the text written since.
    window.select("engineer")
    window.giveBack("chief", "Sent first", [])
    window.select("chief")
    assert.equal($("draft").value, "Sent first\nFor later")
  }
})

test("system notices follow a language change, from English to Spanish and back", async t => {
  const page = await workspace(t), { $, window, document, db } = page
  await createBot(page, "Ada")
  await until(() => !$("send").disabled, "ready")
  const id = window.eval("current.id")
  db.put("msg/" + id + "/0000000000000001", { id: "n1", thread: id, sender_type: "system", sender: "System", text: en.databaseUnavailable, created_at: new Date().toISOString() })
  db.put("seq", 1)
  await window.eval("poll(version)")
  assert.match($("log").textContent, new RegExp(en.databaseUnavailable.slice(0, 20)))
  for (const [lang, from, to] of [["es", en, es], ["en", es, en]]) {
    $("language").value = lang
    await window.eval("changeLanguage($('language'))")
    assert.equal(document.documentElement.lang, lang)
    await until(() => $("log").textContent.includes(to.databaseUnavailable), "notice in " + lang)
    assert.equal($("log").textContent.includes(from.databaseUnavailable), false)
    assert.equal($("log").querySelectorAll(".note").length, 1)
  }
})

test("a chat starts loading when the pointer rests on it or a finger touches it", async t => {
  const page = await workspace(t)
  const { $, window, calls, db } = page
  window.select("chief")
  await until(() => !$("send").disabled, "ready")
  for (const id of ["engineer", "chief"]) db.put("msg/" + id + "/0000000000000001", { id: "m1", thread: id, sender_type: "user", sender: "You", text: "Hello " + id, created_at: new Date().toISOString() })
  db.put("seq", 1)
  const button = id => $("nav").querySelector("[data-open=" + id + "]")
  const reads = () => calls.filter(c => isRead(c) && c.path.includes("/engineer/")).map(c => c.path.split("?")[1])
  // Passing over it is not enough.
  pointer(page, button("engineer"))
  pointer(page, button("chief"))
  await wait(120)
  assert.deepEqual(reads(), [])
  pointer(page, button("engineer").querySelector(".t"))
  await until(() => window.eval("opened.has('engineer')"), "loaded early")
  assert.deepEqual(reads(), ["limit=50"])
  assert.match($("topTitle").textContent, /Chief|Jefe/)
  button("engineer").click()
  assert.match($("log").textContent, /Hello engineer/, "The chat is there at once")
  await until(() => !$("send").disabled, "current")
  assert.match(reads()[1], /^after=/)
  // A chat opened while it loads does not ask twice.
  window.eval("opened.delete('chief')")
  const before = calls.length
  window.eval("prepare('chief')")
  window.select("chief")
  await until(() => !$("send").disabled, "ready again")
  assert.equal(calls.slice(before).filter(isRead).length, 1)
  window.eval("opened.delete('engineer')")
  pointer(page, button("engineer"), "touch")
  await until(() => window.eval("opened.has('engineer')"), "touched")
  // Setup is not a conversation.
  pointer(page, button("setup"), "touch")
  await wait(20)
  assert.equal(calls.some(c => c.path.includes("/setup/")), false)
})

test("a chat shows outlines while it loads, and other views wait before they show progress", async t => {
  for (const lang of ["en", "es"]) {
    const gate = held()
    const page = await workspace(t, { page: html(lang), reply: c => isRead(c) && c.path.includes("/engineer/") ? gate.answer : undefined })
    const { $, window } = page
    window.applyLanguage(lang)
    window.select("engineer")
    const outline = $("log").querySelector(".outline")
    assert.equal(outline.getAttribute("aria-label"), catalogs[lang].loadingNow)
    assert.equal(outline.getAttribute("role"), "status")
    gate.open({ messages: [line("m1")], thinking: false })
    await until(() => $("log").querySelector(".bubble"), "chat")
    assert.equal($("log").querySelector(".outline"), null)
    window.eval("showLoading($('live'))")
    assert.ok($("live").firstChild.classList.contains("late"))
  }
})

test("archive shows at once and goes back with a message after a failure", async t => {
  let gate
  const page = await workspace(t, { reply: c => /\/(un)?archive$/.test(c.path) ? gate.answer : undefined })
  const { $, window, calls, toasts } = page
  await createBot(page, "Ada")
  await until(() => !$("send").disabled, "ready")
  const id = window.eval("current.id"), row = () => $("nav").querySelector("[data-open='" + id + "']")
  const choose = action => {
    $("nav").querySelector("[data-chat-menu='" + id + "']").click()
    $("chatMenu").querySelector("[data-chat-action=" + action + "]").click()
  }
  $("draft").value = "Not sent"
  gate = held()
  choose("archive")
  await until(() => calls.some(c => c.path.endsWith("/archive")), "asked")
  assert.equal(row(), null)
  assert.notEqual(window.eval("current.id"), id)
  assert.equal($("draft").value, "")
  gate.open({ error: "Broken" }, 500)
  await until(() => row(), "back in the list")
  assert.equal(window.eval("current.id"), id)
  assert.equal($("draft").value, "Not sent")
  assert.ok(toasts().includes("Broken"))
  gate = held()
  choose("archive")
  await wait(0)
  assert.equal(row(), null)
  gate.open({ ok: true })
  await until(() => toasts().includes(en.archivedDone), "archived")
  $("archivedToggle").click()
  gate = held()
  choose("unarchive")
  await wait(0)
  assert.equal(row(), null)
  gate.open({ error: "Later" }, 503)
  await until(() => row(), "archived again")
})

test("an approval closes its question at once, and a failure is shown where the action started", async t => {
  let status = 200
  const gate = [], approval = { id: "a1", status: "pending", preview: { summary: "Send the report" } }
  const page = await workspace(t, { reply: c => {
    if (c.path.includes("/trust/approvals/")) { const g = held(); gate.push(g); return g.answer }
    if (isSend(c)) return Response.json(c.body.approval_id ? { id: "sent" } : { error: "Approval needed", code: "approval_required", approval }, { status: c.body.approval_id ? status : 409 })
  } })
  const { $, calls } = page
  await createBot(page, "Ada")
  await until(() => !$("send").disabled, "ready")
  const ask = async button => {
    $("draft").value = "Send it"
    $("send").click()
    await until(() => $("modal").open && $(button), "question")
    assert.match($("modal").textContent, /Send the report/)
    $(button).click()
    assert.equal($("modal").open, false, "The answer counts at once")
    return until(() => gate.shift(), "answer")
  }
  ;(await ask("trustApprove")).open({ approval: { ...approval, status: "approved" } })
  await until(() => calls.some(c => isSend(c) && c.body.approval_id === "a1"), "sent")
  await until(() => !$("send").disabled, "ready again")
  ;(await ask("trustApprove")).open({ error: "Expired" }, 410)
  await until(() => $("composer").textContent.includes("Expired"), "explained")
  assert.equal($("draft").value, "Send it")
  ;(await ask("trustDeny")).open({ approval: { ...approval, status: "denied" } })
  await until(() => $("composer").textContent.includes(en.trust_cancelled), "cancelled")
  assert.equal(calls.filter(c => isSend(c) && c.body.approval_id).length, 1)
})

test("loading the workspace again keeps saved chats of the same person only", async t => {
  const page = await workspace(t), { window } = page
  await createBot(page, "Ada")
  await until(() => window.eval("opened.has(current.id)"), "saved")
  window.eval("opened.set('gone',{messages:[]});unsent.set('chief',{draft:'Mine',files:[]})")
  await window.eval("load()")
  assert.equal(window.eval("opened.has(current.id)"), true)
  assert.equal(window.eval("opened.has('gone')"), false)
  assert.equal(window.eval("unsent.has('chief')"), true)
  page.$("draft").value = "Mine too"
  window.eval("state.user_id='someone-else'")
  await window.eval("load()")
  assert.equal(window.eval("unsent.size"), 0)
  assert.equal(page.$("draft").value, "")
})

test("a message on its way stays at the end while older messages arrive", async t => {
  const page = await workspace(t), { $, window, calls, errors, db } = page
  const log = layout(page)
  for (let i = 1; i <= 120; i++) db.put("msg/engineer/" + String(i).padStart(16, "0"), { id: "m" + i, thread: "engineer", sender_type: "user",
    sender: "You", text: "Line " + i, hop: 0, created_at: new Date(1.7e12 + i).toISOString() })
  db.put("seq", 120)
  const request = window.fetch
  let arrive, accept
  const older = new Promise(resolve => { arrive = resolve }), sent = new Promise(resolve => { accept = resolve })
  window.fetch = async (path, init) => {
    if (path.endsWith("before=m71")) await older
    if (init?.method === "POST" && path.endsWith("threads/engineer/messages")) await sent
    return request(path, init)
  }
  const bubbles = () => [...log.querySelectorAll(".bubble")]
  window.select("engineer")
  await until(() => bubbles().length === 50, "newest page")
  log.scrollTop = 0
  log.dispatchEvent(new window.Event("scroll"))
  $("draft").value = "On its way"
  $("send").click()
  const message = bubbles().at(-1)
  assert.equal(message.getAttribute("aria-busy"), "true")
  arrive()
  await until(() => bubbles().length > 51, "older page")
  assert.equal(bubbles().at(-1), message, "It stays, after all others")
  assert.equal(message.getAttribute("aria-busy"), "true")
  accept()
  await until(() => !message.isConnected, "read again")
  assert.equal(bubbles().filter(node => /On its way/.test(node.textContent)).length, 1)
  assert.deepEqual(errors, [])
})

test("a sent message shows at once and stays until the chat is read again", async t => {
  const send = held()
  const messages = []
  const page = await workspace(t, { reply: c => isSend(c) ? send.answer : isRead(c) ? Response.json({ messages, thinking: false }) : undefined })
  const { $, errors } = page
  await createBot(page, "Ada")
  await until(() => $("log").querySelector(".empty"), "empty chat")
  $("draft").value = "Hello <b>Ada</b>"
  $("send").click()
  const bubble = $("log").querySelector(".bubble.user")
  assert.match(bubble.textContent, /Hello <b>Ada<\/b>/)
  assert.equal(bubble.getAttribute("aria-busy"), "true")
  assert.equal($("log").querySelector(".empty").hidden, true)
  assert.equal($("draft").value, "")
  $("draft").value = "Next thought"
  messages.push({ id: "u1", sender: "You", sender_type: "user", text: "Hello <b>Ada</b>", created_at: Date.now() })
  send.open({ id: "u1" })
  await until(() => !bubble.isConnected, "read again")
  assert.equal($("log").querySelectorAll(".bubble").length, 1, "The message is never shown twice")
  assert.equal($("draft").value, "Next thought", "What was typed meanwhile stays")
  assert.deepEqual(errors, [])
})

test("a failed message leaves the chat and comes back with files and later text", async t => {
  const send = held()
  const page = await workspace(t, { reply: c => isSend(c) ? send.answer :
    c.path === "/api/attachments" ? Response.json({ attachment: { id: "f1" } }) : undefined })
  // Uploads carry FormData, which the harness cannot parse as JSON.
  const { $, window, calls } = page, request = window.fetch
  window.fetch = (path, init) => request(path, init?.body instanceof window.FormData ? { ...init, body: undefined } : init)
  await createBot(page, "Ada")
  await until(() => !$("send").disabled, "ready")
  window.eval("addFiles([new File(['hello'],'note.txt',{type:'text/plain'})])")
  $("draft").value = "First"
  $("send").click()
  assert.match($("log").querySelector(".bubble.user").textContent, /First.*note\.txt/s)
  assert.equal($("attachments").hidden, true)
  await until(() => calls.some(isSend), "sending")
  $("draft").value = "Second"
  send.open({ error: "Broken" }, 500)
  await until(() => !$("log").querySelector(".bubble"), "removed")
  assert.equal($("draft").value, "First\nSecond")
  assert.match($("attachments").textContent, /note\.txt/)
  assert.equal($("log").querySelector(".empty").hidden, false)
  await until(() => $("composer").querySelector(".action-error:not([hidden])"), "error")
  assert.equal($("composer").querySelectorAll(".action-error:not([hidden])").length, 1)
})

test("a message that fails after leaving the chat waits in that chat only", async t => {
  const send = held()
  const page = await workspace(t, { reply: c => isSend(c) ? send.answer : undefined })
  const { $, window, calls } = page
  await createBot(page, "Ada")
  await until(() => !$("send").disabled, "ready")
  const id = window.eval("current.id")
  $("draft").value = "For Ada"
  $("send").click()
  await until(() => calls.some(isSend), "sending")
  window.select("chief")
  send.open({ error: "Broken" }, 500)
  await until(() => window.eval("unsent.size") === 1, "kept")
  assert.equal($("draft").value, "")
  window.select(id)
  assert.equal($("draft").value, "For Ada")
  assert.equal(window.eval("unsent.size"), 0)
})

test("while a bot replies, a new message appears in the queue at once and leaves it after a failure", async t => {
  const { page: { $, window }, chat } = await replying(t)
  const send = held(), request = window.fetch
  window.fetch = (path, init) => init?.method === "POST" && path.endsWith("/messages") ? send.answer : request(path, init)
  $("draft").value = "Later"
  $("send").click()
  assert.equal($("queued").hidden, false)
  assert.match($("queued").textContent, /Later/)
  assert.doesNotMatch($("log").textContent, /Later/)
  send.open({ error: "Full" }, 400)
  await until(() => $("queued").hidden, "removed")
  assert.equal($("draft").value, "Later")
  assert.equal(chat.messages.length, 1)
})

test("a chat opened before shows at once, and access that ended clears it", async t => {
  let gate, status = 200
  const text = "Kept answer"
  const messages = [{ id: "b1", sender: "Ada", sender_type: "bot", text, created_at: Date.now() }]
  const page = await workspace(t, { reply: c => !isRead(c) || c.path.includes("/chief/") ? undefined :
    gate ? gate.answer : Response.json(status === 200 ? { messages, thinking: false } : { error: "Not found" }, { status }) })
  const { $, window, errors } = page
  await createBot(page, "Ada")
  await until(() => $("log").textContent.includes(text), "first visit")
  const id = window.eval("current.id")
  window.select("chief")
  assert.doesNotMatch($("log").textContent, /Kept answer/)
  await until(() => !$("send").disabled, "other chat")
  gate = held()
  window.select(id)
  assert.match($("log").textContent, /Kept answer/)
  assert.equal($("send").disabled, true, "Sending waits for the current state")
  gate.open({ error: "Not found" }, 404)
  await until(() => !$("log").textContent.includes(text), "cleared")
  assert.equal(window.eval("opened.has(current.id)"), false)
  assert.deepEqual(errors, [])
})

test("a reply in a thread shows at once and comes back after a failure", async t => {
  const { page: { $, window }, chat } = await replying(t)
  chat.thinking = false
  chat.parent = chat.messages[0]
  chat.messages = [{ id: "b1", sender: "Ada", sender_type: "bot", text: "Done", created_at: Date.now() }]
  window.openThread("u1")
  await until(() => $("panel").textContent.includes("Done"), "thread")
  const send = held(), request = window.fetch
  window.fetch = (path, init) => init?.method === "POST" && path.endsWith("/messages") ? send.answer : request(path, init)
  const form = $("panel").querySelector("form"), text = form.querySelector("textarea")
  text.value = "Thanks"
  form.lastChild.querySelector("button").click()
  assert.equal(text.value, "")
  assert.match($("panel").querySelector("[aria-busy=true].bubble").textContent, /Thanks/)
  send.open({ error: "Broken" }, 400)
  await until(() => text.value === "Thanks", "given back")
  assert.equal($("panel").querySelectorAll(".bubble").length, 2)
})

test("the words of a reply show as they arrive, and the finished message takes their place", async t => {
  for (const lang of ["en", "es"]) {
    const gates = [], first = { messages: [line("m1")], cursor: "a", thinking: true }
    const page = await workspace(t, { page: html(lang), reply: c => {
      if (!isRead(c) || !c.path.includes("/engineer/")) return
      if (!c.path.includes("&wait=")) return Response.json(first)
      gates.push({ ...held(), path: c.path })
      return gates.at(-1).answer
    } })
    const { $, window, calls, errors } = page
    window.applyLanguage(lang)
    const log = layout(page), bubbles = () => [...log.querySelectorAll(".bubble")], label = () => $("thinkingLabel").textContent
    const writing = text => ({ bot_id: "engineer", sender: "Engineer", text })
    window.select("engineer")
    await until(() => gates.length === 1, "the server holds the next read")
    assert.match(gates[0].path, /\?after=a&wait=6$/)
    assert.equal(label(), catalogs[lang].thinking)
    const unread = () => calls.filter(c => c.path === "/api/state/unread").length, counts = unread()

    gates[0].open({ messages: [], cursor: "b", thinking: true, writing: writing("Here is **the") })
    await until(() => bubbles().length === 2, "first words")
    assert.equal(label(), catalogs[lang].writing)
    assert.equal(bubbles()[1].querySelector(".who").textContent, "Engineer")
    await until(() => gates.length === 2, "the next read starts at once")
    const mine = bubbles()[0]
    gates[1].open({ messages: [], cursor: "c", thinking: true, writing: writing("Here is **the plan**") })
    await until(() => bubbles()[1].querySelector("strong")?.textContent === "the plan", "more words")
    assert.equal(bubbles()[0], mine, "Only the words are drawn again")
    // Screen readers hear one short phrase, not every word.
    for (let node = bubbles()[1]; node.getAttribute; node = node.parentNode) assert.equal(node.getAttribute("aria-live") ?? node.getAttribute("role"), null)
    assert.equal(unread(), counts, "The counts are not read for every word")

    await until(() => gates.length === 3, "third read")
    gates[2].open({ messages: [spoken("m2", "Here is **the plan**")], cursor: "d", thinking: false })
    await until(() => $("thinking").hidden, "finished")
    assert.deepEqual(bubbles().map(b => b.querySelector(".who").textContent), [catalogs[lang].you, "Ada"])
    await until(() => unread() === counts + 1, "The counts follow the message")
    await wait(50)
    assert.equal(gates.length, 3, "Nothing is held while no bot replies")
    assert.deepEqual(errors, [])
  }
})

test("words that arrive do not move what the reader looks at", async t => {
  const messages = Array.from({ length: 20 }, (_, i) => line("m" + (i + 1))), gates = []
  const page = await workspace(t, { reply: c => {
    if (!isRead(c) || !c.path.includes("/engineer/")) return
    if (!c.path.includes("&wait=")) return Response.json({ messages, cursor: "a", thinking: true })
    gates.push(held())
    return gates.at(-1).answer
  } })
  const log = layout(page), writing = text => ({ bot_id: "engineer", sender: "Engineer", text })
  page.window.select("engineer")
  await until(() => gates.length === 1, "first")
  log.scrollTop = 550
  gates[0].open({ messages: [], cursor: "b", thinking: true, writing: writing("One") })
  await until(() => gates.length === 2, "second")
  assert.equal(log.scrollTop, 550)
  // Someone who reads the words stays with them when the message is finished.
  log.scrollTop = 2010
  gates[1].open({ messages: [spoken("m21", "One two")], cursor: "c", thinking: false })
  await until(() => page.$("thinking").hidden, "finished")
  assert.equal(log.scrollTop, 2010)
})

test("leaving a chat or sending a message ends the read that waits", async t => {
  const waits = []
  const page = await workspace(t, { reply: c => {
    if (!isRead(c) || !c.path.includes("/engineer/")) return
    if (!c.path.includes("&wait=")) return Response.json({ messages: [line("m1")], cursor: "a", thinking: true })
    waits.push(c)
    return new Promise(() => {})
  } })
  const { $, window, errors } = page
  window.select("engineer")
  await until(() => waits.length === 1, "held")
  window.eval("poll(version)")
  await until(() => waits.length === 2, "asked again")
  assert.equal(waits[0].signal.aborted, true)
  assert.equal(shown($("thinking")), true, "Ending a read is no connection problem")
  assert.notEqual($("thinkingLabel").textContent, en.checkingConnection)
  window.select("chief")
  await until(() => waits[1].signal.aborted, "left")
  assert.equal(waits.length, 2)
  assert.deepEqual(errors, [])
})

test("a hidden page and a server that does not wait are not asked in a loop", async t => {
  const reads = []
  let hidden = false, cursor = "a"
  const page = await workspace(t, { reply: c => {
    if (!isRead(c) || !c.path.includes("/engineer/")) return
    reads.push(c.path)
    return Response.json({ messages: c.path.includes("after=") ? [] : [line("m1")], cursor, thinking: true })
  } })
  const { window, document } = page
  Object.defineProperty(document, "hidden", { get: () => hidden })
  window.select("engineer")
  await until(() => reads.length === 2, "second read")
  await wait(300)
  assert.equal(reads.length, 2, "The usual pace")
  hidden = true
  window.eval("poll(version)")
  await wait(100)
  assert.equal(reads.length, 2)
  // An older server has no cursor and is never asked to wait.
  hidden = false
  cursor = undefined
  window.eval("opened.clear()")
  window.eval("poll(version)")
  await until(() => reads.length === 3, "older server")
  await wait(300)
  assert.equal(reads.length, 3)
  assert.doesNotMatch(reads[2], /wait/)
})

test("words also arrive in the reply panel", async t => {
  const parent = line("m1"), gates = []
  const page = await workspace(t, { reply: c => {
    if (!isRead(c) || !c.path.includes("/engineer/")) return
    if (!c.path.includes("parent_id=")) return Response.json({ messages: [parent], cursor: "x", thinking: false })
    if (!c.path.includes("&wait=")) return Response.json({ parent, messages: [line("m2")], cursor: "a", thinking: true })
    gates.push(held())
    return gates.at(-1).answer
  } })
  const { $, window, errors } = page
  window.select("engineer")
  await until(() => $("log").querySelector(".bubble"), "chat")
  window.openThread("m1")
  const texts = () => Array.from($("panel").querySelectorAll(".bubble"), b => b.lastChild.textContent.trim())
  await until(() => gates.length === 1, "held")
  gates[0].open({ parent, messages: [], cursor: "b", thinking: true, writing: { bot_id: "engineer", sender: "Engineer", text: "Almost" } })
  await until(() => gates.length === 2, "held again")
  assert.deepEqual(texts(), ["m1", "m2", "Almost"])
  assert.equal($("panel").querySelector(".thinking").textContent, en.writing)
  gates[1].open({ parent, messages: [spoken("m3", "Almost done")], cursor: "c", thinking: false })
  await until(() => $("panel").querySelector(".thinking").hidden, "finished")
  assert.deepEqual(texts(), ["m1", "m2", "Almost done"])
  assert.deepEqual(errors, [])
})

test("another language is loaded when someone picks it, and a failure changes nothing", async t => {
  let fails = false
  const load = Files.prototype.fetch, loaded = []
  t.mock.method(Files.prototype, "fetch", function (url) {
    loaded.push(new URL(url).pathname)
    return fails ? Promise.reject(Error("offline")) : load.call(this, url)
  })
  const page = await workspace(t), { $, window, document, calls } = page
  const pick = lang => {
    $("language").value = lang
    return window.eval("switchLanguage($('language'))")
  }
  const chats = $("nav").innerHTML
  fails = true
  await assert.rejects(pick("es"), error => error.message === en.loadFailed)
  assert.deepEqual([document.documentElement.lang, $("language").value, $("nav").innerHTML], ["en", "en", chats])
  assert.equal(calls.some(c => c.method === "PUT"), false, "Nothing is saved")
  fails = false
  await pick("es")
  assert.deepEqual([document.documentElement.lang, $("newChatTop").title], ["es", es.newChat])
  await pick("en")
  assert.deepEqual([document.documentElement.lang, $("newChatTop").title], ["en", en.newChat])
  assert.deepEqual(loaded, ["/bots.es.js", "/bots.es.js"], "Each language is loaded once")
})

test("the browser's developer tools show the time to the first screen, a chat and the first word", async t => {
  let messages = [spoken("m1")], writing, fails = false
  const page = await workspace(t, { reply: c => isSend(c) ? fails ? Response.json({ error: "No" }, { status: 500 }) : Response.json({ id: "m2" })
    : isRead(c) && c.path.includes("/engineer/") ? Response.json({ messages, thinking: !!writing, writing }) : undefined })
  const { $, window, times, calls } = page
  await until(() => times.includes("blasto first screen"), "first screen")
  window.select("engineer")
  await until(() => $("log").querySelector(".bubble"), "chat")
  assert.equal(times.filter(name => name === "blasto first screen").length, 1)
  assert.equal(times.at(-1), "blasto chat opened")
  const say = async text => { $("draft").value = text; $("send").click() }

  times.length = 0
  fails = true
  await say("Lost")
  await until(() => $("draft").value === "Lost", "given back")
  messages = [...messages, spoken("m3")]
  await window.eval("poll(version)")
  assert.deepEqual(times, [], "A failed message waits for no word")

  fails = false
  await say("Hello")
  await until(() => calls.filter(isSend).length === 2, "sent")
  messages = [...messages, line("m4", "Hello")]
  await window.eval("poll(version)")
  assert.deepEqual(times, [], "Neither the own message nor an earlier reply counts")
  writing = { bot_id: "engineer", sender: "Engineer", text: "Hi" }
  await window.eval("poll(version)")
  await until(() => times.length, "first word")
  messages = [...messages, spoken("m5", "Hi there")]
  writing = undefined
  await window.eval("poll(version)")
  await until(() => $("thinking").hidden, "finished")
  assert.deepEqual(times, ["blasto first word"], "Only once per message")

  await say("Again")
  await until(() => calls.filter(isSend).length === 3, "sent again")
  window.select("engineer")
  messages = [...messages, line("m6", "Again"), spoken("m7", "Yes")]
  await window.eval("poll(version)")
  await until(() => $("log").textContent.includes("Yes"), "answer")
  assert.deepEqual(times, ["blasto first word", "blasto chat opened"], "Nobody watched for the first word")
  assert.equal(calls.some(c => /blasto/.test(JSON.stringify(c.body ?? "") + c.path)), false, "Times stay in the browser")
})

test("a bot is edited from its chat menu, with its own schedules to add, change, pause, run and delete", async t => {
  const { TZ } = process.env
  process.env.TZ = "America/New_York"
  t.after(() => TZ === undefined ? delete process.env.TZ : process.env.TZ = TZ)
  let schedules = [], fail = false
  const page = await workspace(t, { reply: ({ path, method, body }) => {
    const [, bot, id, action] = /^\/api\/bots\/([\w-]+)\/schedules(?:\/(\w+)(?:\/(\w+))?)?$/.exec(path) ?? []
    if (!bot) return
    if (fail) return Response.json({ error: en.scheduleUnavailable, code: "x" }, { status: 503 })
    if (method === "GET") return Response.json(id ? { runs: [{ started_at: "2027-01-01T10:00:00Z", status: "submitted", triggered_by: "manual" }] } : { schedules })
    if (method === "DELETE") schedules = []
    else if (!id) schedules = [{ id: "s1", name: body.name || body.prompt, task: { prompt: body.prompt }, status: "active", trigger_label: "Label", run_count: 0,
      ends_at: null, max_runs: null, next_run_at: "2027-01-01T10:00:00Z", ...body }]
    else if (method === "PATCH") Object.assign(schedules[0], body)
    else if (action !== "run") schedules[0].status = action === "pause" ? "paused" : "active"
    return Response.json({ schedule: schedules[0] })
  } })
  const { $, window, document, calls, errors } = page
  await createBot(page, "Ada")
  const edit = async () => {
    await until(() => !$("chatMenuBtn").hidden, "chat actions")
    $("chatMenuBtn").click()
    $("chatMenu").querySelector("[data-chat-action=edit]").click()
    return until(() => $("botSchedules"), "bot editor")
  }
  const list = () => $("botSchedules").lastChild.textContent
  const act = name => until(() => $("botSchedules")?.querySelector("[data-do=" + name + "]"), name).then(button => button.click())
  const form = () => $("modal").querySelector("form")
  const set = (name, value) => {
    form().elements[name].value = value
    form().elements[name].dispatchEvent(new window.Event("change", { bubbles: true }))
  }
  const save = async () => {
    const before = calls.length
    form().querySelector(".primary").click()
    await until(() => !$("modal").open, "saved")
    return calls.slice(before).find(c => c.method !== "GET").body
  }
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"

  await edit()
  await until(() => list().includes(en.scheduleNone), "no schedules")
  $("botSchedules").querySelector("button").click()
  assert.deepEqual(Array.from(form().querySelectorAll("[data-when]")).filter(shown).map(x => x.dataset.when), ["interval"])
  set("prompt", "Check my email")
  set("every", "5")
  set("unit", "1")
  set("end", "date")
  set("last", "2030-03-31")
  const bot = calls.find(c => c.path.endsWith("/schedules")).path.split("/")[3]
  assert.deepEqual(await save(), { prompt: "Check my email", trigger: { kind: "interval", every_minutes: 5 },
    ends_at: new Date("2030-03-31T23:59:59").toISOString(), conversation_id: bot })
  await until(() => list().includes("Check my email"), "listed")

  // An edit sends only what changed.
  await act("edit")
  assert.equal(form().elements.last.value, "2030-03-31")
  set("name", "Mail")
  assert.deepEqual(await save(), { name: "Mail" })
  await act("edit")
  set("kind", "weekly")
  for (const box of form().elements.weekdays) box.checked = ["1", "5"].includes(box.value)
  set("time", "17:30")
  set("end", "runs")
  set("runs", "20")
  assert.deepEqual(await save(), { name: "Mail", trigger: { kind: "weekly", time: "17:30", timezone: zone, weekdays: [1, 5] }, ends_at: null, max_runs: 20 })
  await act("edit")
  assert.deepEqual(Array.from(form().querySelectorAll("[data-when]")).filter(shown).map(x => x.dataset.when), ["weekly", "daily weekly monthly", "runs"])
  set("kind", "monthly")
  set("day", "31")
  set("end", "never")
  assert.deepEqual(await save(), { name: "Mail", trigger: { kind: "monthly", time: "17:30", timezone: zone, day: 31 }, max_runs: null })

  await act("pause")
  await until(() => list().includes(en.paused), "paused")
  await act("resume")
  await act("pause").then(() => until(() => list().includes(en.paused), "paused again"))
  await act("run")
  await until(() => calls.some(c => c.path.endsWith("/s1/run")), "run")
  await act("history")
  await until(() => $("modal").textContent.includes(en.started + " · " + en.scheduleManual), "history")
  $("dismiss").click()
  // A trigger without a zone runs in UTC, and a new last day keeps the other limit.
  Object.assign(schedules[0], { trigger: { kind: "daily", time: "09:00" }, ends_at: "2030-04-01T03:59:59Z", max_runs: 5 })
  await edit()
  await act("edit")
  set("time", "10:00")
  set("last", "2030-04-30")
  assert.deepEqual(await save(), { name: "Mail", trigger: { kind: "daily", time: "10:00", timezone: "UTC" }, ends_at: "2030-05-01T03:59:59.000Z" })
  // An ended schedule cannot be resumed, only given a new end.
  schedules[0].ended_at = "2027-01-02T10:00:00Z"
  await edit()
  await act("edit")
  assert.equal($("botSchedules").querySelector("[data-do=resume],[data-do=pause]"), null)
  form().querySelector(".btn-danger").click()
  await answer(document, true, en.confirmDelete, en.delete)
  await until(() => list().includes(en.scheduleNone), "deleted")

  // The bot itself stays editable while schedules cannot load.
  fail = true
  await edit()
  await until(() => list().includes(en.scheduleUnavailable), "unavailable")
  const own = $("panel").querySelector("form")
  own.elements.name.value = "Bea"
  own.querySelector(".primary").click()
  await until(() => $("topTitle").textContent === "Bea" && $("panel").hidden, "renamed")
  assert.deepEqual(calls.filter(c => c.method === "PUT").map(c => [c.path, c.body.name]), [["/api/bots/" + bot, "Bea"]])
  assert.deepEqual(errors, [])
})
