# Configuration

The app reads configuration from environment variables.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SERVICE_PORT` | `8123` | HTTP service port. |
| `SERVICE_HOST` | falls back to `HOST_BIND_ADDR` | In-container/app bind address. Use `0.0.0.0` in Docker. |
| `HOST_BIND_ADDR` | `127.0.0.1` | HTTP bind address. |
| `PIRATE_RADIO_PUBLIC_URL` | local service URL | URL placed in notifications. |
| `PIRATE_RADIO_LIBRARY_DIR` | `output/library` | Durable text, JSON, audio, cached images, optional alignment, legacy progress, host fingerprints (`cloud-hosts.json`), and manifest root. |
| `PIRATE_RADIO_STATE_PATH` | `<library>/state.json` | Seen/pending/decision state file. |
| `PIRATE_RADIO_FEED_URL` | Pirate Wires RSS feed | Legacy/simple single-feed override. If set without `PIRATE_RADIO_FEEDS`, only Pirate Wires is polled at this URL. |
| `PIRATE_RADIO_FEEDS` | Pirate Wires + Hyperdimensional | JSON array of `{ "id", "name", "type", "url" }` feed configs. `type` is `pirate-wires` or `substack`. |
| `PIRATE_RADIO_POLL_INTERVAL_MS` | `900000` | Poll interval. |
| `PIRATE_RADIO_MAX_NOTIFICATIONS_PER_POLL` | `1` | Notification cap per poll. |
| `PIRATE_RADIO_ENABLE_ALIGNMENT` | `true` | Word-level alignment is on by default. Set to `false` to skip timestamps and highlighting. |
| `PIRATE_RADIO_DISABLED_PARSERS` | empty | Comma-separated parser ids skipped by `matchParser`. Empty leaves the compiled registry unchanged. Extract does not call `matchParser`. The compiled registry is empty, and the service does not load `src/parsers/domains` at request time. |
| `DATABASE_URL` | none | Required Postgres connection URL for application identity and per-user state. |
| `PIRATE_RADIO_OIDC_ISSUER` | none | Required exact Authentik provider issuer URL. |
| `PIRATE_RADIO_OIDC_CLIENT_ID` | none | Required OIDC client id. |
| `PIRATE_RADIO_OIDC_CLIENT_SECRET` | none | Required OIDC client secret. |
| `PIRATE_RADIO_OIDC_SCOPES` | `openid profile email groups` | OIDC scopes requested at login. |
| `PIRATE_RADIO_IDENTITY_SETTINGS_URL` | Authentik issuer origin plus `/if/user/#/settings` | Central profile page linked from the account menu. |
| `PIRATE_RADIO_MEMBER_GROUP` | `pirate-radio-users` | Group required for all protected routes. |
| `PIRATE_RADIO_ADMIN_GROUP` | `pirate-radio-admins` | Group required for admin and maintenance routes. |
| `PIRATE_RADIO_SESSION_HOURS` | `24` | Fixed, non-rolling opaque session lifetime. |
| `PWR_HEADLESS` | unset | Set to `true` for Docker/headless Playwright. |
| `PWR_PROFILE_DIR` | `.playwright-profile` | Playwright browser profile path. Use a durable mounted path in Docker. |
| `X_API_BEARER_TOKEN` | none | App-only X API bearer token. The Post lookup API uses it first. Cloud extract is the fallback when that call does not claim the link or fails. |
| `XAI_API_KEY` | none | Required for approved TTS generation. |
| `CURSOR_API_KEY` | none | Cursor user or repository-scoped service-account key used by `src/cloudExtract.ts` to launch Cloud Agents against `feocco/pirate-radio` for unsupported article URLs. Extract does not open a PR. The extract wait fails closed after 10 minutes. |
| `PIRATE_RADIO_CLOUD_MODEL` | `grok-4.7` | Model id passed to `Agent.create` for cloud extract and host-adapter agents. A blank value keeps `grok-4.7`. |
| `HA_URL` | none | Home Assistant base URL. |
| `HA_LONG_LIVED_TOKEN` | none | Home Assistant WebSocket token. |
| `HOMELAB_FUNCTIONS_URL` | none | Notification broker URL. Credit reports POST to `/v1/credits/report` on this origin. |
| `HOMELAB_FUNCTIONS_TOKEN` | none | Notification broker bearer token. The same token authorizes credit reports. |
| `PIRATE_RADIO_REAUTH_URL` | none | Tailnet-only login browser URL used in auth-required notifications. |

Deployment-specific Compose, Tailnet exposure, monitoring, and real secrets
belong in the private `homelab-config` repo.
