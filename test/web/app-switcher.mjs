import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { register } from "node:module"
import { JSDOM } from "jsdom"
register("../../scripts/loader.mjs", import.meta.url)
const { switcherHeader, switcherScript } = await import("../../src/app-switcher-ui.ts")

const names = ["Blasto Bots", "Blasto Vibe", "Blasto Pulse", "Command Center", "Blasto Admin"]
const ids = ["bots", "vibe", "pulse", "command-center", "admin"]
const apps = ["core", "vibe", "bots"].map(id => ({ id, icon_key: id, web_url: "https://" + id + ".test",
  name: "Blasto " + id[0].toUpperCase() + id.slice(1) }))
const tick = () => new Promise(resolve => setImmediate(resolve))
async function setup(t, { count = 3, lang = "en", url = "https://bots.test/", urls = {} } = {}) {
  const catalog = JSON.parse(readFileSync(resolve(process.cwd(), "src/i18n/locales", lang + ".json"), "utf8"))
  const { window } = new JSDOM('<html lang="' + lang + '"><body>' + switcherHeader(lang, urls, new URL(url).hostname) + '<button id="other">?</button>',
    { url, runScripts: "outside-only", pretendToBeVisual: true })
  t.after(() => window.close())
  const { document } = window
  window.HTMLDialogElement.prototype.showModal = function() { this.open = true }
  window.HTMLDialogElement.prototype.close = function() { this.open = false }
  const $ = id => document.getElementById(id)
  const visits = []
  window.open = (...args) => visits.push(args)
  const payload = { current_app: "bots", entitled_apps: apps.slice(3 - count), revision: 1 }
  let calls = 0
  const api = async path => {
    assert.equal(path, "app-switcher")
    calls++
    if (payload.error) throw payload.error
    return { switcher: structuredClone(payload) }
  }
  const location = { hostname: new URL(url).hostname, assign: href => visits.push(href) }
  const controller = window.Function("$", "t", "esc", "api", "location", "document", switcherScript(lang) + "\nreturn appSwitch")(
    $, key => catalog[key], String, api, location, document)
  controller.identify({ workspace_id: "space", user_id: "user" })
  await tick()
  await tick()
  const key = (key, init) => document.activeElement.dispatchEvent(
    new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }))
  return { $, document, key, visits, window, controller, payload, calls: () => calls, catalog }
}

test("the switcher is a five-app menu with a 9-dot button and marks Blasto Bots as current", async t => {
  for (const count of [0, 1, 3]) {
    const { $, document, catalog } = await setup(t, { count, url: "https://bots.dev.blasto.dev/" })
    const button = $("appSwitch").querySelector("button")
    assert.equal(button.getAttribute("aria-haspopup"), "menu")
    assert.equal(button.getAttribute("aria-expanded"), "false")
    assert.equal(button.getAttribute("aria-label"), catalog.switcher_aria_label)
    assert.equal(button.querySelectorAll(".appGrid circle").length, 9)
    button.click()
    assert.equal(button.getAttribute("aria-expanded"), "true")
    const rows = Array.from($("appRows").children)
    assert.deepEqual(rows.map(row => row.querySelector("b").textContent), names)
    assert.deepEqual(rows.map(row => row.querySelector("small").textContent), [
      catalog.switcher_desc_bots, catalog.switcher_desc_vibe, catalog.switcher_desc_pulse,
      catalog.switcher_desc_command, catalog.switcher_desc_admin,
    ])
    assert.equal(rows[0].getAttribute("aria-current"), "page")
    assert.equal($("appMenu").hidden, false)
    document.dispatchEvent(new document.defaultView.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    assert.equal($("appMenu").hidden, true)
  }
})

test("configured URLs win, then sibling origins from the page hostname", async t => {
  const configured = await setup(t, { count: 0, urls: { vibe: "https://vibe.tenant.test" }, url: "https://bots.blasto.dev/" })
  configured.$("appSwitch").querySelector("button").click()
  configured.$("appRows").children[1].click()
  assert.deepEqual(configured.visits, ["https://vibe.tenant.test"])

  const prod = await setup(t, { count: 0, url: "https://bots.blasto.dev/" })
  prod.$("appSwitch").querySelector("button").click()
  prod.$("appRows").children[3].click()
  assert.deepEqual(prod.visits, ["https://command.blasto.dev"])

  const dev = await setup(t, { count: 0, url: "https://bots.dev.blasto.dev/" })
  dev.$("appSwitch").querySelector("button").click()
  dev.$("appRows").children[4].click()
  assert.deepEqual(dev.visits, ["https://admin.dev.blasto.dev"])

  const local = await setup(t, { count: 0, url: "http://localhost:8787/" })
  local.$("appSwitch").querySelector("button").click()
  local.$("appRows").children[2].click()
  assert.deepEqual(local.visits, ["https://pulse.blasto.dev"])
  assert.equal(local.document.getElementById("blastoSwitcherHosts"), null)
  assert.doesNotMatch(switcherScript("en"), /endsWith\('\.dev\.blasto\.dev'\)/)
})

test("menu follows web order, wraps, restores focus and activates same or new tabs", async t => {
  const { $, document, key, visits, window } = await setup(t)
  const button = $("appSwitch").querySelector("button")
  const rows = $("appRows").children
  assert.equal(button.getAttribute("aria-expanded"), "false")
  button.click()
  assert.equal(button.getAttribute("aria-expanded"), "true")
  assert.deepEqual(Array.from(rows, r => r.querySelector('img[alt=""]').getAttribute("src")), ids.map(id => "/repo-icons/" + id + ".svg"))
  assert.equal(rows[0].getAttribute("aria-current"), "page")
  key("ArrowUp")
  assert.equal(document.activeElement, rows[4])
  key("Escape")
  assert.equal(document.activeElement, button)
  button.click()
  key("Home")
  key("ArrowDown")
  key(" ")
  assert.deepEqual(visits, [apps[1].web_url])
  button.click()
  rows[1].dispatchEvent(new window.MouseEvent("auxclick", { button: 1 }))
  assert.deepEqual(visits[1], [apps[1].web_url, "_blank", "noopener,noreferrer"])
  button.click()
  $("other").click()
  assert.equal($("appMenu").hidden, true)
  button.click()
  key("Escape")
  assert.equal(document.activeElement, button)
})

test("language change recreates the quick-jump dialog with the active labels", async t => {
  const catalogs = {
    en: JSON.parse(readFileSync(resolve(process.cwd(), "src/i18n/locales/en.json"), "utf8")),
    es: JSON.parse(readFileSync(resolve(process.cwd(), "src/i18n/locales/es.json"), "utf8")),
  }
  let lang = "en"
  const { window } = new JSDOM('<html lang="en"><body>' + switcherHeader("en", {}, "bots.test") + "</body>",
    { url: "https://bots.test/", runScripts: "outside-only", pretendToBeVisual: true })
  t.after(() => window.close())
  const { document } = window
  window.HTMLDialogElement.prototype.showModal = function() { this.open = true }
  window.HTMLDialogElement.prototype.close = function() { this.open = false }
  const $ = id => document.getElementById(id)
  const controller = window.Function("$", "t", "esc", "api", "location", "document", switcherScript("en") + "\nreturn appSwitch")(
    $, key => catalogs[lang][key], String, async () => ({ switcher: { current_app: "bots", entitled_apps: apps, revision: 1 } }),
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
  assert.equal(input.getAttribute("aria-activedescendant"), "appOption4")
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
  const { $, controller, window, payload, calls } = await setup(t)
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
  $("appSwitch").querySelector("button").click()
  assert.equal($("appRows").children.length, 5)
  payload.entitled_apps = apps
  payload.revision++
  controller.revision("3")
  controller.clear()
  await tick()
  assert.equal($("appSwitch").querySelector("button").getAttribute("aria-haspopup"), "menu")
})
