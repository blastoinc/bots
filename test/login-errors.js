import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"

register("../scripts/loader.mjs", import.meta.url)
const { loginPage, ssoPage, billingLocked } = await import("../src/ui.ts")
const { catalogs: { en, es } } = await import("../src/i18n/messages.ts")

const banner = /id="auth-error"[^>]*class="auth-error"[^>]*role="alert"[^>]*aria-live="assertive"/
const prominent = [
  /background:#9b1c1c/,
  /font-size:1\.15rem/,
  /font-weight:700/,
  /auth-error-icon/,
  /scrollIntoView/,
]

function assertBanner(html, { visible, message } = {}) {
  assert.match(html, banner)
  for (const pattern of prominent) assert.match(html, pattern)
  if (visible) {
    assert.doesNotMatch(html, /id="auth-error"[^>]*\shidden/)
    assert.match(html, new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
  } else {
    assert.match(html, /id="auth-error"[^>]*\shidden/)
  }
}

test("login and setup pages include a hidden high-contrast error banner", () => {
  for (const html of [loginPage(false, true), loginPage(true, false), loginPage(false, false, "es")]) {
    assertBanner(html)
    assert.match(html, /showAuthError/)
    assert.match(html, /loginNetwork|Could not reach the server|No se pudo conectar/)
    new Function(html.split("<script>").at(-1).split("</script>")[0])
  }
  assert.match(loginPage(false, false, "en"), new RegExp(en.loginNetwork.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
  assert.match(loginPage(false, false, "es"), new RegExp(es.loginNetwork.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
})

test("failed login renders the prominent red banner with the error text", () => {
  const html = loginPage(false, true, "en", "", en.incorrect)
  assertBanner(html, { visible: true, message: en.incorrect })
  assert.match(html, /<strong class="auth-error-text">Incorrect credentials<\/strong>/)
})

test("SSO refusals use the same prominent banner and escape the message", () => {
  const hidden = ssoPage("en")
  assertBanner(hidden)
  new Function(hidden.split("<script>").at(-1).split("</script>")[0])

  const denied = ssoPage("en", en.ssoDenied, "https://core.test/logout")
  assertBanner(denied, { visible: true, message: en.ssoDenied })

  const mfa = ssoPage("es", es.ssoMfa)
  assertBanner(mfa, { visible: true, message: es.ssoMfa })

  const unsafe = ssoPage("en", `<img src=x onerror=alert(1)>`)
  assert.match(unsafe, /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.doesNotMatch(unsafe, /<img src=x/)
})

test("every signed-out page uses the shared card without repeating the logo", () => {
  const pages = [loginPage(true, false), loginPage(false, true, "es"), ssoPage("en", en.ssoDenied, "https://core.test/logout"),
    billingLocked("es", "https://admin.test/renew")]
  for (const page of pages) {
    const cards = page.match(/<main class="blasto-signin"><section class="blasto-signin-card">[^]*?<\/section><\/main>/g)
    assert.equal(cards?.length, 1)
    assert.match(cards[0], /^<main[^>]*><section[^>]*>\s*<h1>[^<]+<\/h1>/)
    assert.doesNotMatch(cards[0], /<img/)
    assert.doesNotMatch(page, /auth-card/)
  }
  assert.match(pages[1], /<div class="blasto-signin-links"><a href="\/auth\/github\/login">/)
  assert.match(pages[2], /<a class="button primary" id="signIn" href="\/api\/auth\/sso\/login">/)
  assert.match(pages[2], /<div class="blasto-signin-links"><a href="https:\/\/core\.test\/logout">/)
  assert.doesNotMatch(ssoPage("en"), /class="blasto-signin-links"/)
})
