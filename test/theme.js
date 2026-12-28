import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { digest, gate } = await import("../src/auth.ts")
const { sessionPrefix } = await import("../src/core-sso.ts")
const { runtime } = await import("../src/runtime.ts")
const { loginPage, ssoPage, billingLocked } = await import("../src/ui.ts")
const { html } = await import("./web/page.mjs")
const { render } = await import("../scripts/vendor-blasto-ui.mjs")

const path = "https://bots.test/api/profile/theme"
const request = (method = "GET", body, headers = {}) => new Request(path, { method, headers, body: body && JSON.stringify(body) })
function memory() {
  const data = new Map()
  return {
    get: key => structuredClone(data.get(key)),
    put: (key, value) => data.set(key, structuredClone(value)),
    delete: key => data.delete(key),
    list: ({ prefix = "" } = {}) => [...data].filter(([key]) => key.startsWith(prefix)),
  }
}
const connected = core => ({ CORE: { fetch: core }, CORE_URL: "https://core.test", CORE_API_TOKEN: "owner-token" })
const app = core => new App(memory(), core ? connected(core) : {}, async () => {})

test("the theme is saved in the caller's Core profile, whichever envelope Core returns", async () => {
  for (const wrap of [value => value, value => ({ data: value })]) {
    const calls = []
    const core = async req => {
      const body = req.method === "PUT" ? await req.json() : undefined
      calls.push([new URL(req.url).pathname, req.method, req.headers.get("X-Blasto-User-Id"), body])
      return Response.json(wrap({ theme_preference: body?.theme_preference ?? "dark" }))
    }
    // A read-only sign-in may still choose a look, but nothing else.
    const db = memory(), env = { ...connected(core), CORE_SSO_URL: "https://core.test" }
    db.put(sessionPrefix + await digest("viewer"), {
      sub: "ana", core_role: "member", role: "viewer", core_sid: "ana", checked_at: Date.now(), until: Date.now() + 60000,
      permissions: ["bots:read"],
    })
    const send = async (method, body, url = path) => {
      const req = new Request(url, { method, headers: { Authorization: "Bearer viewer" }, body: body && JSON.stringify(body) })
      const admitted = await gate(req, db, fetch, env)
      return admitted instanceof Response ? admitted : new App(db, env, async () => {}).fetch(admitted ?? req)
    }
    const read = await send("GET")
    assert.equal(read.headers.get("Cache-Control"), "private, no-store")
    assert.deepEqual(await read.json(), { theme_preference: "dark", synced: true })
    const saved = await send("PUT", { theme_preference: "light", user_id: "someone-else" })
    assert.deepEqual(await saved.json(), { theme_preference: "light", synced: true })
    assert.deepEqual(calls, [["/api/profile/theme", "GET", "ana", undefined], ["/api/profile/theme", "PUT", "ana", { theme_preference: "light" }]])
    assert.equal((await send("PUT", { max_hops: 1 }, "https://bots.test/api/settings")).status, 403)
  }
})

test("without a Core profile the device choice stands", async () => {
  const cookie = { Cookie: "a=1; blasto_theme_preference=dark" }
  const down = async () => Response.json({ error: "Not found" }, { status: 404 })
  for (const bots of [app(), app(down)]) {
    assert.deepEqual(await (await bots.fetch(request())).json(), { theme_preference: "system", synced: false })
    assert.deepEqual(await (await bots.fetch(request("GET", undefined, cookie))).json(), { theme_preference: "dark", synced: false })
    assert.deepEqual(await (await bots.fetch(request("PUT", { theme_preference: "light" }, cookie))).json(), { theme_preference: "light", synced: false })
    for (const body of [{}, { theme_preference: "sepia" }, []])
      assert.equal((await bots.fetch(request("PUT", body))).status, 400)
    assert.equal((await bots.fetch(request("DELETE"))).status, 405)
  }
})

test("every page sets the theme before any style loads", () => {
  const pages = [html("en"), html("es"), loginPage(true, false), loginPage(false, true, "es"), ssoPage("en"), billingLocked("es", "https://admin.test/renew")]
  for (const page of pages) {
    assert.match(page, /<head><script>\s*\(function \(\) \{\s*var p = "system"/)
    assert.ok(page.indexOf("data-theme") < page.search(/<style|<link/))
    assert.match(page, /<body data-module="bots" data-blasto-module="bots">/)
    assert.match(page, /viewport-fit=cover/)
  }
})

test("the vendored UI kit is current", async () => {
  const { version, css, js } = await import("../src/blasto-ui.ts")
  assert.equal(await readFile(new URL("../src/blasto-ui.ts", import.meta.url), "utf8"), render(), "Run node scripts/vendor-blasto-ui.mjs")
  assert.equal(version, "2.5.0")
  for (const text of [css, js]) assert.match(text, /^\/\*!? Blasto UI 2\.5\.0/m)
})

test("the UI kit loads before sign-in and while a license is suspended", async () => {
  const service = runtime({}, memory(), { BLASTO_LICENSE_KEY: "" }, async () => {})
  assert.equal((await service.fetch(new Request("https://bots.test/"))).status, 402)
  for (const [name, type] of [["blasto-ui.css", "text/css"], ["blasto-ui.js", "text/javascript"]]) {
    const load = (query, headers) => service.fetch(new Request("https://bots.test/" + name + query, { headers }))
    const read = name => readFile(new URL("../vendor/blasto-ui/" + name, import.meta.url), "utf8")
    const text = (name.endsWith(".css") ? await read("blasto-fonts.css") : "") + await read(name)
    // Every page names the content of the file it loads.
    const [query] = new Set([html(), loginPage(false, false), ssoPage("en"), billingLocked("en", "https://admin.test/")]
      .map(page => page.split("/" + name)[1].split('"')[0]))
    assert.equal(query, "?v=" + createHash("sha256").update(text).digest("hex").slice(0, 16))
    const res = await load(query)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get("Content-Type"), type + "; charset=utf-8")
    assert.equal(res.headers.get("Cache-Control"), "public, max-age=31536000, immutable")
    assert.equal(await res.text(), text)
    // Only the current address may stay for a year. Any other one is checked again soon.
    for (const other of ["", "?v=2.4.1", "?v=", "?x=1"]) {
      const res = await load(other)
      assert.equal(res.headers.get("Cache-Control"), "public, max-age=300, stale-while-revalidate=86400", other)
      assert.equal(await res.text(), text)
    }
    const etag = res.headers.get("ETag")
    for (const seen of [etag, "W/" + etag, '"old", ' + etag]) {
      const res = await load("", { "If-None-Match": seen })
      assert.deepEqual([res.status, await res.text()], [304, ""], seen)
    }
    assert.equal((await load("", { "If-None-Match": '"old"' })).status, 200)
  }
})

test("the chat page is small, and browsers keep its style, script and words", async () => {
  const { html, pageFiles } = await import("../src/ui.ts")
  const { catalogs } = await import("../src/i18n/messages.ts")
  const service = runtime({}, memory(), { BLASTO_LICENSE_KEY: "" }, async () => {})
  for (const [lang, other] of [["en", "es"], ["es", "en"]]) {
    const page = html(lang, { core: "https://core.example" }, "bots.example")
    assert.ok(page.length < 12000, "The page has " + page.length + " characters")
    assert.ok(page.includes("https://core.example"), "What differs per installation stays in the page")
    const names = [...page.matchAll(/(?:src|href)="(\/bots\.[^"]+)"/g)].map(match => match[1])
    assert.deepEqual(names.map(name => name.split("?")[0]), ["/bots.css", `/bots.${lang}.js`, "/bots.js"], "One language per page")
    assert.ok(page.indexOf("/blasto-ui.css") < page.indexOf("/bots.css") && page.indexOf("/blasto-ui.js") < page.indexOf("/bots.js"))
    for (const name of names) {
      const load = (address, headers) => service.fetch(new Request("https://bots.test" + address, { headers }))
      const res = await load(name), text = await res.text()
      assert.equal(res.status, 200, name)
      assert.match(res.headers.get("Content-Type"), name.startsWith("/bots.css") ? /^text\/css/ : /^text\/javascript/)
      assert.equal(res.headers.get("Cache-Control"), "public, max-age=31536000, immutable")
      assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff")
      assert.doesNotMatch(text, /core\.example/, "Files are the same for everyone")
      const old = await load(name + "0")
      assert.equal(old.headers.get("Cache-Control"), "public, max-age=300, stale-while-revalidate=86400")
      assert.equal((await load(name, { "If-None-Match": res.headers.get("ETag") })).status, 304)
      if (!name.startsWith("/bots.css")) new Function(text)
    }
    const words = pageFiles()[`/bots.${lang}.js`][0]
    assert.deepEqual(new Function("catalogs", words + "\nreturn catalogs")({}), { [lang]: catalogs[lang] })
    assert.equal(pageFiles()["/bots.js"][0].includes(catalogs[other].helpStartBody.slice(0, 40)), false)
  }
  const versions = Object.values(pageFiles()).map(file => file[2])
  assert.equal(new Set(versions).size, versions.length)
})

test("the brand fonts load before sign-in and while a license is suspended", async () => {
  const service = runtime({}, memory(), { BLASTO_LICENSE_KEY: "" }, async () => {})
  const { css } = await import("../src/blasto-ui.ts")
  const named = [...css.matchAll(/font-family: "([^"]+)"; src: url\("fonts\/([\w-]+\.woff2)\?v=(\w+)"\)/g)]
  assert.deepEqual(named.map(match => match[1]), ["Outfit", "Geist", "Geist Mono"])
  for (const [, , name, hash] of named) {
    const file = await readFile(new URL("../vendor/blasto-ui/fonts/" + name, import.meta.url))
    assert.equal(hash, createHash("sha256").update(file).digest("hex").slice(0, 16), name)
    const res = await service.fetch(new Request(`https://bots.test/fonts/${name}?v=${hash}`))
    assert.deepEqual([res.status, res.headers.get("Content-Type"), res.headers.get("Cache-Control")], [200, "font/woff2", "public, max-age=31536000, immutable"])
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), file)
  }
  assert.equal((await service.fetch(new Request("https://bots.test/fonts/other.woff2"))).status, 402)
  // Normal text follows the kit. Only the display font stays with Bots.
  assert.doesNotMatch(themeStyle, /--blasto-font-(body|heading|mono):|"Inter"/)
  assert.match(themeStyle, /--blasto-font-display:var\(--serif\)/)
})

test("pages and API answers are never publicly cached, whatever the address says", async () => {
  const db = memory(), env = { CORE_SSO_URL: "https://core.test", CORE: { fetch: async () => { throw Error("offline") } } }
  db.put(sessionPrefix + await digest("viewer"), {
    sub: "ana", core_role: "member", role: "member", core_sid: "ana", checked_at: Date.now(), until: Date.now() + 60000,
    permissions: ["bots:read"],
  })
  const { cssHash } = await import("../src/blasto-ui.ts")
  const app = new App(db, env, async () => {})
  for (const path of ["/", "/api/state", "/api/state/unread", "/api/threads/chief/messages", "/api/auth/session"])
    for (const headers of [{}, { Authorization: "Bearer viewer" }]) {
      const request = new Request("https://bots.test" + path + "?v=" + cssHash, { headers })
      const admitted = await gate(request, db, fetch, env)
      const res = admitted instanceof Response ? admitted : await app.fetch(admitted ?? request)
      assert.doesNotMatch(res.headers.get("Cache-Control") ?? "", /public|immutable|max-age=[1-9]/, path)
      assert.equal(res.headers.get("ETag"), null, path)
    }
})

const { light, dark, themeStyle } = await import("../src/theme_ui.ts")
const contrast = (a, b) => {
  const luminance = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

test("Warm Light and Focused Dark use the approved palette with readable contrast", () => {
  const pick = (tokens, names) => names.map(name => tokens["--blasto-" + name])
  const names = ["bg", "bg-sunken", "surface-raised", "ink", "accent"]
  assert.deepEqual(pick(light, names), ["#faf9f5", "#f5f4ee", "#ffffff", "#141413", "#c6613f"])
  assert.deepEqual(pick(dark, names), ["#1a1a19", "#141413", "#262624", "#efece6", "#d97757"])
  assert.deepEqual(Object.keys(light), Object.keys(dark))
  for (const theme of [light, dark]) {
    for (const surface of ["bg", "bg-sunken", "surface", "surface-raised"])
      for (const text of ["ink", "muted", "accent-text"])
        assert.ok(contrast(theme["--blasto-" + text], theme["--blasto-" + surface]) >= 4.5, `${theme["color-scheme"]} ${text} on ${surface}`)
    assert.ok(contrast(theme["--blasto-on-accent"], theme["--blasto-primary-fill"]) >= 4.5)
    assert.ok(contrast(theme["--blasto-on-accent"], theme["--blasto-accent"]) >= 3, "The send icon")
    assert.ok(contrast(theme["--soft"], theme["--blasto-bg"]) >= 4.5)
  }
  // Replies are separated by hairlines in dark only.
  assert.equal(light["--reply-line"], "transparent")
  assert.equal(dark["--reply-line"], "var(--blasto-line)")
})

test("System follows the device until someone picks Light or Dark", () => {
  assert.match(themeStyle, /:root,:root\[data-theme=light\]\{color-scheme:light;--blasto-bg:#faf9f5/)
  assert.match(themeStyle, /:root\[data-theme=dark\]\{color-scheme:dark;--blasto-bg:#1a1a19/)
  assert.match(themeStyle, /@media\(prefers-color-scheme:dark\)\{:root:not\(\[data-theme=light\]\):not\(\[data-theme=dark\]\)\{color-scheme:dark;--blasto-bg:#1a1a19/)
  for (const page of [html("en"), loginPage(false, false), ssoPage("es"), billingLocked("en", "https://admin.test/renew")]) {
    assert.ok(page.includes(themeStyle))
    assert.match(page, /theme-color" media="\(prefers-color-scheme: dark\)" content="#1a1a19"/)
  }
})

test("System dark outranks the shared kit, so it matches a chosen Dark", async () => {
  const { css: kit } = await import("../src/blasto-ui.ts")
  const selector = css => css.match(/@media ?\(prefers-color-scheme: ?dark\) ?\{\s*(:root[^{]*?)\s*\{/)[1].replaceAll('"', "")
  // Equal selectors have equal weight, and the Bots styles load last.
  assert.equal(selector(themeStyle), selector(kit))
  // The colors that Bots derives from its palette, such as the page background, need the same weight.
  const [, derived] = themeStyle.match(/\n(:root[^{\n]*)\{\n --blasto-surface-glass:/)
  assert.ok(derived.split(",").includes(selector(kit)), derived)
  for (const page of [html("en"), loginPage(false, false)])
    assert.ok(page.indexOf("/blasto-ui.css") < page.indexOf(themeStyle))
})

test("signed-out pages keep the theme choice in the menu on phones, and every page has a tab icon", () => {
  for (const page of [loginPage(true, false), loginPage(false, false, "es"), ssoPage("en"), billingLocked("es", "https://admin.test/renew")]) {
    const drawer = page.slice(page.indexOf('<aside id="navSheet"'), page.indexOf("</aside>"))
    assert.match(drawer, /<div data-blasto-theme-control aria-labelledby="sheetTheme"><\/div>/)
    const narrow = page.slice(page.indexOf("@media(max-width:1023px){"))
    assert.match(narrow.slice(0, narrow.indexOf("\n}")), /\.blasto-topbar \[data-blasto-theme-control\]\{display:none\}/)
  }
  for (const page of [html("en"), loginPage(false, false), ssoPage("es"), billingLocked("en", "https://admin.test/renew")])
    assert.match(page, /<link rel="icon" type="image\/svg\+xml" href="\/repo-icons\/bots\.svg">/)
})

test("every page has the same frosted 56px top bar with the switcher first on desktop and the menu first on phones", async () => {
  const { css: kit } = await import("../src/blasto-ui.ts")
  assert.match(kit, /--blasto-topbar-h: 56px/)
  assert.match(kit, /\.blasto-topbar, \.blasto-header \{[^}]*position: sticky[^}]*border-bottom: 1px solid var\(--blasto-topbar-line\)[^}]*backdrop-filter: var\(--blasto-blur-topbar\)/)
  assert.match(kit, /\.blasto-app-menu \{[^}]*width: 280px/)
  // Bots keeps the shared height, blur and border and only colors them.
  assert.doesNotMatch(themeStyle, /--blasto-blur-topbar|--blasto-topbar-line:transparent/)
  for (const theme of [light, dark]) assert.match(theme["--blasto-topbar-bg"], /^rgba\(.*,\.8\d?\)$/)
  for (const page of [html("en"), html("es"), loginPage(true, false), loginPage(false, false, "es"), ssoPage("en"), billingLocked("es", "https://admin.test/renew")]) {
    const css = page.slice(page.indexOf("<style>"), page.indexOf("</style>"))
    const bar = page.slice(page.indexOf('<header class="blasto-topbar">'), page.indexOf("</header>"))
    const order = ["blasto-topbar-menu", "blasto-app-switcher", "blasto-topbar-brand", "blasto-topbar-title", "blasto-topbar-spacer", "blasto-topbar-actions", "blasto-topbar-account"]
      .map(name => bar.search(new RegExp(`class="[^"]*\\b${name}(?![\\w-])`)))
    assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)), "header order " + order)
    assert.doesNotMatch(css, /\.blasto-topbar\{[^}]*(?:position:static|border:0|padding|backdrop-filter|height)/)
    assert.match(css, /@media\(max-width:1023px\)\{\s*\.blasto-topbar>\.blasto-topbar-menu\{display:inline-grid\}\s*\.blasto-topbar>\.blasto-app-switcher,#logout\{display:none\}/)
  }
})

test("the layout fits phones and tablets with a drawer, 44px targets and safe areas", () => {
  const page = html("en"), css = page.slice(page.indexOf("<style>"), page.indexOf("</style>"))
  assert.match(css, /body\{[^}]*height:100vh;height:100dvh;[^}]*overflow:hidden/)
  assert.match(css, /@media\(min-width:1024px\)/)
  const drawer = css.slice(css.indexOf("@media(max-width:1023px){"))
  assert.match(drawer, /#navSheet\{position:fixed;[^}]*width:min\(304px,84vw\)/)
  assert.match(drawer, /#navSheet:not\(\[data-blasto-ready\]\)\{display:none\}/)
  assert.match(css, /prefers-reduced-motion:no-preference\)\{\s*#navSheet\{animation:/)
  assert.match(css, /\.blasto-nav-backdrop\{background:var\(--scrim\)\}/)
  assert.match(css, /#composer,#setupChat\{[^}]*env\(safe-area-inset-bottom\)/)
  assert.match(css, /#send\{[^}]*width:44px;[^}]*height:44px/)
  // A full queue scrolls inside the composer instead of pushing the send buttons off the screen.
  assert.match(css, /\.queued\{max-height:min\(\d+px,\d+dvh\);overflow-y:auto;/)
  assert.match(css, /\.queued button\{min-height:44px/)
  assert.match(page, /id="queued" class="queued"/)
  assert.match(page, /<form><div class="queued"/)
  assert.match(css, /#navSheet \.nav-item,#account\{[^}]*min-height:44px/)
  assert.match(css, /#botSwitch\{[^}]*min-height:44px/)
  // Smaller targets need a mouse.
  assert.match(css, /@media\(min-width:1024px\) and \(pointer:fine\)\{\s*#navSheet[^}]*min-height:40px/)
  assert.match(css, /@media\(pointer:coarse\)\{button,\.button,select,#nav \.side-search input\{min-height:44px\}\}/)
})
