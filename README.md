# Roster Discord bot

Discord bot for **Roster**, the platform behind the Arkhon Industries drone-services marketplace.
Clients follow their jobs, pilots find and accept missions, and both get DM alerts. Everyone can
check service status and reach support. It is part of the Arkhon bots, with the Certa and Ops bots,
and follows the same conventions (see `CLAUDE.md`).

## Features

- **Account linking:** `/roster link code:<code>` with a one-time code from Roster, and `/roster unlink`.
  The confirmation mentions it when you are also linked to Certa.
- **Status:** `/roster status`, plus automatic posts to `#roster-status` when Roster changes state.
  The role is pinged only for degraded or outage.
- **Event alerts:** a signed `POST /webhooks/roster` endpoint. Personal events are DMed to the linked
  user, and broadcasts go to configured channels.
- **Bot settings on the Arkhon website:** pilots open the **Pilot Network** page to link Discord and
  choose:
  - which DM alerts they get;
  - mission alert filters: minimum payout, maximum distance and services;
  - quiet hours in their own time zone. DMs are held until quiet hours end, and urgent ones can come through anyway;
  - a daily digest DM at the hour they choose.

  The page also has a **Send a test DM** button and a command reference.

  `/roster alerts` edits the same alert list from Discord.
- **Product commands:**
  - `/roster today` and `/roster schedule`.
  - `/roster jobs` and `/roster job id:<n>`.
  - `/roster missions`: accept with a confirmation.
  - `/roster earnings`, `/roster credentials` and `/roster stats`.
  - `/roster step`: post live field updates from the field.
  - `/roster duty`: go on or off duty.
- **Support:** `/roster help` shows FAQ answers from `bots/roster/faq.json` and a button that opens a
  private support ticket through the shared ticket flow.

## Quick start (mock mode, no Roster API needed)

Requires Node 22 and pnpm 10.

```bash
pnpm install
cp .env.example .env      # set DISCORD_TOKEN, DISCORD_APPLICATION_ID, DISCORD_GUILD_ID; keep ROSTER_CLIENT=mock
pnpm roster:dev
```

In Discord:

1. Run `/roster link code:PILOT-123456`. Use `CLIENT-123456` for a client account. Any 6–32 character code works once.
2. Try `/roster jobs`, `/roster job`, `/roster missions`, `/roster earnings`, `/roster credentials`, `/roster alerts`, `/roster help`, and `/roster status`.

To test events and status locally, set `ROSTER_WEBHOOK_SECRET` (and optionally
`ROSTER_STATUS_CHANNEL_ID`), then:

```bash
pnpm roster:event payout.paid --discord <your Discord user ID>   # DM alert
pnpm roster:event service.status_changed --state outage          # status post + role ping
pnpm roster:mock-status degraded Uploads are slow                # picked up by the poller
```

## Docker

```bash
cp .env.example .env   # fill in
docker compose up -d --build roster
```

The container starts as root only long enough to give the `node` user its data directory (some
hosts mount volumes owned by root), then runs as `node`. It stores its SQLite database in the
`roster-data` volume and listens on port 8080 for
Roster webhooks. Put TLS in front of it and give Roster `https://<host>/webhooks/roster`. To mention
Certa links, mount the Certa bot's data volume read-only and set `CERTA_DB_PATH` (commented out in
`docker-compose.yml`).

## Discord setup

1. Create an application and bot at https://discord.com/developers/applications. No privileged
   intents are needed.
2. Invite it with the `bot` and `applications.commands` scopes.
3. Grant these permissions:
   - Send Messages, Embed Links, and Read Message History in `#roster-status` and any event channels.
   - Create Private Threads, Send Messages in Threads, and Manage Threads in the support channel.
   - Manage Channels in the ticket category, if you use channel mode or the fallback.
4. Make the status role mentionable, or give the bot **Mention @everyone, @here, and All Roles**.
5. Commands register on startup: in `DISCORD_GUILD_ID` if set (instant), globally otherwise.

## Configuration

Every variable is documented in `.env.example`. Blank values use the default.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID` | required | Bot credentials |
| `DISCORD_GUILD_ID` | | Register commands to one guild |
| `ROSTER_CLIENT` | `http` | `http` or `mock` |
| `ROSTER_API_BASE_URL`, `ROSTER_API_TOKEN` | required for `http` | Roster bot API (`https://arkhonindustries.com/api/bot`) |
| `ROSTER_STATUS_URL` | | Separate status endpoint; the platform's `/api/health` works |
| `ROSTER_APP_URL` | `https://arkhonindustries.com/app` | Links in job embeds |
| `ROSTER_DB_PATH` | `./data/roster.sqlite` | Bot database |
| `ROSTER_TIMEZONE` | `America/Denver` | "Today" for dates |
| `ROSTER_WEBHOOK_SECRET` | | HMAC secret; webhook server off when blank |
| `ROSTER_WEBHOOK_HOST`, `ROSTER_WEBHOOK_PORT` | `0.0.0.0`, `8080` | Webhook listener |
| `ROSTER_EVENT_ROUTES` | | `event.type=channelId,...` for broadcast events |
| `ROSTER_STATUS_CHANNEL_ID` | | `#roster-status` |
| `ROSTER_STATUS_ROLE_ID` | | Pinged for degraded/outage only |
| `ROSTER_STATUS_POLL_SECONDS` | `60` | 0 disables polling |
| `ROSTER_STATUS_CONFIRMATIONS` | `2` | Polls that must agree before posting |
| `ROSTER_SUPPORT_CHANNEL_ID`, `ROSTER_STAFF_ROLE_ID` | | Enable support tickets (set both) |
| `ROSTER_TICKET_MODE` | `thread` | `thread` or `channel` |
| `ROSTER_TICKET_CATEGORY_ID` | | Category for ticket channels |
| `ROSTER_TICKET_ARCHIVE_CHANNEL_ID` | | Closed-ticket summaries |
| `ROSTER_SUPPORT_URL` | `https://arkhonindustries.com/contact` | Shown when tickets are off |
| `ROSTER_FAQ_PATH` | `bots/roster/faq.json` | FAQ file |
| `CERTA_DB_PATH` | | Certa bot database, read-only |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

## Going live

Production runs on **Cloudflare Containers** with its database on **D1**, the same way as the Ops bot.
`docs/deploy.md` walks through it end to end: the Discord application, the GitHub secrets, the
`.github/workflows/ci-deploy.yml` deploy, the website's settings, and checking each side. `pnpm roster:doctor` checks
that every credential and ID in `.env` works and prints the invite link.

## Connecting the real Roster API

The platform serves the bot API from the `Arkhon-Industries` repo (`app/api/bot/v1`, live on
`main`). `docs/roster-backend-contract.md` lists every endpoint, field, error code and event. The
database migration is applied. To connect:

1. Generate two secrets, for example with `openssl rand -hex 32`. Set them on both sides:

   | Platform | Bot |
   | --- | --- |
   | `DISCORD_BOT_API_TOKEN` | `ROSTER_API_TOKEN` |
   | `DISCORD_BOT_WEBHOOK_SECRET` | `ROSTER_WEBHOOK_SECRET` |

2. Set the URLs on each side:
   - Platform: `DISCORD_BOT_WEBHOOK_URL=https://<bot host>/webhooks/roster`.
   - Bot: `ROSTER_CLIENT=http` and `ROSTER_API_BASE_URL=https://arkhonindustries.com/api/bot`.
3. Users link from **Settings → Arkhon Pilot Network** or the **Pilot Network** page on the website.
   During the rollout only admins can link (`DISCORD_BOT_ROLES` in the website repo).

## Development

```bash
pnpm typecheck && pnpm test
```
