# Self-hosting Blasto Bots

This guide is for administrators. For a guided install that needs at most your
domain, see [Install without technical knowledge](SETUP.md#install-without-technical-knowledge).

Blasto Bots is free. It needs no license key, no Blasto account and no login to
download. It never contacts a Blasto server. Model providers, Cloudflare or a
MySQL host may still charge you for what you use there.

## Prepare the installation

Copy `.env.example` to a private `.env` for Node or Compose. On Workers use
deployment secrets for the same settings.

Set `BLASTO_SETUP_CODE` to a long random code that you make up, such as the
output of `openssl rand -hex 16`. Whoever enters it on the first visit creates
the owner. Without it nobody can claim the installation, and the setup page
says so. It has no use once the owner exists. It is not needed in
[local mode](#run-one-instance) or with
[Blasto Core sign-in](SETUP.md#sign-in-with-blasto-core).

Optional Cloudflare Turnstile uses `TURNSTILE_SITE_KEY` and
`TURNSTILE_SECRET_KEY`. Leave both unset to keep browser forms working without
a bot check. Set both to enforce verification. `TURNSTILE_REQUIRED=true` fails
closed when either key is missing. Never commit the secret.

Earlier versions needed a license from Blasto Admin. Those settings are ignored
now and can be removed. Records from that time stay in your database unused.

## Run one instance

Use the [Blasto stack installer](SETUP.md#install-without-technical-knowledge)
or the Docker image `ghcr.io/blastoinc/bots`. The only Blasto code in the image
is the minified server bundle, and it runs as user node.

To try it on your own computer, with nothing else to set:

```sh
docker run -d --name blasto-bots -p 127.0.0.1:8080:8080 -v bots:/data \
  -e BLASTO_LOCAL_MODE=true ghcr.io/blastoinc/bots:latest
```

Open http://127.0.0.1:8080 and create the owner.

- With Compose, take `docker-compose.yml` from this repository, prepare `.env`
  and run `docker compose pull && docker compose up -d --no-build`. Set
  `BOTS_IMAGE=ghcr.io/blastoinc/bots:<version>` to stay on one version.
- To build the image yourself, run `docker compose up -d --build --pull never`
  in a checkout with the base image available.
- On a VPS, AWS or Kubernetes use a single replica with persistent writable
  storage at `/data`, a private secret store and a TLS reverse proxy preserving
  Host. Set `PUBLIC_URL` to the external HTTPS origin. Probe `GET /healthz`
  for process liveness. SIGTERM and SIGINT drain requests and alarm work.
  Native requests are buffered with a 36 MiB limit, enough for a 25 MB file
  sent as base64. Allow the same size in the reverse proxy.
  Bots compresses its answers itself and leaves out those that hold a new session
  or token. Keep compression off in the reverse proxy.
- For a private local install set `BLASTO_LOCAL_MODE=true` and open
  http://127.0.0.1:8080. Only localhost, its subdomains, 127.0.0.1 and
  [::1] allow HTTP cookies, loopback CORS and creating the owner without a
  setup code. Never use local mode on a port that others can reach, since the
  host name of a request can be forged. Compose publishes only on IPv4 loopback.

## Update

Blasto Bots does not check for new versions and does not update itself. New
versions appear in the
[releases](https://github.com/blastoinc/bots/releases) and at
[blasto.dev/updates](https://blasto.dev/updates/). Back up your data, then run
`docker compose pull && docker compose up -d --no-build`. Your data stays in the
`bots` volume and your database. From a checkout run `git pull` and repeat the
build or `npm run deploy:cloudflare`.

Report problems and request features at
[blastoinc/bugs](https://github.com/blastoinc/bugs).

## Storage and delivery

Hyperdrive and D1 exist only on Cloudflare. On your own server connect to
MySQL directly. It is the recommended database for self-hosting too:

```sh
STORAGE_BACKEND=mysql
DATABASE_URL=mysql://user:password@db.example.com:3306/bots
SQLITE_PATH=bots.sqlite
```

Use MySQL 8 with a dedicated database whose user can create tables, read and
write. TLS with certificate and hostname checks is on by default. It is off
for localhost, 127.0.0.1 and ::1, or with `?ssl=false` on a trusted private
network. For a private CA set `NODE_EXTRA_CA_CERTS`. SQLite keeps a local
working copy at `SQLITE_PATH`, and every change is then committed to MySQL.
To move an existing SQLite installation, keep its file and set the two
variables. Its data is copied on the first start. With an empty SQLite file
Bots restores from MySQL. See [how data is saved](../README.md#how-data-is-saved)
for outages and ownership. Leave `DATABASE_PROVIDER` unset on Node.

SQLite alone uses `SQLITE_PATH` and supports migration snapshots. PostgreSQL uses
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
