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
const outgoing = { busy: false, late: false, mode: "", queued: 0 }
const poll = { source: "job", http: 0, refused: false, status: "running", seen: "", failures: 0, remaining: 60000, late: false }
const refusal = (http, more) => ({ ...poll, source: "http", status: "", http, ...more })
const turn = { model: "", provider: "", smart: "", bot_model: "gpt-4o", bot_provider: "openai", bot_smart: "" }
const pick = { provider: "", model: "", voice: "", smart: "true", catalog_smart: true, providers: ["gemini", "main"],
  types: ["gemini", "claude"], usable: ["yes", "yes"], defaults: ["", "claude-opus-5-6"], serving: [] }
const asked = { provider: "", model: "", resolved_provider: "", resolved_model: "", result_provider: "", result_model: "" }
const upload = { extension: ".png", sent: "image/png", category: "image", size: 10, max_bytes: 100, nested: false,
  accepted: ["image/png"], blocked_extensions: [".exe"], blocked_types: ["text/html"] }
const merge = { provider: "github", mergeable: "true", more: false, blocking: [], verdict: "", draft: false, merged: false,
  state: "open", mergeable_state: "clean" }
const setup = { step: "url", reply: "", value: "", choice: "", url_ok: true, has_token: false, has_database: false, has_providers: false }
const chat = { before: true, after: false, count: "", unit: "", hour: "", minute: "", period: "" }
const job = { same_schedule: true, same_run: true, same_owner: true, same_bot: true, same_workspace: true,
  same_conversation: true, kind: "bots", status: "done" }
const push = { kind: "web", endpoint: true, https: true, p256dh: true, auth: true, token: false, platform: "", device: true }
const entry = { category: "goal", source_service: "core", confidence: 1, version: 1, utc_time: true }
const newer = { time: 0, versions: 0, active: true, old_active: true, pinned: false, old_pinned: false }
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
  "turn-resolve": [[pick, { provider: "main", model: "" }], [{ ...pick, smart: "false" }, { provider: "main", model: "claude-opus-5-6" }],
    [{ ...pick, smart: "", catalog_smart: false }, { provider: "main", model: "claude-opus-5-6" }],
    // Claude must be usable. Several other providers leave the choice to Core.
    [{ ...pick, usable: ["yes", "no"] }, { provider: "gemini", model: "" }],
    [{ ...pick, types: ["gemini", "ollama"] }, { provider: "", model: "" }], [{ ...pick, usable: ["no", "no"] }, { provider: "", model: "" }],
    [{ ...pick, providers: ["gemini"], types: ["gemini"], usable: ["no"], defaults: [""] }, { provider: "gemini" }],
    [{ ...pick, voice: "grok-voice" }, { provider: "", model: "" }], [{ ...pick, voice: "auto" }, { provider: "main" }],
    [{ ...pick, provider: "gemini" }, { provider: "gemini", model: "" }],
    [{ ...pick, model: "x", serving: ["gemini"] }, { provider: "gemini", model: "x" }],
    [{ ...pick, model: "x", serving: ["gemini", "main"] }, { provider: "", model: "x" }]],
  "core-route": [[{ ...asked, provider: "claude", model: "auto" }, { provider: "claude", model: undefined }],
    [{ ...asked, provider: "claude", resolved_provider: "claude", resolved_model: "opus" }, { provider: "claude", model: "claude-opus" }],
    [{ ...asked, provider: "claude", model: "m", resolved_provider: "claude", resolved_model: "default" }, { provider: "claude", model: "m" }],
    // A fallback replaces both names. A job that named nothing stays unnamed.
    [{ ...asked, provider: "claude", model: "m", resolved_provider: "gemini" }, { provider: "gemini", model: undefined }],
    [{ ...asked, provider: "claude", result_provider: "xai", result_model: "grok-4.7" }, { provider: "xai", model: "grok-4.7" }],
    [{ ...asked, resolved_provider: "claude", resolved_model: "claude-opus-5-6" }, { provider: undefined, model: undefined }],
    [{ ...asked, model: "claude-opus-5-6[1m]" }, { provider: undefined, model: "claude-opus-5-6[1m]" }],
    [{ ...asked, provider: "claude", model: "a\r\nb" }, { provider: undefined, model: undefined }]],
  // user, refused notice, the other bot's answer, next user, its answer, scheduled message inside the refused turn
  "prompt-history": [[{ phase: "find", turn: 0, refused: "", sender: ["user", "system", "bot", "user", "bot", "bot"], blocked: ["no", "yes", "no", "no", "no", "no"],
    legacy: ["no", "no", "no", "no", "no", "no"], scheduled: ["no", "no", "no", "no", "no", "yes"] }, { turn: 2, refused: "1" }],
    [{ phase: "keep", turn: 0, refused: "1", last: 2, answering: false, sender: ["user", "system", "bot", "user", "bot", "bot"], blocked: ["no", "yes", "no", "no", "no", "no"],
    legacy: ["no", "no", "no", "no", "no", "no"], scheduled: ["no", "no", "no", "no", "no", "yes"] }, { turn: 2, kept: "3,4,5" }],
    [{ phase: "keep", turn: 0, refused: "1", last: 1, answering: true, sender: ["user", "system", "bot"], blocked: ["no", "yes", "no"], legacy: ["no", "no", "no"],
      scheduled: ["no", "no", "no"] }, { turn: 1, kept: "0,2" }],
    [{ phase: "find", turn: 0, refused: "", sender: ["user", "system", "bot", "user"], blocked: ["no", "no", "no", "no"], legacy: ["no", "yes", "no", "no"],
      scheduled: ["no", "no", "no", "no"] }, { turn: 2, refused: "1" }],
    [{ phase: "keep", turn: 0, refused: "1", last: 2, answering: false, sender: ["user", "system", "bot", "user"], blocked: ["no", "no", "no", "no"], legacy: ["no", "yes", "no", "no"],
      scheduled: ["no", "no", "no", "no"] }, { turn: 2, kept: "3" }],
    [{ phase: "keep", turn: 0, refused: "", last: 1, answering: false, sender: ["user", "bot"], blocked: ["no", "no"], legacy: ["no", "no"], scheduled: ["no", "no"] }, { turn: 1, kept: "0,1" }],
    // A later batch continues the turn count and the refused turns of the batch before.
    [{ phase: "find", turn: 1, refused: "", sender: ["bot", "system", "user"], blocked: ["no", "no", "no"], legacy: ["no", "yes", "no"],
      scheduled: ["no", "no", "no"] }, { turn: 2, refused: "1" }],
    [{ phase: "keep", turn: 1, refused: "1", last: 2, answering: false, sender: ["bot", "user", "bot"], blocked: ["no", "no", "no"], legacy: ["no", "no", "no"],
      scheduled: ["no", "no", "no"] }, { turn: 2, kept: "1,2" }],
    [{ phase: "keep", turn: 0, refused: "", last: 0, answering: false, sender: [], blocked: [], legacy: [], scheduled: [] }, { turn: 0, kept: "" }]],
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
  "sso-session": [[{ until: 9e4, checked_at: 5e4, revoked: false, now: 6e4 }, "fresh"], [{ until: 9e4, checked_at: 4e4, revoked: false, now: 6e4 }, "check"],
    [{ until: 9e4, checked_at: 5e4, revoked: true, now: 6e4 }, "end"], [{ until: 6e4, checked_at: 5e4, revoked: false, now: 6e4 }, "end"]],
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
  "gate-path": [[["/api/setup"], "managed"], [["/api/worksheets/a"], "structured"], [["/api/worksheetsx"], "other"]],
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
  "storage-fields": [[[{ name: "provider", state: "text", value: "s3", url: false }, { name: "bucket", state: "text", value: "a b", url: false },
    { name: "prefix", state: "empty", value: "", url: false }, { name: "region", state: "blank", value: "", url: false }],
  [{ name: "bucket", message: "Invalid storage identifier", keep: true }, { name: "region", message: "Required text", keep: false }]]],
  loopback: [[["app.localhost"], "yes"], [["127.0.0.1"], "yes"], [["localhost.evil.test"], "no"], [["evillocalhost"], "no"], [["127.0.0.2"], "no"]],
  "database-choice": [[{ pinned: false, chosen: false, hyperdrive: true, d1: true }, "hyperdrive"],
    [{ pinned: false, chosen: false, hyperdrive: false, d1: true }, "d1"],
    [{ pinned: false, chosen: false, hyperdrive: false, d1: false }, "durable_object"],
    [{ pinned: true, chosen: false, hyperdrive: true, d1: false }, ""],
    [{ pinned: false, chosen: true, hyperdrive: true, d1: false }, ""]],
  "setup-start": [[{ ask_database: true, has_url: true, has_token: true }, "verify"], [{ ask_database: false, has_url: true, has_token: false }, "token"]],
  "setup-resume": [[{ step: "database", has_url: false, has_token: false, has_providers: false }, "url"],
    [{ step: "database", has_url: true, has_token: true, has_providers: false }, "verify"],
    [{ step: "routing", has_url: true, has_token: true, has_providers: false }, "provider"],
    [{ step: "routing", has_url: true, has_token: true, has_providers: true }, "team"],
    [{ step: "repo", has_url: true, has_token: true, has_providers: false }, "repo"]],
  "setup-step": [[setup, { error: "", next: "token", label: "urlSaved" }], [{ ...setup, step: "model", choice: "Codex", value: "sk-secret" }, { error: "enterModel" }],
    [{ ...setup, step: "endpoint", choice: "Workers AI", value: "a".repeat(32) }, { error: "", next: "model" }],
    [{ ...setup, step: "database", has_url: false, has_token: false }, { error: "", next: "url" }],
    [{ ...setup, step: "done" }, { error: "already" }]],
  "schedule-failure": [[{ source: "core", status: 404 }, { status: 404, key: "scheduleMissing" }], [{ source: "core", status: 401 }, { status: 502, key: "scheduleFailed" }],
    [{ source: "syntax", status: 0 }, { status: 400 }]],
  "schedule-interval": [[[60], { key: "scheduleMinute" }], [[300], { key: "scheduleEvery", count: 5 }], [[90], { key: "scheduleSeconds", count: 90 }]],
  "schedule-chat": [[{ ...chat, count: "2", unit: "hours" }, { kind: "interval", prompt: "before", every_minutes: 120 }],
    [{ ...chat, hour: "12", period: "a" }, { kind: "daily", time: "00:00" }], [{ ...chat, hour: "13", period: "p" }, { kind: "" }], [{ ...chat, after: true, count: "2", unit: "h" }, { kind: "" }]],
  "schedule-delay": [[{ complete: false }, "4000"], [{ complete: true, paused: true }, "300000"], [{ complete: true, paused: false }, "30000"]],
  "schedule-job": [[job, "deliver"], [{ ...job, status: "running" }, "wait"], [{ ...job, same_owner: false }, "skip"], [{ ...job, kind: "vibe" }, "skip"]],
  "push-subscription": [[push, ""], [{ ...push, https: false }, "Push endpoint must use https"], [{ ...push, kind: "fcm" }, "Missing or invalid token"]],
  "worksheet-answer": [[{ input_type: "select", allow_custom: false, values: ["a"], options: ["a"] }, ""], [{ input_type: "select", allow_custom: false, values: ["z"], options: ["a"] }, "Unknown option"],
    [{ input_type: "text", allow_custom: false, values: ["a", "b"], options: [] }, "Choose one answer"]],
  "worksheet-question": [[{ named: true, repeated: false, typed: true, input_type: "text", has_options: false }, "yes"], [{ named: true, repeated: false, typed: true, input_type: "select", has_options: false }, "no"]],
  "worksheet-status": [[["submit", ""], "submitted"], [["", "draft"], "in_progress"]],
  "attachment-check": [[upload, ""], [{ ...upload, extension: ".exe" }, "attachmentBlocked"], [{ ...upload, sent: "text/html" }, "attachmentBlocked"], [{ ...upload, category: "" }, "attachmentType"],
    [{ ...upload, size: 0 }, "attachmentEmpty"], [{ ...upload, size: 0, nested: true }, "empty_entry"], [{ ...upload, size: 101 }, "attachmentTooLarge"], [{ ...upload, sent: "audio/wav" }, "attachmentMismatch"]],
  "attachment-total": [[{ count: 10, max_count: 10, bytes: 5, max_bytes: 5 }, ""], [{ count: 11, max_count: 10, bytes: 0, max_bytes: 5 }, "attachmentCount"], [{ count: 1, max_count: 10, bytes: 6, max_bytes: 5 }, "attachmentTotal"]],
  "attachment-disposition": [[{ inline: true, content_type: "image/png", inline_types: ["image/png"] }, "inline"], [{ inline: true, content_type: "text/plain", inline_types: ["image/png"] }, "attachment"]],
  "memory-entry": [[entry, "yes"], [{ ...entry, confidence: 1.1 }, "no"], [{ ...entry, source_service: "x" }, "no"]],
  "memory-merge": [[{ ...newer, time: 1 }, "replace"], [newer, "keep"], [{ ...newer, time: 9, versions: -1, old_active: false }, "keep"], [{ ...newer, time: -9, versions: 1, active: false }, "replace"]],
  "memory-refused": [[{ same_source: true, active: true, version: 1 }, "yes"], [{ same_source: true, active: true, version: 2 }, "no"],
    [{ same_source: false, active: true, version: 1 }, "no"], [{ same_source: true, active: false, version: 1 }, "no"]],
  "memory-categories": [[["i prefer tea", "i prefer", "we use tabs", "hello"], ["preference", "", "convention", ""]]],
  "remote-route": [[["PATCH", "/remote-sessions/a"], "yes"], [["POST", "/remote-sessions/a/webauthn/challenges/b/respond"], "yes"], [["DELETE", "/remote-sessions"], "no"], [["GET", "/secrets/a"], "no"]],
  "remote-controller": [[["takeover"], "human"], [["pause_ai"], "paused"], [["other"], ""]],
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
  "chat-polling": [[{}, { active: 1500, idle: 6000, hidden: 60000 }]],
  "asset-seen": [[{ etag: '"a"', seen: '"x", W/"a"' }, "yes"], [{ etag: '"a"', seen: "*" }, "yes"],
    [{ etag: '"a"', seen: '"ab"' }, "no"], [{ etag: '"a"', seen: "" }, "no"]],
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
    [refusal(503, { refused: true }), { action: "fail" }],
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
    [{ ...poll, remaining: -86399999, late: true }, { action: "wait", delay: 60000 }],
    [{ ...poll, remaining: -86400000, late: true }, { action: "expire", note: "" }],
    [{ ...poll, source: "network", remaining: -86400000, late: true }, { action: "expire" }],
    [{ ...poll, status: "completed", remaining: -90000000, late: true }, { action: "read" }],
  ],
  "next-step": [[{ turns: 1, queued: 1 }, "turn"], [{ turns: 0, queued: 1 }, "queued"], [{ turns: 0, queued: 0 }, "done"]],
  "chat-job": [[{ voice: false, bot_id: "chief" }, { kind: "code", work_type: "chat", bot_id: "chief" }],
    [{ voice: true, bot_id: "engineer" }, { kind: "code", work_type: "voice", bot_id: "engineer" }]],
  "job-answer": [[{ status: "running", detail: "", has_report: false, has_question: false }, "wait"],
    [{ status: "completed", detail: "", has_report: true, has_question: false }, "report"],
    [{ status: "completed", detail: "", has_report: false, has_question: false }, "noreport"],
    [{ status: "needs_human", detail: "Clarify?", has_report: false, has_question: true }, "question"],
    [{ status: "blocked", detail: "Not logged in", has_report: false, has_question: false }, "auth"],
    [{ status: "blocked", detail: "exit code 1", has_report: false, has_question: false }, "failed"]],
  "chat-note": [[["Blasto Core blocked exit code 1: {\"error\":true}"], "failed"],
    [["Blasto Core blocked your request for safety reasons."], "keep"],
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
