import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { register } from "node:module"
import { JSDOM } from "jsdom"
register("../../scripts/loader.mjs", import.meta.url)
const { switcherHeader, switcherScript } = await import("../../src/app-switcher-ui.ts")

const apps = ["core", "vibe", "bots"].map(id => ({ id, icon_key: id, web_url: "https://" + id + ".test",
  name: "Blasto " + id[0].toUpperCase() + id.slice(1) }))
const tick = () => new Promise(resolve => setImmediate(resolve))
async function setup(t, count = 3, lang = "en") {
  const catalog = JSON.parse(readFileSync(resolve(process.cwd(), "src/i18n/locales", lang + ".json"), "utf8"))
  const { window } = new JSDOM('<html lang="' + lang + '"><body>' + switcherHeader + '<button id="other">?</button>',
    { runScripts: "outside-only", pretendToBeVisual: true })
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
  const controller = window.Function("$", "t", "esc", "api", "location", switcherScript + "\nreturn appSwitch")(
    $, key => catalog[key], String, api, { assign: url => visits.push(url) })
  controller.identify({ workspace_id: "space", user_id: "user" })
  await tick()
  const key = (key, init) => document.activeElement.dispatchEvent(
    new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }))
  return { $, document, key, visits, window, controller, payload, calls: () => calls }
}

test("zero and one app omit the entire interactive switcher", async t => {
  for (const count of [0, 1]) {
    const { $, key } = await setup(t, count)
    assert.equal($("appSwitch").textContent, "Blasto Bots")
    assert.equal($("appSwitch").querySelector("button,svg,dialog,[aria-haspopup],[tabindex],[role=menu]"), null)
    assert.equal(key("k", { ctrlKey: true }), true)
  }
})

test("menu follows server order, wraps, restores focus and activates same or new tabs", async t => {
  const { $, document, key, visits, window } = await setup(t)
  const button = $("appSwitch").firstElementChild
  const rows = $("appRows").children
  assert.equal(button.getAttribute("aria-expanded"), "false")
  button.click()
  assert.equal(button.getAttribute("aria-expanded"), "true")
  assert.deepEqual(Array.from(rows, r => r.querySelector('img[alt=""]').src), apps.map(a => "/repo-icons/" + a.id + ".svg"))
  assert.equal(rows[2].getAttribute("aria-current"), "page")
  key("ArrowUp")
  assert.equal(document.activeElement, rows[2])
  key("Enter")
  assert.equal(document.activeElement, button)
  assert.deepEqual(visits, [])
  button.click()
  key("End")
  key("ArrowDown")
  assert.equal(document.activeElement, rows[0])
  key("ArrowDown")
  key(" ")
  assert.deepEqual(visits, [apps[1].web_url])
  button.click()
  rows[0].dispatchEvent(new window.MouseEvent("auxclick", { button: 1 }))
  assert.deepEqual(visits[1], [apps[0].web_url, "_blank", "noopener,noreferrer"])
  button.click()
  $("other").click()
  assert.equal($("appMenu").hidden, true)
  button.click()
  key("Escape")
  assert.equal(document.activeElement, button)
})

test("localized modal filters locally, traps focus, wraps and restores prior focus", async t => {
  const { $, document, key, visits, calls } = await setup(t, 3, "es")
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
  assert.equal(calls(), 1)
})

test("refresh throttles, retains same-session state on outage and unbinds on collapse or logout", async t => {
  const { $, controller, key, window, payload, calls } = await setup(t)
  window.dispatchEvent(new window.Event("focus"))
  assert.equal(calls(), 1)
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
  assert.equal($("appMenu"), null)
  assert.equal(key("k", { ctrlKey: true }), true)
  payload.entitled_apps = apps
  payload.revision++
  controller.revision("3")
  controller.clear()
  await tick()
  assert.equal($("appMenu"), null)
})
