import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { register } from "node:module"
import test from "node:test"

register("../scripts/loader.mjs", import.meta.url)
const { BlastoRuntimeError, decide, invoke, recall, rule } = await import("../src/blasto-runtime.ts")

const now = 1_790_000_000_000, hour = 3_600_000
const claims = { parts: 3, algorithm: "RS256", type_ok: true, critical: false, issuer_ok: true, audience_ok: true,
  has_expiry: true, expiry: 1000, has_issued: true, issued: 900, now: 950 }
const access = { algorithm: "RS256", has_key: true, issuer_ok: true, audience_ok: true, has_expiry: true, expiry: 1000,
  not_before: "missing", starts: 0, email_ok: true, now: 950 }
const install = { same_tenant: true, payment_required: false, access: "active", state: "active", products: ["bots"],
  has_issued: true, issued: now - hour, unlimited: true, has_expiry: false, expiry: 0, has_due: true, due: now + hour,
  has_grace: true, grace_hours: 72, now }
const license = { status: "active", refused: false, has_terms: true, plan: "team", expiry: "time", remaining_ms: 5 * hour }
const body = { route: "POST /kill-switch/pause", has_body: true, query: [], keys: ["scope", "scope_id"], spoken: "missing",
  reason: "missing", reason_length: 0, scope: "bot", scope_id: "text", bot_id: "missing", limits_ok: true,
  action_state: "missing", action: "", risk: "", risk_state: "missing" }
const permit = { method: "POST", path: "/api/chat", personal_key: false, write: false }
const page = { sized: false, before: false, after: false, waits: false }
const outgoing = { busy: false, late: false, mode: "", queued: 0 }
const holding = { thinking: true, changed: false, left: 1000, waiting: 0 }
const answer = { public: false, method: "GET", status: 200, type: "application/json", fixed: false, cookie: false, bearer: false, accept: "gzip, br", site: "same-origin" }
const followed = { source: "job", http: 0, status: "running", revision: true, changed: true }
const fleet = { provider: "", model: "", providers: ["claude", "codex"], states: ["online", "offline"], offers: ["", "offline"] }
const poll = { source: "job", http: 0, status: "running", seen: "", failures: 0, remaining: 60000, late: false, told: false }
const refusal = (http, more) => ({ ...poll, source: "http", status: "", http, ...more })
const turn = { model: "", provider: "", smart: "", bot_model: "gpt-4o", bot_provider: "openai", bot_smart: "" }
const pick = { provider: "", model: "", voice: "", smart: "true", catalog_smart: true, providers: ["gemini", "main"],
  usable: ["yes", "yes"], defaults: ["", "claude-opus-5-6"], serving: [] }
const one = { ...pick, usable: ["no", "yes"] }
const upload = { extension: ".png", sent: "image/png", category: "image", size: 10, max_bytes: 100, nested: false,
  accepted: ["image/png"], blocked_extensions: [".exe"], blocked_types: ["text/html"] }
const merge = { provider: "github", mergeable: "true", more: false, blocking: [], verdict: "", draft: false, merged: false,
  state: "open", mergeable_state: "clean" }
const setup = { step: "url", reply: "", value: "", choice: "", url_ok: true, has_token: false, has_providers: false }
const chat = { before: true, after: false, cadence: "interval", count: "", unit: "", half: false, month_day: "", days: [], hour: "", minute: "", period: "",
  end: "", end_count: "", end_unit: "", end_day: "", end_month: "", end_year: "", end_next: false, year: 2027, month: 1, day: 31, weekday: 0 }
const daily = { ...chat, cadence: "daily" }
const none = { trigger: undefined }
// Each value goes under its own type, the way src/schedules.ts sends it.
const timing = ({ weekdays, ...trigger }) => ({ ...trigger, weekdays: (weekdays ?? []).map(String), given: [...Object.keys(trigger), ...(weekdays ? ["weekdays"] : [])] })
const job = { same_schedule: true, same_run: true, same_owner: true, same_bot: true, same_workspace: true,
  same_conversation: true, kind: "bots", status: "done" }
const push = { kind: "web", endpoint: true, https: true, p256dh: true, auth: true, token: false, platform: "", device: true }
const redeem = { path: "invites/redeem", status: 200, ok: "true", has_error: false, redeemed: true, has_request: false, request_status: "" }

// Each operation lists inputs with their exact answer. Objects match on the fields given here.
const rules = {
  "model-migrate": [[{ value: "GPT-4o " }, "gpt-6.2-sol"], [{ value: "openai/gpt-4o-mini" }, "openai/gpt-6-luna"],
    [{ value: "team/gpt-4o" }, ""], [{ value: "old", alias_keys: ["old"], alias_models: ["new"] }, "new"]],
  "model-name": [[["model", "@cf/meta/x"], "yes"], [["model", "a b"], "no"], [["provider", "a/b"], "no"]],
  "model-label": [[["claude-opus-5-6", "auto"], { family: "Claude", speed: "deep", name: "Opus 5.6" }],
    [["auto", "low"], { family: "Auto", speed: "fast", name: "Auto" }]],
  "model-group": [[["claude"], "anthropic"], [["other"], ""]],
  window: [[["claude-x"], "200000"], [["phi-4"], "32000"], [["openai/o3-mini"], "200000"], [["grok-4"], "128000"], [["custom"], "128000"]],
  "turn-defaults": [[{ model: "", provider: "auto", default_model: "m", default_provider: "p" }, { inherit: true, model: "m", provider: "p" }],
    [{ model: "x", provider: "", default_model: "m", default_provider: "p" }, { inherit: false }]],
  "turn-route": [[turn, { model: "gpt-6.2-sol", provider: "openai" }],
    [{ ...turn, model: "claude-opus-5-6" }, { model: "claude-opus-5-6", provider: "" }],
    [{ ...turn, provider: "grok" }, { model: "", provider: "grok" }]],
  // Several usable providers leave the choice to Core, so it can move on when one fails. One usable provider is named.
  "turn-resolve": [[pick, { provider: "", model: "" }], [{ ...pick, smart: "false" }, { provider: "", model: "" }],
    [one, { provider: "main", model: "" }], [{ ...one, smart: "false" }, { provider: "main", model: "claude-opus-5-6" }],
    [{ ...one, smart: "", catalog_smart: false }, { provider: "main", model: "claude-opus-5-6" }],
    [{ ...pick, usable: ["yes", "no"] }, { provider: "gemini", model: "" }], [{ ...pick, usable: ["no", "no"] }, { provider: "", model: "" }],
    [{ ...pick, providers: ["gemini"], usable: ["no"], defaults: [""] }, { provider: "gemini" }],
    [{ ...pick, voice: "grok-voice" }, { provider: "", model: "" }], [{ ...one, voice: "auto" }, { provider: "main" }],
    [{ ...pick, provider: "gemini" }, { provider: "gemini", model: "" }],
    [{ ...pick, model: "x", serving: ["gemini"] }, { provider: "gemini", model: "x" }],
    [{ ...pick, model: "x", serving: ["gemini", "main"] }, { provider: "", model: "x" }]],
  handoff: [[{ found: true, own: false, hop: 0, limit: 4 }, "allow"], [{ found: true, own: true, hop: 0, limit: 4 }, "self"]],
  "trust-risk": [[["model.infer", ""], "read"], [["github.merge", "read"], "high_risk"], [["model.infer", "high_risk"], "high_risk"]],
  "trust-surface": [[{ header: "carplay", has_surface: true, surface: "web", fallback: "web" }, "carplay"],
    [{ header: "", has_surface: true, surface: "tv", fallback: "web" }, ""], [{ header: "", has_surface: false, surface: "", fallback: "web" }, "web"]],
  "trust-features": [[{ current: true, api_version: "v1", base: "/api/trust", enabled: ["audit", "other"] }, { supported: true, flags: ["audit"] }],
    [{ current: false, api_version: "v1", base: "/api/trust", enabled: ["audit"] }, { supported: false, flags: [] }]],
  "trust-route": [[["GET /caps"], { flag: "hard_caps" }], [["DELETE /caps"], { flag: "" }]],
  "trust-body": [[body, { valid: true }], [{ ...body, keys: ["scope", "principal"] }, { valid: false }],
    [{ ...body, scope_id: "missing" }, { valid: false }], [{ ...body, route: "POST /kill-switch/resume" }, { valid: false }]],
  "trust-limit": [[{ metric: "spend_usd", number: true, value: 1.5, whole: false, cents: true }, "yes"],
    [{ metric: "tokens", number: true, value: 1.5, whole: false, cents: true }, "no"], [{ metric: "tokens", number: true, value: -1, whole: true, cents: true }, "no"]],
  "trust-decision": [[["allow", ""], { allow: true }], [["deny", "cap_exceeded"], { allow: false, status: 429 }],
    [["later", ""], { allow: false, status: 409, code: "unavailable" }]],
  "accept-language": [[["fr, es;q=0.8, en;q=.5"], "es"], [["es;q=0, en"], "en"], [["fr"], ""]],
  language: [[["es-MX"], "es"], [["EN"], "en"], [["fr"], ""]],
  "license-status": [[license, { status: "active", valid: true, trial_days: -1 }],
    [{ ...license, plan: "trial" }, { is_trial: true, trial_days: 1 }], [{ ...license, remaining_ms: 0 }, { status: "expired", valid: false }],
    [{ ...license, expiry: "invalid" }, { valid: false }], [{ ...license, refused: true }, { status: "invalid", valid: false }]],
  "license-grace": [[{ verified: now, hours: 1, has_expiry: false, expiry: 0, now }, String(now + hour)],
    [{ verified: now - hour, hours: 1, has_expiry: false, expiry: 0, now }, "0"]],
  "license-response": [[{ status: 200, verified: true }, "evaluate"], [{ status: 200, verified: false }, "offline"],
    ...[401, 402, 403].map(status => [{ status }, "deny"]), ...[0, 302, 408, 429, 503].map(status => [{ status }, "offline"])],
  "license-fresh": [[{ same_key: true, same_admin: true, saved_at: now, access: "grace", now }, "deny"],
    [{ same_key: true, same_admin: true, saved_at: now - 59999, access: "active", now }, "allow"],
    [{ same_key: true, same_admin: true, saved_at: now - 60000, access: "active", now }, "deny"]],
  "license-offline": [[{ same_key: true, same_admin: true, saved_at: now - 1, hours: 1, now }, "allow"],
    [{ same_key: true, same_admin: true, saved_at: now + 300000, hours: 1, now }, "allow"],
    [{ same_key: true, same_admin: true, saved_at: now + 300001, hours: 1, now }, "deny"],
    [{ same_key: false, same_admin: true, saved_at: now - 1, hours: 1, now }, "deny"], [{ same_key: true, same_admin: true, saved_at: now - hour, hours: 1, now }, "deny"]],
  "license-access": [[install, "active"], [{ ...install, due: now - hour }, "grace"], [{ ...install, due: now - 80 * hour }, "suspended_unpaid"],
    [{ ...install, products: ["core"] }, "other"], [{ ...install, access: "null" }, "suspended_unpaid"], [{ ...install, issued: now + 300000 }, "active"], [{ ...install, issued: now + 300001 }, "suspended_unpaid"]],
  "sso-access": [[{ core_role: "owner", role: "", permissions: [] }, { allowed: true, write: true, admin: false }],
    [{ core_role: "", role: "none", permissions: [] }, { allowed: false, write: false, admin: false }],
    [{ core_role: "", role: "viewer", permissions: ["bots:chat"] }, { allowed: true, write: true, admin: false }]],
  "sso-claims": [[claims, "yes"], [{ ...claims, algorithm: "none" }, "no"], [{ ...claims, expiry: 920 }, "no"], [{ ...claims, critical: true }, "no"]],
  "access-claims": [[access, "yes"], [{ ...access, expiry: 950 }, "no"], [{ ...access, not_before: "invalid" }, "no"], [{ ...access, email_ok: false }, "no"]],
  "sso-refusal": [[{ status: 429, error: "", refused: "x" }, { key: "retryLater", status: 429 }], [{ status: 400, error: "invalid_client", refused: "x" }, { status: 503 }],
    [{ status: 400, error: "invalid_grant", refused: "x" }, { key: "x", status: 401 }]],
  "sso-session": [[{ until: 9e4, checked_at: 5e4, revoked: false, unsure: false, now: 59999 }, "fresh"], [{ until: 9e4, checked_at: 5e4, revoked: false, unsure: false, now: 6e4 }, "early"],
    [{ until: 9e4, checked_at: 5e4, revoked: false, unsure: false, now: 64999 }, "early"], [{ until: 9e4, checked_at: 5e4, revoked: false, unsure: false, now: 65e3 }, "check"],
    [{ until: 9e4, checked_at: 5e4, revoked: true, unsure: false, now: 62e3 }, "end"], [{ until: 62e3, checked_at: 5e4, revoked: false, unsure: false, now: 62e3 }, "end"],
    [{ until: 9e4, checked_at: 5e4, revoked: true, unsure: false, now: 6e4 }, "end"], [{ until: 6e4, checked_at: 5e4, revoked: false, unsure: false, now: 6e4 }, "end"],
    [{ until: 9e4, checked_at: 5e4, revoked: false, unsure: true, now: 50001 }, "check"], [{ until: 9e4, checked_at: 5e4, revoked: true, unsure: true, now: 50001 }, "end"]],
  "sso-confirm": [[{ revoked: false, allowed: true, same_person: true, asked_at: 2, checked_at: 1 }, "save"],
    [{ revoked: false, allowed: true, same_person: true, asked_at: 1, checked_at: 1 }, "keep"],
    [{ revoked: false, allowed: true, same_person: true, asked_at: 1, checked_at: 2 }, "keep"],
    [{ revoked: false, allowed: false, same_person: true, asked_at: 1, checked_at: 1 }, "refuse"],
    [{ revoked: false, allowed: false, same_person: false, asked_at: 1, checked_at: 2 }, "keep"],
    [{ revoked: false, allowed: true, same_person: false, asked_at: 2, checked_at: 1 }, "end"],
    [{ revoked: true, allowed: true, same_person: true, asked_at: 1, checked_at: 2 }, "end"]],
  "sso-home": [[{ signed_in: true, signed_out: true, auto_attempted: true, checked: true }, "app"],
    [{ signed_in: false, signed_out: false, auto_attempted: false, checked: false }, "auto"],
    [{ signed_in: false, signed_out: true, auto_attempted: false, checked: false }, "signin"],
    [{ signed_in: false, signed_out: false, auto_attempted: true, checked: false }, "signin"],
    [{ signed_in: false, signed_out: false, auto_attempted: false, checked: true }, "signin"]],
  "sso-callback": [[{ silent: true, error: "login_required", has_code: false }, "checked"],
    [{ silent: true, error: "interaction_required", has_code: false }, "checked"],
    [{ silent: true, error: "consent_required", has_code: false }, "checked"],
    [{ silent: false, error: "login_required", has_code: false }, "failed"],
    [{ silent: true, error: "access_denied", has_code: false }, "denied"],
    [{ silent: false, error: "access_denied", has_code: false }, "denied"],
    [{ silent: true, error: "server_error", has_code: false }, "failed"],
    [{ silent: false, error: "", has_code: true }, "continue"],
    [{ silent: false, error: "", has_code: false }, "missing"]],
  // A started, failed or refused check leaves the marker alone. Only a finished check without a Core session sets it.
  "sso-cooldown": [[["checked"], "90"], [["signed_in"], "0"], [["signed_out"], "0"],
    ...["started", "continue", "denied", "failed", "missing", ""].map(outcome => [[outcome], "keep"])],
  attempts: [[[now, now - 1, now - 900_000], { blocked: false, recent: [now - 1] }], [[now, ...Array(5).fill(now - 1)], { blocked: true }]],
  "public-health": [[{ route: "health", status: 401, bearer: false }, "yes"], [{ route: "health", status: 401, bearer: true }, "no"],
    ...[403, 503].map(status => [{ route: "health", status, bearer: false }, "no"]), [{ route: "app", status: 401, bearer: false }, "no"]],
  "gate-path": [[["/api/setup"], "managed"], [["/api/worksheets/a"], "other"], [["/api/worksheetsx"], "other"]],
  "sso-permit": [[permit, "no"], [{ ...permit, method: "GET" }, "yes"], [{ ...permit, path: "/api/help/ask" }, "yes"],
    [{ ...permit, method: "PUT", personal_key: true }, "yes"], [{ ...permit, personal_key: true }, "no"]],
  identifier: [[["a-b"], "yes"], [["a/b"], "no"], [[""], "no"]],
  identity: [[{ account: "ann", has_user: false, user: "", workspace: "a/b" }, { valid: false }]],
  role: [[["viewer"], "yes"], [["root"], "no"]],
  "email-address": [[["a@b.co"], "a@b.co"], [["a@b"], ""]],
  invite: [[["A", "B", "A"], "yes"], [["A", "B"], "no"]],
  "waitlist-page": [[{ total: 45, paginate: true, has_offset: false, page: 2, limit: 0, offset: 0 }, { offset: 20 }]],
  "admin-response": [[redeem, "redeemed"], [{ ...redeem, status: 503 }, "unavailable"], [{ ...redeem, status: 500 }, "failed"], [{ ...redeem, redeemed: false }, "failed"]],
  "turnstile-mode": [[{ site: true, secret: true, required: false }, "on"], [{ site: false, secret: false, required: true }, "closed"], [{ site: false, secret: false, required: false }, "off"]],
  "turnstile-result": [[{ success: true, hostname: "a", action: "x", expected_hostname: "a", expected_action: "x" }, "yes"],
    [{ success: true, hostname: "b", action: "x", expected_hostname: "a", expected_action: "x" }, "no"]],
  "key-provider": [[["claude"], "anthropic"], [["zz"], ""]],
  "key-access": [[{ method: "PUT", scope: "global", global_allowed: false }, { status: 403 }], [{ method: "PUT", scope: "user", global_allowed: false }, { code: "" }]],
  "key-failure": [[{ status: 403, method: "PUT", code: "" }, { code: "aiKeyDenied" }], [{ status: 500, method: "GET", code: "" }, { code: "aiKeysUnavailable" }]],
  "core-failure": [[{ status: 404, method: "", code: "" }, { status: 404 }]],
  theme: [[["dark"], "dark"], [["neon"], ""]],
  worker: [[{ status: "idle" }, {}]],
  "vcs-repository": [[{ value: "git@github.com:a/b.git", provider: "", origin_host: "gw.test" }, { error: "", provider: "github", repo: "a/b" }],
    [{ value: "https://gw.test/git/a/b", provider: "", origin_host: "gw.test" }, { provider: "origin", repo: "a/b" }],
    [{ value: "https://evil.test/a/b", provider: "", origin_host: "gw.test" }, { error: "Unknown repository host" }],
    [{ value: "a/..", provider: "github", origin_host: "gw.test" }, { error: "Enter owner/repo or a repository URL" }]],
  "vcs-operation": [[["GET", "prs/7/merge-status"], { name: "merge-status", id: "7" }], [["GET", "prs/7/merge"], { name: "" }],
    [["POST", "prs/07/merge"], { name: "" }], [["POST", "actions/{a-1}/cancel"], { name: "cancel", id: "{a-1}" }]],
  "vcs-action": [[["GET", "prs/7/merge"], "connector.read"], [["PUT", "prs/7/merge"], "github.merge"], [["POST", "prs/7/reviews"], "vcs.review"], [["POST", "prs"], "connector.invoke"]],
  "vcs-strategy": [[["bitbucket", "", "rebase"], { error: "", name: "rebase_fast_forward" }], [["origin", "hosted", "rebase"], { error: "Hosted Origin supports merge and squash only" }],
    [["github", "", ""], { error: "Choose merge, squash or rebase" }]],
  "vcs-mergeable": [[merge, true], [{ ...merge, draft: true }, false], [{ ...merge, provider: "bitbucket", blocking: ["false"] }, true],
    [{ ...merge, provider: "bitbucket", blocking: ["false"], more: true }, null], [{ ...merge, provider: "origin", verdict: "blocked" }, false]],
  "vcs-workflow": [[["ci.yml"], "yes"], [[".."], "no"], [["a/b"], "no"]],
  "vcs-review": [[["approve"], "APPROVE"], [["merge"], ""]],
  "github-method": [[["GET"], "GET"], [["POST"], "POST"], [["PUT"], ""]],
  "github-create": [[{ name: "bots", org: "", description: "", project: "", account_id: "", has_private: false, private: false, has_auto_init: false, auto_init: false },
    { error: "", name: "bots", private: true, auto_init: true }],
    [{ name: "bots", org: "", description: "", project: "", account_id: "", has_private: true, private: false, has_auto_init: true, auto_init: false },
    { error: "", name: "bots", private: false, auto_init: false }],
    [{ name: "bad name", org: "", description: "", project: "", account_id: "", has_private: false, private: false, has_auto_init: false, auto_init: false }, { error: "enterRepoName" }],
    [{ name: "app..v2", org: "", description: "", project: "", account_id: "", has_private: false, private: false, has_auto_init: false, auto_init: false }, { error: "enterRepoName" }],
    [{ name: "bots", org: "-bad", description: "", project: "", account_id: "", has_private: false, private: false, has_auto_init: false, auto_init: false }, { error: "enterOrg" }]],
  loopback: [[["app.localhost"], "yes"], [["127.0.0.1"], "yes"], [["localhost.evil.test"], "no"], [["evillocalhost"], "no"], [["127.0.0.2"], "no"]],
  "retired-key": [[["system_context"], "yes"], [["tenant/ada/project/system_context"], "yes"], [["worksheet/a"], "yes"],
    [["storage/config"], "yes"], [["remote/s1"], "yes"], [["remote-alias/s1"], "yes"], [["chat_send_mode"], "yes"],
    [["team"], "no"], [["msg/1"], "no"],
    // Workspace and user IDs can match a retired name. Only the part after the namespace counts.
    ...["remote", "remote-alias", "worksheet", "login", "frame", "connector", "system_context"].flatMap(id => [
      [["tenant/ada/" + id + "/team"], "no"], [["tenant/ada/" + id + "/msg/chief/1"], "no"],
      [["tenant/" + id + "/project/team"], "no"], [["tenant/ada/" + id + "/remote/s1"], "yes"],
    ]),
    [["tenant/ada/project/remote/s1"], "yes"], [["tenant/ada/project/storage/config"], "yes"],
    [["database/outbox/system_context"], "no"], [["icon/connector"], "no"]],
  "strip-routing": [[["team", "yes"], "yes"], [["tenant/ada/project/team", "yes"], "yes"], [["team", "no"], "no"],
    [["settings", "yes"], "no"], [["tenant/ada/team/settings", "yes"], "no"], [["icon/team", "yes"], "no"]],
  "database-choice": [[{ pinned: false, chosen: false, hyperdrive: true, d1: true }, "hyperdrive"],
    [{ pinned: false, chosen: false, hyperdrive: false, d1: true }, "d1"],
    [{ pinned: false, chosen: false, hyperdrive: false, d1: false }, "durable_object"],
    [{ pinned: true, chosen: false, hyperdrive: true, d1: false }, ""],
    [{ pinned: false, chosen: true, hyperdrive: true, d1: false }, ""]],
  "setup-start": [[{ has_url: true, has_token: true }, "verify"], [{ has_url: true, has_token: false }, "token"]],
  "setup-resume": [[{ step: "database", has_url: false, has_token: false, has_providers: false }, "url"],
    [{ step: "database", has_url: true, has_token: true, has_providers: false }, "verify"],
    [{ step: "routing", has_url: true, has_token: true, has_providers: false }, "provider"],
    [{ step: "routing", has_url: true, has_token: true, has_providers: true }, "team"],
    [{ step: "repo", has_url: true, has_token: true, has_providers: false }, "repo"]],
  "setup-step": [[setup, { error: "", next: "token", label: "urlSaved" }], [{ ...setup, step: "model", choice: "Codex", value: "sk-secret" }, { error: "enterModel" }],
    [{ ...setup, step: "endpoint", choice: "Workers AI", value: "a".repeat(32) }, { error: "", next: "model" }],
    [{ ...setup, step: "database", has_url: false, has_token: false }, { error: "", next: "url" }],
    [{ ...setup, step: "done" }, { error: "already" }]],
  "schedule-failure": [[{ source: "api", status: 409, code: "scheduleEnded" }, { status: 409, key: "scheduleEnded" }],
    [{ source: "api", status: 400, code: "other" }, { status: 400, key: "scheduleInvalid" }], [{ source: "core", status: 404, code: "" }, { status: 404, key: "scheduleMissing" }], [{ source: "core", status: 401, code: "" }, { status: 502, key: "scheduleFailed" }],
    [{ source: "syntax", status: 0, code: "" }, { status: 400 }]],
  "schedule-interval": [[[60], { key: "scheduleMinute" }], [[300], { key: "scheduleEvery", count: 5 }], [[90], { key: "scheduleSeconds", count: 90 }],
    [[3600], { key: "scheduleHour" }], [[7200], { key: "scheduleHours", count: 2 }]],
  "schedule-chat": [
    [{ ...chat, count: "2", unit: "hours" }, { prompt: "before", trigger: { kind: "interval", every_minutes: 120 }, end: {} }],
    [{ ...chat, count: "cinco", unit: "minutos" }, { trigger: { kind: "interval", every_minutes: 5 } }],
    [{ ...chat, half: true, unit: "hour" }, { trigger: { kind: "interval", every_minutes: 30 } }],
    [{ ...chat, count: "2", unit: "days", hour: "9" }, none],
    [{ ...daily, hour: "12", period: "a" }, { trigger: { kind: "daily", time: "00:00" } }],
    [{ ...daily, hour: "9", period: "noche" }, { trigger: { kind: "daily", time: "21:00" } }],
    [{ ...daily, hour: "15", period: "afternoon" }, { trigger: { kind: "daily", time: "15:00" } }],
    [{ ...daily, period: "noon" }, { trigger: { kind: "daily", time: "12:00" } }],
    [{ ...daily, hour: "13", period: "p" }, none], [daily, none], [{ ...chat, after: true, count: "2", unit: "h" }, none],
    [{ ...daily, cadence: "weekly", hour: "9", days: ["Friday", "lunes", "Mié"] }, { trigger: { kind: "weekly", time: "09:00", weekdays: [1, 3, 5] } }],
    [{ ...daily, cadence: "workdays", hour: "9" }, { trigger: { kind: "weekly", time: "09:00", weekdays: [1, 2, 3, 4, 5] } }],
    [{ ...daily, cadence: "weekend", hour: "9" }, { trigger: { kind: "weekly", time: "09:00", weekdays: [0, 6] } }],
    [{ ...daily, cadence: "monthly", hour: "9", month_day: "15" }, { trigger: { kind: "monthly", time: "09:00", day: 15 } }],
    [{ ...daily, cadence: "monthly", hour: "9" }, { trigger: { kind: "monthly", time: "09:00", day: 31 } }],
    [{ ...daily, cadence: "monthly", hour: "9", month_day: "32" }, none],
    // Today is Sunday, January 31, 2027.
    ...[[{ end: "length", end_count: "a", end_unit: "month" }, { ends_on: "2027-02-28", same_time: true }],
      [{ end: "length", end_count: "13", end_unit: "meses" }, { ends_on: "2028-02-29", same_time: true }],
      [{ end: "length", end_count: "2", end_unit: "semanas" }, { ends_on: "2027-02-14", same_time: true }],
      [{ end: "length", end_count: "1", end_unit: "año" }, { ends_on: "2028-01-31", same_time: true }],
      [{ end: "length", end_count: "3", end_unit: "hours" }, { ends_in: 180 }],
      [{ end: "runs", end_count: "10" }, { max_runs: 10 }], [{ end: "runs", end_count: "0" }, { error: "scheduleInvalid" }],
      [{ end: "period", end_unit: "month" }, { ends_on: "2027-01-31" }], [{ end: "period", end_unit: "año" }, { ends_on: "2027-12-31" }],
      [{ end: "weekday", end_day: "viernes" }, { ends_on: "2027-02-05" }], [{ end: "weekday", end_day: "friday", end_next: true }, { ends_on: "2027-02-05" }],
      [{ end: "weekday", end_day: "domingo" }, { ends_on: "2027-01-31" }], [{ end: "weekday", end_day: "sunday", end_next: true }, { ends_on: "2027-02-07" }],
      [{ end: "date", end_month: "marzo", end_day: "3" }, { ends_on: "2027-03-03" }],
      [{ end: "date", end_month: "January", end_day: "5" }, { ends_on: "2028-01-05" }],
      [{ end: "date", end_month: "02", end_day: "30", end_year: "2027" }, { error: "scheduleEndUnclear" }],
      [{ end: "date", end_month: "3", end_day: "1", end_year: "2026" }, { error: "scheduleEndPast" }],
      [{ end: "unclear" }, { error: "scheduleEndUnclear" }]].map(([facts, end]) => [{ ...chat, count: "5", unit: "min", ...facts }, { end }])],
  "schedule-trigger": [
    [timing({ kind: "interval", every_minutes: 5 }), { trigger: { kind: "interval", every_minutes: 5 }, flexible: true }],
    [timing({ kind: "interval", every_seconds: 600 }), { trigger: { kind: "interval", every_minutes: 10 } }],
    [timing({ kind: "interval", every_minutes: 4 }), { error: "scheduleTooOften" }],
    [timing({ kind: "interval", every_minutes: 5.5 }), { error: "scheduleInvalid" }],
    [timing({ kind: "interval", every_minutes: "5" }), { error: "scheduleInvalid" }],
    [timing({ kind: "interval" }), { error: "scheduleInvalid" }],
    [timing({ kind: "daily", time: "09:00", timezone: "UTC" }), { trigger: { kind: "daily", time: "09:00", timezone: "UTC" }, flexible: false }],
    [timing({ kind: "daily", time: "9:00" }), { error: "scheduleInvalid" }], [timing({ kind: "daily", time: "24:00" }), { error: "scheduleInvalid" }],
    [timing({ kind: "weekly", time: "09:00" }), { trigger: { kind: "weekly", time: "09:00", weekday: 1 }, flexible: false }],
    // Older apps send Sunday as 7.
    [timing({ kind: "weekly", time: "09:00", weekday: 7 }), { trigger: { kind: "weekly", time: "09:00", weekday: 0 } }],
    [timing({ kind: "weekly", time: "09:00", weekday: 8 }), { error: "scheduleInvalid" }],
    [timing({ kind: "weekly", time: "09:00", weekdays: [5, 1] }), { trigger: { kind: "weekly", time: "09:00", weekday: 1, weekdays: [1, 5] }, flexible: true }],
    [timing({ kind: "weekly", time: "09:00", weekdays: [3] }), { trigger: { kind: "weekly", time: "09:00", weekday: 3 }, flexible: false }],
    [timing({ kind: "weekly", time: "09:00", weekdays: [1, 1] }), { error: "scheduleInvalid" }],
    [timing({ kind: "weekly", time: "09:00", weekdays: [] }), { error: "scheduleInvalid" }],
    [timing({ kind: "monthly", time: "09:00", day: 31 }), { trigger: { kind: "monthly", time: "09:00", day: 31 }, flexible: true }],
    [timing({ kind: "monthly", time: "09:00", day: 0 }), { error: "scheduleInvalid" }],
    [timing({ kind: "event", event_type: "opened" }), { error: "scheduleInvalid" }], [timing({}), { error: "scheduleInvalid" }]],
  "schedule-end": [[{ given: [], now: 5 }, ""], [{ given: ["ends_at"], now: 5, ends: 6 }, ""], [{ given: ["ends_at"], now: 5, ends: 5 }, "scheduleEndPast"],
    [{ given: ["ends_at"], now: 5 }, "scheduleEndUnclear"], [{ given: ["max_runs"], now: 5, max_runs: 3 }, ""],
    [{ given: ["max_runs"], now: 5, max_runs: 0 }, "scheduleInvalid"], [{ given: ["max_runs"], now: 5 }, "scheduleInvalid"]],
  "schedule-action": [[{ ended: true, action: "resume" }, { status: 409, key: "scheduleEnded" }], [{ ended: true, action: "run" }, {}], [{ ended: false, action: "resume" }, {}]],
  "schedule-support": [[{ flexible: true, supported: false }, { status: 409, key: "scheduleUpdateCore" }], [{ flexible: true, supported: true }, {}], [{ flexible: false, supported: false }, {}]],
  "schedule-delay": [[{ complete: false }, "4000"], [{ complete: true, paused: true }, "300000"], [{ complete: true, paused: false }, "30000"]],
  "schedule-job": [[job, "deliver"], [{ ...job, status: "running" }, "wait"], [{ ...job, same_owner: false }, "skip"], [{ ...job, kind: "vibe" }, "skip"]],
  "push-subscription": [[push, ""], [{ ...push, https: false }, "Push endpoint must use https"], [{ ...push, kind: "fcm" }, "Missing or invalid token"]],
  "attachment-check": [[upload, ""], [{ ...upload, extension: ".exe" }, "attachmentBlocked"], [{ ...upload, sent: "text/html" }, "attachmentBlocked"], [{ ...upload, category: "" }, "attachmentType"],
    [{ ...upload, size: 0 }, "attachmentEmpty"], [{ ...upload, size: 0, nested: true }, "empty_entry"], [{ ...upload, size: 101 }, "attachmentTooLarge"], [{ ...upload, sent: "audio/wav" }, "attachmentMismatch"]],
  "attachment-total": [[{ count: 10, max_count: 10, bytes: 5, max_bytes: 5 }, ""], [{ count: 11, max_count: 10, bytes: 0, max_bytes: 5 }, "attachmentCount"], [{ count: 1, max_count: 10, bytes: 6, max_bytes: 5 }, "attachmentTotal"]],
  "attachment-disposition": [[{ inline: true, content_type: "image/png", inline_types: ["image/png"] }, "inline"], [{ inline: true, content_type: "text/plain", inline_types: ["image/png"] }, "attachment"]],
  viewport: [[[1280, 720], "yes"], [[199, 720], "no"], [[800.5, 720], "no"]],
  "help-conversation": [[["user"], "yes"], [["user", "assistant"], "no"], [Array(25).fill("user"), "no"]],
  "help-options": [[["web", ""], "yes"], [["tv", "en"], "no"], [["web", "invalid"], "no"]],
  "conversation-view": [[[""], "active"], [["archived"], "archived"], [["all"], "all"], [["nope"], ""]],
  "conversation-route": [[["GET", "conversations", "", ""], "list"], [["GET", "conversations", "chief", ""], "get"],
    [["POST", "conversations", "chief", "archive"], "archive"], [["POST", "threads", "chief", "unarchive"], "unarchive"],
    [["DELETE", "threads", "general", ""], "delete"], [["POST", "threads", "chief", "messages"], ""]],
  "conversation-access": [[{ found: false, kind: "bot", owner_user_id: "", user: "ada" }, "missing"],
    [{ found: true, kind: "bot", owner_user_id: "bob", user: "ada" }, "forbidden"],
    [{ found: true, kind: "bot", owner_user_id: "ada", user: "ada" }, "allow"],
    [{ found: true, kind: "bot", owner_user_id: "", user: "ada" }, "allow"],
    [{ found: true, kind: "room", owner_user_id: "", user: "ada" }, "allow"]],
  "conversation-include": [[{ archived: false, view: "active" }, "yes"], [{ archived: true, view: "active" }, "no"],
    [{ archived: true, view: "archived" }, "yes"], [{ archived: false, view: "all" }, "yes"], [{ archived: true, view: "nope" }, "no"]],
  "conversation-record": [[{ id: "chief", name: "Chief", kind: "bot", archived: true, archived_at: "t" },
    { id: "chief", name: "Chief", kind: "bot", archived: true, archived_at: "t" }]],
  "chat-status": [[{ working: true, asking: true, sender: "bot" }, "working"], [{ working: true, asking: false, sender: "" }, "working"],
    [{ working: false, asking: true, sender: "bot" }, "needs_input"], [{ working: false, asking: false, sender: "bot" }, "done"],
    [{ working: false, asking: false, sender: "user" }, ""], [{ working: false, asking: false, sender: "system" }, ""],
    [{ working: false, asking: false, sender: "" }, ""]],
  "send-mode": [[["", ""], "queue"], [["", "steer"], "steer"], [["queue", "steer"], "queue"], [["steer", ""], "steer"],
    [["Steer", "steer"], ""], [["later", "queue"], ""], [["", "corrupt"], "queue"]],
  "send-action": [[outgoing, "send"], [{ ...outgoing, mode: "steer" }, "send"], [{ ...outgoing, mode: "later" }, "invalid"],
    [{ ...outgoing, busy: true }, "busy"], [{ ...outgoing, busy: true, late: true }, "steer"],
    [{ ...outgoing, busy: true, late: true, mode: "queue" }, "queue"], [{ ...outgoing, busy: true, mode: "later" }, "invalid"],
    [{ ...outgoing, busy: true, mode: "steer", queued: 20 }, "steer"], [{ ...outgoing, busy: true, mode: "queue", queued: 19 }, "queue"],
    [{ ...outgoing, busy: true, mode: "queue", queued: 20 }, "full"]],
  "schedule-send": [[{ action: "send" }, "create"], [{ action: "queue" }, "turn"], [{ action: "steer" }, "turn"]],
  "queue-action": [[{ method: "DELETE", mode: "", found: true }, "remove"], [{ method: "DELETE", mode: "", found: false }, "gone"],
    [{ method: "POST", mode: "steer", found: true }, "steer"], [{ method: "POST", mode: "steer", found: false }, "gone"],
    [{ method: "POST", mode: "queue", found: true }, "invalid"], [{ method: "POST", mode: "", found: true }, "invalid"],
    [{ method: "GET", mode: "", found: true }, "missing"], [{ method: "PUT", mode: "steer", found: true }, "missing"]],
  "stopped-reply": [[{ received: true }, "partial"], [{ received: false }, "note"]],
  "work-busy": [[{ late: false }, "yes"], [{ late: true }, "no"]],
  "turn-rotate": [[{ late: false }, "keep"], [{ late: true }, "rotate"]],
  "message-page": [[page, { read: "all", limit: 50, most: 200 }], [{ ...page, sized: true, limit: 1 }, { read: "newest", limit: 1 }],
    [{ ...page, sized: true, limit: 200 }, { read: "newest", limit: 200 }], [{ ...page, sized: true, limit: 0 }, { read: "invalid" }],
    [{ ...page, sized: true, limit: 201 }, { read: "invalid" }], [{ ...page, before: true }, { read: "older", limit: 50 }],
    [{ ...page, after: true }, { read: "changes", limit: 50 }], [{ ...page, before: true, after: true }, { read: "invalid" }],
    ...[1, 25].map(wait => [{ ...page, after: true, waits: true, wait }, { read: "changes", wait }]),
    ...[0, 26, -1].map(wait => [{ ...page, after: true, waits: true, wait }, { read: "invalid", wait: 0 }]),
    [{ ...page, waits: true, wait: 5 }, { read: "all", wait: 0 }]],
  "message-changes": [[{ known: true, added: 200 }, "changes"], [{ known: true, added: 201 }, "reset"], [{ known: false, added: 0 }, "reset"]],
  "chat-polling": [[{}, { active: 1500, idle: 6000, hidden: 60000, wait: 6 }]],
  "message-hold": [[holding, "hold"], [{ ...holding, thinking: false }, "answer"], [{ ...holding, changed: true }, "answer"],
    [{ ...holding, left: 0 }, "answer"], [{ ...holding, waiting: 99 }, "hold"], [{ ...holding, waiting: 100 }, "answer"]],
  "job-wait": [[{ open: 0 }, "10"], [{ open: 2 }, "10"], [{ open: 3 }, "0"]],
  "job-follow": [[followed, { follow: true, ended: false, pace: 300 }], [{ ...followed, changed: false }, { follow: true, ended: false, pace: 2000 }],
    // An older Core, and one whose job has just ended.
    [{ ...followed, revision: false }, { follow: false, ended: false }], [{ ...followed, revision: false, status: "completed" }, { follow: false, ended: true }],
    ...["completed", "failed", "needs_human", "cancelled"].map(status => [{ ...followed, status }, { ended: true }]),
    [{ ...followed, status: "completed", changed: false }, { ended: false, pace: 2000 }],
    [{ ...followed, source: "network", revision: false, changed: false }, { follow: true, ended: false, pace: 2000 }],
    [{ ...followed, source: "http", http: 503, revision: false, changed: false }, { follow: true, ended: false, pace: 2000 }],
    ...[401, 404].map(http => [{ ...followed, source: "http", http, revision: false, changed: false }, { follow: false, ended: false }])],
  "asset-seen": [[{ etag: '"a"', seen: '"x", W/"a"' }, "yes"], [{ etag: '"a"', seen: "*" }, "yes"],
    [{ etag: '"a"', seen: '"ab"' }, "no"], [{ etag: '"a"', seen: "" }, "no"]],
  "compression": [
    ...[["gzip, deflate, br", "br"], ["gzip", "gzip"], ["GZIP;q=0.8, br;q=0.2", "gzip"], ["br;q=0, gzip", "gzip"], ["br;q=0,gzip;q=0", ""], ["*", "br"],
      ["*;q=0", ""], ["br;q=0, *", "gzip"], ["deflate, zstd", ""], ["", ""]].map(([accept, encoding]) => [{ ...answer, accept }, { encoding, vary: true }]),
    [answer, { encoding: "br", level: 5, least: 1024 }], [{ ...answer, accept: "gzip" }, { level: 6 }],
    [{ ...answer, public: true, site: "" }, { encoding: "br", level: 11 }], [{ ...answer, public: true, site: "cross-site", accept: "gzip" }, { encoding: "gzip", level: 9 }],
    // Another website cannot choose the requests of an answer that is compressed.
    ...["cross-site", "same-site", ""].map(site => [{ ...answer, site }, { encoding: "", vary: true }]),
    [{ ...answer, site: "none" }, { encoding: "br" }], [{ ...answer, site: "", bearer: true }, { encoding: "br" }],
    ...[{ method: "POST" }, { cookie: true }, { fixed: true }, { status: 206 }, { type: "font/woff2" }, { type: "image/png" }, { type: "application/zip" }, { type: "" }]
      .map(part => [{ ...answer, ...part }, { encoding: "", vary: false }]),
    [{ ...answer, type: "Text/HTML;charset=utf-8" }, { encoding: "br" }], [{ ...answer, status: 304, public: true }, { encoding: "br", vary: true }]],
  "asset-cache": [[{ current: true }, "public, max-age=31536000, immutable"],
    [{ current: false }, "public, max-age=300, stale-while-revalidate=86400"]],
  "job-check": [
    [poll, { action: "wait", late: false, note: "", seen: "running", failures: 0, delay: 2000 }],
    ...["waiting", "queued"].map(status => [{ ...poll, status }, { action: "wait", seen: status }]),
    ...["completed", "review", "needs_human", "failed", "blocked", ""].map(status => [{ ...poll, status }, { action: "read" }]),
    ...["deleted", "cancelled", "canceled", "stopped"].map(status => [{ ...poll, status }, { action: "gone" }]),
    ...[404, 410].map(http => [refusal(http), { action: "gone" }]),
    ...[408, 429, 500, 502, 503, 504, 524].map(http => [refusal(http), { action: "wait", failures: 1, delay: 2000 }]),
    ...[302, 400, 401, 403, 409].map(http => [refusal(http), { action: "fail" }]),
    [{ ...poll, source: "moved" }, { action: "expire", late: false, note: "" }],
    // Failed checks back off, never past the deadline, and one good check starts over.
    ...[[0, 2000], [1, 4000], [2, 8000], [3, 16000], [4, 30000], [900, 30000]].map(([failures, delay]) =>
      [{ ...poll, source: "network", seen: "waiting", failures }, { action: "wait", seen: "waiting", failures: failures + 1, delay }]),
    [{ ...poll, source: "network", failures: 4, remaining: 700 }, { delay: 700 }],
    [{ ...poll, failures: 9 }, { failures: 0, delay: 2000 }],
    // The deadline adds one note that says what is known, then checks slow down for up to a day.
    [{ ...poll, remaining: 0 }, { action: "wait", late: true, note: "replyRunning", delay: 5000 }],
    [{ ...poll, status: "queued", remaining: -1 }, { note: "replyQueued" }],
    [{ ...poll, source: "network", seen: "waiting", remaining: -1 }, { action: "wait", late: true, note: "replyQueued" }],
    [refusal(503, { remaining: -1 }), { action: "wait", late: true, note: "replySlow" }],
    [{ ...poll, remaining: -600000, late: true }, { action: "wait", note: "", delay: 30000 }],
    // Only a job in line can lack a worker. Once the chat said so, the deadline adds nothing until the job runs.
    ...["waiting", "queued"].flatMap(status => [[{ ...poll, status }, { line: true }], [{ ...poll, status, told: true }, { line: false }],
      [{ ...poll, status, told: true, remaining: 0 }, { late: true, note: "", line: false }]]),
    [{ ...poll, told: true, remaining: 0 }, { note: "replyRunning", line: false }],
    [{ ...poll, source: "network", seen: "waiting" }, { line: false }], [{ ...poll, status: "completed" }, { line: false }],
    [{ ...poll, remaining: -86399999, late: true }, { action: "wait", delay: 60000 }],
    [{ ...poll, remaining: -86400000, late: true }, { action: "expire", note: "" }],
    [{ ...poll, source: "network", remaining: -86400000, late: true }, { action: "expire" }],
    [{ ...poll, status: "completed", remaining: -90000000, late: true }, { action: "read" }],
  ],
  "worker-note": [
    // A named provider, any provider that lists the model, or any provider at all for Automatic.
    [{ ...fleet, provider: "codex", model: "m" }, "replyModelOffline"], [{ ...fleet, provider: "claude", model: "m" }, ""],
    [{ ...fleet, model: "m" }, "replyModelOffline"], [fleet, ""], [{ ...fleet, provider: "gemini" }, ""], [{ ...fleet, model: "other", offers: ["", ""] }, ""],
    [{ ...fleet, states: ["offline", "offline"] }, "replyNoWorker"], [{ ...fleet, model: "m", states: ["online", "online"], offers: ["", "online"] }, ""],
    [{ ...fleet, provider: "claude", model: "m", offers: ["offline", ""] }, "replyModelOffline"],
    [{ ...fleet, provider: "codex", states: ["online", "unknown"] }, ""], [{ ...fleet, providers: [], states: [], offers: [] }, ""]],
  "next-step": [[{ turns: 1, queued: 1 }, "turn"], [{ turns: 0, queued: 1 }, "queued"], [{ turns: 0, queued: 0 }, "done"]],
  "chat-job": [[{ voice: false, bot_id: "chief" }, { kind: "research", work_type: "chat", bot_id: "chief" }],
    [{ voice: true, bot_id: "engineer" }, { kind: "research", work_type: "voice", bot_id: "engineer" }]],
  "job-answer": [[{ status: "running", detail: "", has_report: false, has_question: false }, "wait"],
    [{ status: "completed", detail: "", has_report: true, has_question: false }, "report"],
    [{ status: "completed", detail: "", has_report: false, has_question: false }, "noreport"],
    [{ status: "needs_human", detail: "Clarify?", has_report: false, has_question: true }, "question"],
    [{ status: "blocked", detail: "Not logged in", has_report: false, has_question: false }, "auth"],
    [{ status: "blocked", detail: "exit code 1", has_report: false, has_question: false }, "failed"]],
  "chat-note": [[["Blasto Core blocked exit code 1: {\"error\":true}"], "failed"],
    [["OAuth token expired. Not logged in."], "auth"],
    [["Still working on this. The reply will appear here when it is ready."], "keep"]],
}

test("every rule in the shipped module gives its documented answer", () => {
  for (const [op, cases] of Object.entries(rules)) for (const [input, expected] of cases) {
    const label = op + " " + JSON.stringify(input)
    if (typeof expected === "string") assert.equal(decide(op, input), expected, label)
    else if (expected && typeof expected === "object" && !Array.isArray(expected)) {
      const result = rule(op, input)
      assert.deepEqual(Object.fromEntries(Object.keys(expected).map(key => [key, result[key]])), expected, label)
    } else assert.deepEqual(rule(op, input), expected, label)
  }
})

test("every operation has a rule test", () => {
  const source = readFileSync(new URL("../blasto/main.blasto", import.meta.url), "utf8")
  const operations = [...source.matchAll(/op === "([\w-]+)"/g)].map(match => match[1])
  // These have their own tests or need larger inputs.
  const elsewhere = ["request", "workspace", "fleet", "budget", "usage", "switcher", "switcher-urls", "switcher-menu", "model-catalog", "trust-scope", "space-access"]
  assert.deepEqual(operations.filter(op => !(op in rules) && !elsewhere.includes(op)), [])
  assert.deepEqual(Object.keys(rules).filter(op => !operations.includes(op)), [])
})

test("the bridge groups facts by type and refuses when one is missing", () => {
  const { same_key, ...rest } = rules["license-offline"][0][0]
  assert.equal(same_key, true)
  assert.throws(() => decide("license-offline", rest), BlastoRuntimeError)
  assert.throws(() => decide("license-offline", { ...rest, same_key: null }), BlastoRuntimeError)
  assert.throws(() => decide("license-offline", { ...rest, same_key: "true" }), BlastoRuntimeError)
  assert.throws(() => invoke("license-offline", "{"), BlastoRuntimeError)
  assert.equal(decide("vcs-workflow", ["\ud800"]), "no")
})

test("remembered answers match fresh ones and stay bounded", () => {
  for (let i = 0; i < 1100; i++) recall("viewport", [200 + i, 300])
  assert.equal(recall("viewport", [200, 300]), decide("viewport", [200, 300]))
  assert.equal(recall("theme", ["x".repeat(600)]), "")
})
