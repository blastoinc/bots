import { generateKeyPairSync, sign } from "node:crypto"

const { privateKey, publicKey } = generateKeyPairSync("ed25519")
export const licenseEnv = {
  BLASTO_LICENSE_KEY: "key",
  LICENSE_ED25519_PUBLIC_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
}
/** Signed approval for a mocked Blasto Admin check-in. */
export function approval() {
  const date = offset => new Date(Date.now() + offset).toISOString()
  const body = Buffer.from(JSON.stringify({
    issuedAt: date(-1000), nextCheckInAt: date(86400000), expires_at: date(7 * 86400000),
    license_id: "lic", tenant_id: "tenant", plan: "pro", entitlements: { products: ["bots"] },
    access: "active", state: "active", offlineGraceHours: 72, renewUrl: "https://admin.blasto.dev/renew",
  })).toString("base64url")
  return Response.json({ ok: true, api_version: "1", signed: body + "." + sign(null, Buffer.from(body), privateKey).toString("base64url") })
}
