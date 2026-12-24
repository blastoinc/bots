import { decide } from "./blasto-runtime.ts"
import type { Message } from "./team.ts"

export type Subscription =
  | { kind: "web"; endpoint: string; keys: { p256dh: string; auth: string } }
  | { kind: "apns" | "fcm"; token: string; platform?: "ios" | "android"; device_id?: string }
export type Registration = Subscription & { id: string }

export interface Notification {
  title: string
  body: string
  thread: string
  parent_id?: string
  message_id: string
  badge: number
}

function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message)
}
function text(value: unknown, name: string) {
  requireValue(typeof value === "string" && value.trim(), "Missing or invalid " + name)
  return value.trim()
}
export function httpsUrl(value: string) {
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}

export function subscription(d: Record<string, any>): Subscription {
  // Browsers serialize PushSubscription without a kind.
  const kind: unknown = d.kind ?? (d.endpoint && d.keys ? "web" : undefined)
  const present = (value: unknown) => typeof value === "string" && !!value.trim()
  const error = decide("push-subscription", {
    kind: typeof kind === "string" ? kind : "", endpoint: present(d.endpoint), https: present(d.endpoint) && httpsUrl(d.endpoint.trim()),
    p256dh: present(d.keys?.p256dh), auth: present(d.keys?.auth), token: present(d.token),
    platform: d.platform === undefined ? "" : typeof d.platform === "string" && d.platform ? d.platform : "invalid",
    device: d.device_id === undefined || present(d.device_id),
  })
  if (error) throw Error(error)
  if (kind === "web")
    return { kind, endpoint: d.endpoint.trim(), keys: { p256dh: d.keys.p256dh.trim(), auth: d.keys.auth.trim() } }
  return { kind: kind as "apns" | "fcm", token: d.token.trim(), platform: d.platform, device_id: d.device_id?.trim() }
}

export function sameTarget(a: Subscription, b: Subscription) {
  if (a.kind === "web" || b.kind === "web") return a.kind === "web" && b.kind === "web" && a.endpoint === b.endpoint
  return a.kind === b.kind && a.token === b.token
}

// Selects the registrations an unregister request refers to.
export function selector(d: Record<string, any>): (r: Registration) => boolean {
  if (d.id !== undefined) {
    const id = text(d.id, "id")
    return (r) => r.id === id
  }
  if (d.endpoint !== undefined) {
    const endpoint = text(d.endpoint, "endpoint")
    return (r) => r.kind === "web" && r.endpoint === endpoint
  }
  const token = text(d.token, "id, endpoint or token")
  requireValue([undefined, "apns", "fcm"].includes(d.kind), "Invalid push kind")
  return (r) => r.kind !== "web" && r.token === token && (!d.kind || r.kind === d.kind)
}

export function notification(msg: Message, group: string | undefined, badge: number): Notification {
  const chars = Array.from(msg.text.replace(/\s+/g, " ").trim())
  return {
    title: msg.sender + (group ? " · " + group : ""),
    body: chars.length > 160 ? chars.slice(0, 159).join("") + "…" : chars.join(""),
    thread: msg.thread,
    parent_id: msg.parent_id,
    message_id: msg.id,
    badge,
  }
}

// The relay holds the APNs, FCM and VAPID credentials. A failure must never affect message delivery.
export async function deliver(url: string, token: string | undefined, notification: Notification, registrations: Registration[]) {
  try {
    const res = await fetch(url, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
      body: JSON.stringify({ notification, registrations }),
      signal: AbortSignal.timeout(5000),
    })
    await res.body?.cancel()
    if (!res.ok) console.warn("Push webhook returned HTTP " + res.status)
  } catch {
    console.warn("Push webhook is unreachable")
  }
}
