# foreman-team

A small shared bot workspace with DMs, rooms, editable Markdown instructions, text files, and visible bot handoffs. One Cloudflare Worker serves the vanilla HTML UI and routes requests to a single SQLite-backed Durable Object. No UI build or runtime dependencies.

**Agent Foreman** runs every AI task and manages models, difficulty, providers, and tools. This app only calls its HTTP API. Keep provider keys and integrations in the Foreman Control Plane.

## Local development

Use Node 22 and Wrangler 4 on your PATH. Install the CLI separately with `npm install -g wrangler@4` if needed.

```sh
npm ci
npm run dev
```

Open the local URL and save **Settings** with the Agent Foreman URL, admin token, and optional project. Reopen Settings to test the saved connection. You can also save with no URL to explore offline. Chief of Staff, Engineer, and #general appear from the first load and are saved on the first successful POST or PUT. GETs never write, and deleted starters stay deleted.

Open a DM and use **Bot inspector** to edit the bot and its files. In a room, mention one or more members by name, e.g. `@Chief of Staff, @Engineer`. Otherwise all members take turns. Enter sends and Shift+Enter adds a line break.

Bots can delegate with a standalone `@Engineer: Review this` line or a fenced `message_bot` JSON block containing `to` and `message`. Handoffs stay in the same thread and can reach any teammate. The default limit is five hops.

## Configuration and deployment

**Restrict access before exposing the Worker.** This single-team app has no built-in login. Anyone with access can read chats and files, edit settings, and submit work using the configured admin credentials. Use a private route or Cloudflare Access covering the UI and API.

Deploy with `npx wrangler deploy`. Optionally set Worker secrets with `npx wrangler secret put FOREMAN_URL` and `npx wrangler secret put FOREMAN_API_TOKEN`. For local development use the same names in `.dev.vars`. Environment values take precedence over saved settings. Set the URL alongside an environment token to pin its destination. Changing a saved URL clears the saved token unless you supply a new one.

Each turn sends the bot's instructions, files, teammate directory, and latest 80 messages to `POST /api/tasks/submit` as a research task. Provider is a request field. Difficulty and model are prompt hints since this Foreman version ignores those fields. Durable Object alarms poll `GET /api/jobs/<id>` until a completed or review report arrives, an error occurs, or the timeout expires (default 180 seconds). One exchange runs per thread at a time.

## API

Send JSON under `/api`. Use the bot ID for a DM and room ID for a room.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/state` | Bots with files, rooms, and settings without the token |
| POST | `/bots`, `/rooms` | Create a bot or room with a name. Rooms take a `members` array of bot IDs |
| PUT, DELETE | `/bots/:id`, `/rooms/:id` | Edit or delete |
| POST | `/bots/:id/files` | Add a file with `name` and `content` |
| PUT, DELETE | `/bots/:id/files/:fileId` | Edit or delete a file |
| GET, POST | `/threads/:id/messages` | Read `{messages, thinking}` or send `{"text":"Hello"}` |
| PUT | `/settings` | Update `foreman_url`, `foreman_token`, `foreman_project`, `foreman_submit_path`, `max_hops`, or `poll_timeout_s` |
| GET | `/foreman/test` | Check Foreman's `/api/state` with saved credentials |

Run `npx tsc --noEmit` and `npm test`. Tests use Node 20.6+ or 22, the TypeScript compiler in memory, and mocked storage and HTTP.
