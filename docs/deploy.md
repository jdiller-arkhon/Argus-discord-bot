# Putting the Roster bot live on Cloudflare

The bot runs the same way as the Ops bot (`jdiller-arkhon/Arkhon-ops-bot`, `deploy/cloudflare`). The
setup has four parts:

- **The bot:** the unchanged `bots/roster/Dockerfile` image runs on **Cloudflare Containers** as one
  always-on instance. It holds the Discord gateway connection, so commands, buttons and DMs work
  exactly as they do anywhere else.
- **The Worker:** a small Worker (`deploy/cloudflare`, named `argus-bot`) sits in front of it. It
  forwards `/webhooks/roster` (alerts from the Arkhon website) and `/healthz`. It starts the
  container every 5 minutes if it isn't running, and restarts it when the settings change.
- **The database:** D1, in the `argus-bot` database, which already exists in the Cloudflare account.
  The container sends its queries to `http://d1.internal`. The Worker intercepts that address,
  which is never public, and runs the queries against the D1 binding. The bot applies its own
  migrations on startup.
- **The website:** the Arkhon site is already live. That covers the bot API at
  `https://arkhonindustries.com/api/bot/v1`, its tables, and the Pilot Network page, which is
  admins only while `DISCORD_BOT_ROLES` is `["admin"]`.

**Requirements:** the Cloudflare account must be on the **Workers Paid** plan, because Containers
aren't on the free plan. Deploys run from GitHub Actions, which has Docker, so you don't need
Docker on your own computer.

## 1. Make two shared secrets

On your own computer:

```bash
openssl rand -hex 32   # API token
openssl rand -hex 32   # webhook secret
```

Each one goes in two places, and must be identical in both:

| Secret | Website (`arkhon-industries` Worker) | Bot (GitHub secret, copied to the `argus-bot` Worker) |
| --- | --- | --- |
| API token | `DISCORD_BOT_API_TOKEN` | `ROSTER_API_TOKEN` |
| Webhook secret | `DISCORD_BOT_WEBHOOK_SECRET` | `ROSTER_WEBHOOK_SECRET` |

## 2. Create the Discord application

1. Go to https://discord.com/developers/applications and choose **New Application**. Name it
   `Roster`, and upload `assets/roster-icon.png` as the icon.
2. On **General Information**, copy the **Application ID**. That is `DISCORD_APPLICATION_ID`.
   Leave **Interactions Endpoint URL** blank.
3. On **Bot**:
   - choose **Reset Token** and copy the token. That is `DISCORD_TOKEN`;
   - upload `assets/roster-banner.png` as the banner;
   - turn **Public Bot** off;
   - leave all three privileged intents off.
4. On **Installation**, turn on Guild Install only. Give it the scopes `bot` and
   `applications.commands`, and permissions integer `360777509904`. The permissions are listed in
   `bots/roster/src/setup/checks.ts`. They do not include Administrator.
5. In Discord, turn on **Settings → Advanced → Developer Mode**. Then right-click and **Copy ID** on
   the Pilot Network server. That is `DISCORD_GUILD_ID`. Copy any channel and role IDs you want
   too:
   - `ROSTER_STATUS_CHANNEL_ID` and `ROSTER_STATUS_ROLE_ID`, for status posts;
   - `ROSTER_SUPPORT_CHANNEL_ID` and `ROSTER_STAFF_ROLE_ID`, for support tickets.
6. Invite the bot with this link, after putting in your IDs:

   ```
   https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=360777509904&guild_id=<GUILD_ID>&disable_guild_select=true
   ```

## 3. Add the GitHub secrets

In GitHub, open **Roster-discord-bot → Settings → Secrets and variables → Actions** and add these
repository secrets:

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare → My Profile → API Tokens → Create Token. Use the **Edit Cloudflare Workers** template, and add **Account → D1 → Edit** and **Account → Containers → Edit** |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare dashboard → Workers & Pages, in the right-hand column |
| `DISCORD_TOKEN`, `DISCORD_GUILD_ID` | From step 2 |
| `ROSTER_API_TOKEN`, `ROSTER_WEBHOOK_SECRET` | From step 1 |
| Any optional settings | For example `ROSTER_STATUS_CHANNEL_ID`. Every name in `.env.example` is copied, except the ones the deployment sets itself |

`DISCORD_APPLICATION_ID` defaults to the Roster application (`1560080288967823510`), and
`ROSTER_CLIENT=http`, `ROSTER_API_BASE_URL` and `ROSTER_STATUS_URL` default to the live Arkhon site,
so you don't need to set them.

## 4. Deploy

Run **Actions → CI and deploy → Run workflow**. Every push to the default branch also deploys. The
workflow:

1. checks the code: typecheck, tests, build, and a Docker image build;
2. deploys the Worker and builds and pushes the bot image (`pnpm deploy:cloudflare`);
3. copies the bot settings from the GitHub secrets to the Worker (`wrangler secret bulk`). Only
   names from `.env.example` are copied, never the Cloudflare token.

Within 5 minutes, the cron starts the bot. It connects to Discord, registers `/roster` in your
server, and applies its D1 migrations. When a setting changes, the Worker restarts the bot within 5
minutes.

The Worker's address is `https://argus-bot.<your-subdomain>.workers.dev`, which you can find under
Workers & Pages → `argus-bot`. You can also give it a custom domain.

## 5. Point the website at the bot

In Cloudflare, open **Workers & Pages → `arkhon-industries` → Settings → Variables and Secrets**,
add these secrets, then deploy:

| Name | Value |
| --- | --- |
| `DISCORD_BOT_API_TOKEN` | API token from step 1 |
| `DISCORD_BOT_WEBHOOK_SECRET` | Webhook secret from step 1 |
| `DISCORD_BOT_WEBHOOK_URL` | `https://argus-bot.<your-subdomain>.workers.dev/webhooks/roster` |
| `PILOT_NETWORK_INVITE_URL` | Optional: the server's `https://discord.gg/…` invite, for the Join button |

## 6. Check it

- **Website:** go to Admin console → **Pilot Network → Bot connection → Check connection**. It
  checks the three settings above, that the bot is running and connected to Discord, and that
  both sides hold the same webhook secret.
- **Bot:** put the same values in a local `.env` and run
  `pnpm roster:doctor --public-url https://argus-bot.<your-subdomain>.workers.dev`. It checks the
  Discord token, the server, every channel ID and the Roster API token.
- **Logs:** `pnpm --filter @arkhon/roster-cloudflare tail`, or Workers & Pages → `argus-bot` → Logs.
  If a required setting is missing, `/healthz` answers 503 with the list.
- **End to end:** on the Pilot Network page, choose **Generate link code**. Run
  `/roster link code:<code>` in Discord, then choose **Send a test DM**.

## Opening it to pilots

In the website repo, change `DISCORD_BOT_ROLES` in `lib/platform/discord-bot/rollout.ts` from
`["admin"]` to `["admin", "pilot"]`, then deploy.

## Without Cloudflare

The same image runs anywhere Docker runs. Use `docker compose up -d --build roster` with a `.env`,
and it uses the SQLite file at `ROSTER_DB_PATH` instead of D1. Give the website
`https://<host>/webhooks/roster`, with TLS in front.
