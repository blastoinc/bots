import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
import { JSDOM } from "jsdom"
register("../../scripts/loader.mjs", import.meta.url)
const { switcherScript, topBar } = await import("../../src/app-switcher-ui.ts")
const { authSheet } = await import("../../src/shell_ui.ts")
const { catalogs } = await import("../../src/i18n/messages.ts")
const { kit } = await import("./kit.mjs")

const ids = ["command-center", "core", "vibe", "pulse", "bots"]
const names = ["Command Center", "Blasto Core", "Blasto Vibe", "Blasto Pulse", "Blasto Bots"]
const descriptions = {
  en: ["Manage everything in one place", "Settings and connections", "Build software with AI",
    "Find problems worth solving", "Create bots that help your team"],
  es: ["Administre todo en un solo lugar", "Configuración y conexiones", "Cree software con IA",
    "Encuentre problemas por resolver", "Cree bots que ayuden a su equipo"],
}
const apps = ["core", "vibe", "bots"].map(id => ({ id, icon_key: id, web_url: "https://" + id + ".test",
  name: "Blasto " + id[0].toUpperCase() + id.slice(1) }))
const known = apps.map(app => app.id)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const tick = () => new Promise(resolve => setImmediate(resolve))
const list = root => Array.from(root.querySelectorAll(".blasto-app-item"), row =>
  [row.dataset.blastoApp, row.getAttribute("href"), row.querySelector(".blasto-app-item-desc").textContent, row.getAttribute("aria-current")])
const translate = lang => key => catalogs[lang][key]
const page = (lang, urls, hostname) => '<html lang="' + lang + '"><body>' +
  topBar(lang, urls, hostname, { title: '<div class="blasto-topbar-title"></div>', actions: '<button id="other">?</button>' }) + authSheet(translate(lang))
function browser(t, html, url) {
  const { window } = new JSDOM(html, { url, runScripts: "outside-only", pretendToBeVisual: true })
  t.after(() => window.close())
  window.HTMLDialogElement.prototype.showModal = function() { this.open = true }
  window.HTMLDialogElement.prototype.close = function() { this.open = false }
  window.CSS = { escape: String }
  window.visits = []
  window.eval(kit)
  return window
}
async function setup(t, { count = 3, lang = "en", url = "https://bots.test/", urls = {}, error, embedded = true } = {}) {
  const catalog = catalogs[lang]
  const window = browser(t, page(lang, urls, new URL(url).hostname), url)
  const { document } = window
  const $ = id => document.getElementById(id)
  if (!embedded) $("blastoSwitcherApps").remove()
  const visits = []
  window.open = (...args) => visits.push(args)
  const payload = { current_app: "bots", entitled_apps: apps.slice(3 - count), revision: 1, error }
  let calls = 0
  const api = async path => {
    assert.equal(path, "app-switcher")
    calls++
    if (payload.error) throw payload.error
    return { switcher: structuredClone(payload) }
  }
  const location = { hostname: new URL(url).hostname, assign: href => visits.push(href) }
  const controller = window.Function("t", "api", "location", "document", switcherScript(lang) + "\nreturn appSwitch")(
    key => catalog[key], api, location, document)
  controller.identify({ workspace_id: "space", user_id: "user" })
  await tick()
  await tick()
  const key = (key, init) => document.activeElement.dispatchEvent(
    new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }))
  return { $, document, key, visits, window, controller, payload, calls: () => calls, catalog,
    button: $("appSwitch").querySelector("button"), rows: () => Array.from($("appMenu").querySelectorAll(".blasto-app-item")) }
}

test("the switcher is a five-app menu with a 9-dot button and marks Blasto Bots as current", async t => {
  for (const lang of ["en", "es"]) for (const count of [0, 1, 3]) {
    const { $, document, catalog, button, rows } = await setup(t, { count, lang, url: "https://bots.dev.blasto.dev/" })
    assert.equal(button.getAttribute("aria-haspopup"), "menu")
    assert.equal(button.getAttribute("aria-expanded"), "false")
    assert.equal(button.getAttribute("aria-label"), catalog.switcher_aria_label)
    assert.equal(button.querySelectorAll("circle").length, 9)
    button.click()
    assert.equal(button.getAttribute("aria-expanded"), "true")
    assert.equal($("appMenu").getAttribute("aria-label"), catalog.switcher_menu_label)
    assert.deepEqual(rows().map(row => row.querySelector(".blasto-app-item-name").textContent), names)
    assert.deepEqual(rows().map(row => row.querySelector(".blasto-app-item-desc").textContent), descriptions[lang])
    assert.deepEqual(rows().filter(row => row.getAttribute("aria-current") === "page").map(row => row.dataset.blastoApp), ["bots"])
    assert.equal($("appMenu").querySelectorAll(".blasto-app-item-check").length, 1)
    assert.equal(rows()[4].querySelector(".blasto-app-item-check").textContent, catalog.switcher_current_badge)
    assert.deepEqual(list($("sheetApps")), list($("appMenu")), "The slide-out menu lists the same apps")
    document.dispatchEvent(new document.defaultView.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    assert.equal($("appMenu").hidden, true)
  }
})

test("signed out, refused, offline and empty answers keep all five apps for the environment", async t => {
  const failures = { "401": { status: 401 }, "403": { status: 403 }, "503": { status: 503 }, offline: new TypeError("Failed to fetch"), empty: null }
  for (const [host, domain] of [["bots.blasto.dev", "blasto.dev"], ["bots.dev.blasto.dev", "dev.blasto.dev"]])
    for (const [name, error] of Object.entries(failures)) for (const embedded of [true, false]) {
      const { $, button, rows } = await setup(t, { count: 0, url: "https://" + host + "/", error, embedded })
      // Without the addresses in the page there is nothing to switch to.
      const expected = (embedded ? ["command", "core", "vibe", "pulse", "bots"] : []).map(app => "https://" + app + "." + domain)
      const label = [host, name, embedded].join(" ")
      assert.equal(button.hidden, !embedded, label)
      const shown = embedded ? rows().map(row => row.getAttribute("href")) : []
      assert.deepEqual(shown, expected, label)
      if (embedded) assert.deepEqual(list($("sheetApps")).map(row => row[1]), expected, label)
      assert.equal($("sheetApps").hidden, !embedded, label)
    }
})

test("Blasto Core has its own subtitle in the menu, slide-out menu and quick jump", async t => {
  for (const [lang, subtitle] of [["en", "Settings and connections"], ["es", "Configuración y conexiones"]]) {
    // Signed in, the payload's Core entry must not bring the default subtitle back.
    for (const count of [0, 3]) {
      const { $, document, rows, window } = await setup(t, { count, lang, url: "https://bots.blasto.dev/" })
      const core = root => root.querySelector("[data-blasto-app=core] .blasto-app-item-desc").textContent
      assert.equal(core($("appMenu")), subtitle)
      assert.equal(core($("sheetApps")), subtitle)
      document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }))
      assert.equal($("appOptions").children[1].querySelector(".blasto-app-item-desc").textContent, subtitle)
      assert.equal(rows()[1].getAttribute("href"), count ? "https://core.test" : "https://core.blasto.dev")
    }
  }
})

test("configured URLs win, then sibling origins from the page hostname", async t => {
  const open = async (id, options) => {
    const { button, rows, window } = await setup(t, { count: 0, ...options })
    button.click()
    rows().find(row => row.dataset.blastoApp === id).click()
    return window.visits
  }
  assert.deepEqual(await open("vibe", { urls: { vibe: "https://vibe.tenant.test" }, url: "https://bots.blasto.dev/" }), ["https://vibe.tenant.test/"])
  assert.deepEqual(await open("command-center", { url: "https://bots.blasto.dev/" }), ["https://command.blasto.dev/"])
  assert.deepEqual(await open("core", { url: "https://bots.dev.blasto.dev/" }), ["https://core.dev.blasto.dev/"])
  const other = await setup(t, { count: 0, url: "http://localhost:8787/" })
  assert.equal(other.button.hidden, true, "Another host has no apps to switch to until their addresses are set")
  assert.deepEqual(await open("bots", { url: "https://bots.blasto.dev/" }), [], "The current app only closes the menu")
})

test("the menu wraps, restores focus and leaves new tabs to the browser", async t => {
  const { $, document, key, button, rows, window } = await setup(t)
  assert.deepEqual(rows().map(row => row.querySelector('img[alt=""]').getAttribute("src")), known.map(id => "/repo-icons/" + id + ".svg"))
  button.click()
  key("ArrowUp")
  assert.equal(document.activeElement, rows()[2])
  key("Escape")
  assert.equal(document.activeElement, button)
  button.click()
  key("Home")
  key(" ")
  assert.deepEqual(window.visits, ["https://core.test/"])
  assert.equal($("appMenu").hidden, true)
  button.click()
  const click = new window.MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true })
  rows()[1].dispatchEvent(click)
  assert.equal(click.defaultPrevented, false)
  assert.equal(window.visits.length, 1)
  await wait(5)
  assert.equal($("appMenu").hidden, true)
  button.click()
  $("other").click()
  assert.equal($("appMenu").hidden, true)
})

test("tapping an app in the slide-out menu opens it even though the menu closes", async t => {
  const { $, document, window } = await setup(t, { url: "https://bots.dev.blasto.dev/", count: 0 })
  window.BlastoUI.initNavSheet()
  const sheet = $("navSheet"), menu = $("menu")
  const tap = (app, init) => {
    menu.click()
    assert.equal(sheet.hidden, false)
    // iPhone Safari drops the link's own navigation once the link is hidden, so the page must open it itself.
    const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, ...init })
    sheet.querySelector(`[data-blasto-app="${app}"] .blasto-app-item-name`).dispatchEvent(event)
    return event
  }
  for (const [i, app] of ["command-center", "core", "vibe", "pulse"].entries()) {
    assert.equal(tap(app).defaultPrevented, true)
    assert.equal(sheet.hidden, true)
    assert.equal(document.documentElement.classList.contains("blasto-scroll-locked"), false)
    assert.equal(window.visits.length, i + 1, app)
    assert.equal(window.visits[i], `https://${app === "command-center" ? "command" : app}.dev.blasto.dev/`)
  }
  tap("bots")
  await wait(5)
  assert.equal(sheet.hidden, true)
  assert.equal(window.visits.length, 4, "Blasto Bots is already open")
})

test("language change recreates the quick-jump dialog with the active labels", async t => {
  let lang = "en"
  const window = browser(t, page("en", {}, "bots.test"), "https://bots.test/")
  const { document } = window
  const $ = id => document.getElementById(id)
  const controller = window.Function("t", "api", "location", "document", switcherScript("en") + "\nreturn appSwitch")(
    key => catalogs[lang][key], async () => ({ switcher: { current_app: "bots", entitled_apps: apps, revision: 1 } }),
    { hostname: "bots.test", assign() {} }, document)
  controller.identify({ workspace_id: "space", user_id: "user" })
  await tick()
  await tick()
  assert.equal($("appJump").getAttribute("aria-label"), catalogs.en.switcher_sheet_title)
  assert.equal($("appQuery").placeholder, catalogs.en.switcher_search_placeholder)
  lang = "es"
  document.documentElement.lang = "es"
  controller.identify({ workspace_id: "space", user_id: "user" })
  assert.equal($("appJump").getAttribute("aria-label"), catalogs.es.switcher_sheet_title)
  assert.equal($("appQuery").placeholder, catalogs.es.switcher_search_placeholder)
  assert.equal($("appQuery").getAttribute("aria-label"), catalogs.es.switcher_search_placeholder)
  assert.equal($("appOptions").getAttribute("aria-label"), catalogs.es.switcher_menu_label)
  assert.equal($("appSwitch").querySelector("button").getAttribute("aria-label"), catalogs.es.switcher_aria_label)
  for (const id of ["appMenu", "sheetApps"]) assert.deepEqual(list($(id)).map(row => row[2]), known.map(id => descriptions.es[ids.indexOf(id)]))
})

test("localized modal filters locally, traps focus, wraps and restores prior focus", async t => {
  const { $, document, key, visits } = await setup(t, { lang: "es" })
  $("other").focus()
  key("k", { metaKey: true })
  const input = $("appQuery")
  assert.equal(input.placeholder, "Ir a una aplicación...")
  assert.equal(document.activeElement, input)
  assert.equal(key("Tab", { shiftKey: true }), false)
  key("ArrowUp")
  assert.equal(input.getAttribute("aria-activedescendant"), "appOption2")
  input.value = "xyz"
  input.oninput()
  assert.equal($("appOptions").textContent, "No hay aplicaciones coincidentes")
  assert.equal($("appCount").textContent, "No hay aplicaciones coincidentes")
  key("Enter")
  assert.equal($("appJump").open, true)
  input.value = "ViB"
  input.oninput()
  key("Enter", { ctrlKey: true })
  assert.deepEqual(visits, [[apps[1].web_url, "_blank", "noopener,noreferrer"]])
  assert.equal(document.activeElement, $("other"))
  key("k", { ctrlKey: true })
  key("Escape")
  assert.equal(document.activeElement, $("other"))
})

test("refresh throttles, retains same-session state on outage and unbinds on collapse or logout", async t => {
  const { $, controller, window, payload, calls, button, rows } = await setup(t)
  window.dispatchEvent(new window.Event("focus"))
  assert.ok(calls() >= 1)
  payload.error = { status: 503 }
  controller.revision("2")
  await tick()
  assert.ok($("appMenu"))
  assert.match($("appNotice").textContent, /Unable to load/)
  delete payload.error
  payload.entitled_apps = apps.slice(-1)
  payload.revision++
  window.dispatchEvent(new window.Event("focus"))
  await tick()
  button.click()
  assert.equal(rows().length, 1)
  payload.entitled_apps = apps
  payload.revision++
  controller.revision("3")
  controller.clear()
  await tick()
  assert.equal(button.getAttribute("aria-haspopup"), "menu")
  assert.equal(rows().length, 1)
})
