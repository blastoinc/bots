import { decide } from "./blasto-runtime.ts"

const subjects = {
  welcome_signup: "Welcome to Blasto Bots",
  email_verification: "Verify your email",
  password_reset: "Reset your password",
  security_alert: "Security alert",
  invite: "Workspace invitation",
  notification: "Workspace update",
  waitlist_approved: "Waitlist approved",
}
type Kind = keyof typeof subjects
export const notices = {
  human_needed: "Human input needed · Check your Planning Worksheet or bot conversation for a question.",
  bot_activity: "Bot activity · A task reached a milestone. Open the conversation to review it.",
  worker_health: "Worker health · A task failed. Check the provider connection and recent rollouts.",
}
type Category = keyof typeof notices
export function preferences(db: SyncKvStorage) {
  return { human_needed: true, bot_activity: false, worker_health: true,
    ...db.get<Partial<Record<Category, boolean>>>("preferences"), security_alert: true, password_reset: true }
}

export function address(value: unknown) {
  const email = typeof value === "string" ? value.trim() : ""
  return email && email.length <= 254 ? decide("email-address", [email]) : ""
}

export function template(kind: Kind, message: string) {
  const subject = "Blasto Bots · " + subjects[kind]
  const safe = message.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  return {
    subject,
    text: subject + "\n\n" + message + "\n\nBlasto Inc · blasto.dev",
    html: '<main style="font:16px/1.6 system-ui;max-width:560px;margin:auto;overflow-wrap:anywhere">' +
      '<h2 style="color:#ad4828">' + subject + '</h2><p>' + safe + '</p><small>Blasto Inc · blasto.dev</small></main>',
  }
}
type Mail = ReturnType<typeof template> & { to: string; from: { email: string; name: string }; replyTo: string }
export interface EmailConfig {
  EMAIL?: { send(mail: Mail): Promise<unknown> }
  EMAIL_FROM?: string
  EMAIL_FROM_NAME?: string
  EMAIL_REPLY_TO?: string
  DEV_OUTBOX?: string
}

export const outbox: Mail[] = []
export function sender(env: EmailConfig) {
  const email = env.EMAIL_FROM || "bots@blasto.dev"
  return { from: { email, name: env.EMAIL_FROM_NAME || "Blasto Bots" }, replyTo: env.EMAIL_REPLY_TO || email }
}
export async function send(env: EmailConfig, to: string, kind: Kind, message: string) {
  const mail = { to, ...sender(env), ...template(kind, message) }
  if (!env.EMAIL) {
    outbox.push(mail)
    if (outbox.length > 50) outbox.shift()
    if (env.DEV_OUTBOX === "true") console.log(mail.text)
    return "outbox"
  }
  try {
    await env.EMAIL.send(mail)
    return "sent"
  } catch {
    return "failed"
  }
}
export async function notify(db: SyncKvStorage, env: EmailConfig, category: Category) {
  const owner = db.get<{ email?: string; verified?: boolean }>("owner")
  if (owner?.verified && owner.email && preferences(db)[category])
    await send(env, owner.email, "notification", notices[category])
}
