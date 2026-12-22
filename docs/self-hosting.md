# Self-hosting Blasto Bots

## Provision the installation

Copy `.env.example` to a private `.env` for Node or Compose. On Workers use
deployment secrets for the same license settings. Set `BLASTO_LICENSE_KEY`
and `LICENSE_ED25519_PUBLIC_KEY` (raw 32-byte public key in base64url).
Obtain the key and signed `LICENSE_MANIFEST` from Blasto Inc. Keep the
signing key outside the installation. A missing or invalid authorization
locks Setup too. Keep access private until the first owner has signed in.

The manifest format is unpadded base64url JSON, a dot and the base64url
Ed25519 signature over the encoded JSON segment. The signed fields are
`product` ("bots"), `license_sha256` (lowercase hex digest of the UTF-8
license key), `status` ("active") and `expires_at` (UTC timestamp).
Replace a provisioned manifest when it expires.

Bots posts the key as `license_key`, product and a fresh nonce to
`ADMIN_PUBLIC_URL` (default https://admin.blasto.dev) at
`/api/licenses/verify`. A v1 response must confirm active, valid status
alongside the provisioned manifest. Admin can alternatively return a fresh
`manifest` signed with the matching nonce in its payload. Confirm signing
support and set `LICENSE_RENEW_URL` to your HTTPS renewal portal before rollout. The default opens Blasto Admin.

Requests and scheduled work check approval before execution. Idle installations
check hourly. Network failures and 5xx responses allow previously approved
installations up to `LICENSE_OFFLINE_GRACE_HOURS` (default 72, zero disables)
within both expiration dates. A denial clears approval. API requests receive
402 with `LICENSE_SUSPENDED`, `suspended_unpaid` and `renewUrl`. Renew and
reload. Queued work retries within a minute. Jobs already accepted by an
external Blasto Core instance remain under its control. No customer records
are deleted on suspension. Legacy workspace HMAC verification cannot authorize
the installation.

## Run one instance

- With Node 24 from a source checkout, use
  `node --experimental-transform-types --env-file=.env src/server.ts`.
- For the private image, sign in to Docker Hub, set `BOTS_IMAGE` to the
  licensed tag, then run `docker compose pull && docker compose up -d --no-build`.
  To build locally use `docker compose up -d --build --pull never` with
  the base image available. The final image runs as user node. Minification
  reduces source exposure but cannot prevent inspection.
- On a VPS, AWS or Kubernetes use a single replica with persistent writable
  storage at `/data`, a private secret store and a TLS reverse proxy preserving
  Host. Set `PUBLIC_URL` to the external HTTPS origin. Probe `GET /healthz`
  for process liveness. SIGTERM and SIGINT drain requests and alarm work.
  Native requests are buffered with a 32 MiB limit.
- For a private local install set `BLASTO_LOCAL_MODE=true` and open
  http://127.0.0.1:8080. Only localhost, its subdomains, 127.0.0.1 and
  [::1] allow HTTP cookies and loopback CORS. Keep the listener private.
  Compose publishes only on IPv4 loopback.

## Storage and delivery

SQLite uses `SQLITE_PATH` and supports migration snapshots. PostgreSQL uses
`STORAGE_BACKEND=postgres`, a dedicated `DATABASE_URL` with TLS and the
`psql` client on PATH (included in Docker). Grant table creation and CRUD.
Each synchronous KV operation starts a client process. Use this option for
low traffic. SQLite migration and recovery endpoints are unavailable on
PostgreSQL. Back up the database and object directory or bucket together.

Choose `OBJECT_STORAGE_BACKEND=local` with `OBJECT_STORAGE_PATH` or `s3`
with the HTTPS path-style endpoint, region, bucket, optional prefix and
access keys listed in the example. MinIO uses the same SigV4 settings.
Local disk uses the existing R2 pointer shape. Keep the directory private.
On Workers retain BotsDO and optionally bind R2_BUCKET with backend `r2`.
Without an object binding the existing Durable Object fallback remains.

Use `SMTP_HOST`, port 465, `SMTP_SECURE=true`, user, password and
`EMAIL_FROM` for implicit TLS with AUTH PLAIN. Plaintext mode supports
only a trusted unauthenticated relay. Workers retain the EMAIL binding.
Without a transport, messages stay in the development outbox.
