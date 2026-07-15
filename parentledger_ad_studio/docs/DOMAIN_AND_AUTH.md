# Production domain & authentication

ParentLedger Ad Studio is a **private internal tool**. It must not be publicly usable without authentication.

## Canonical production URL

```env
APP_URL=https://parentledger.org/studio
AUTH_URL=https://parentledger.org/studio
BASE_PATH=/studio
```

The app is served under the **`/studio` path** on `parentledger.org` (not a separate subdomain).

## Why `/studio` was opening `/landing`

`parentledger.org` is Firebase Hosting for the Flutter web app. The catch-all rewrite sent **every unknown path** (including `/studio`) to Flutter `index.html`, and the web landing gate then sent unsigned visitors to `/landing`.

That is fixed by:

1. Firebase Hosting rewrites for `/studio` and `/studio/**` → Cloud Run service `parentledger-ad-studio`
2. Flutter landing gate skipping paths under `/studio`

Until the Cloud Run service is deployed and Firebase Hosting is redeployed, `/studio` will not serve Ad Studio.

## Firebase + Cloud Run (recommended)

1. Build and deploy Ad Studio to Cloud Run in the same GCP project as Firebase (`parentledger-prod`):

```bash
cd parentledger_ad_studio
gcloud run deploy parentledger-ad-studio \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars "BASE_PATH=/studio,APP_URL=https://parentledger.org/studio,AUTH_URL=https://parentledger.org/studio,AUTH_TRUST_HOST=true"
# Also set AUTH_SECRET, DATABASE_URL, and other secrets via Secret Manager / --set-secrets
```

2. Redeploy Firebase Hosting so the `/studio` rewrites in `firebase.json` are live:

```bash
firebase deploy --only hosting
```

3. Confirm `https://parentledger.org/studio/login` loads Ad Studio (not `/landing`).

## DNS / hosting setup

`parentledger.org` already points at Firebase. Ad Studio is mounted at `/studio` via Hosting → Cloud Run rewrite.

| Approach | Notes |
| --- | --- |
| Firebase → Cloud Run | Configured in root `firebase.json` (`serviceId: parentledger-ad-studio`) |
| Same host, path rewrite | Do **not** strip `/studio` — Next.js `BASE_PATH=/studio` expects the prefix |

### Reverse proxy (nginx / Cloudflare) — alternative

- Terminate TLS for `parentledger.org`
- Proxy `/studio` (and `/studio/*`) to the Node process (`next start`) or container
- Forward `Host`, `X-Forwarded-Proto=https`, `X-Forwarded-For`
- Keep the `/studio` prefix (matches Next.js `basePath`)
- Do not expose `/storage`, Postgres, or render worker ports publicly

### Vercel / Railway / similar

1. Deploy Ad Studio as its own service (or path-routed project)
2. Set production env vars below (`APP_URL`, `AUTH_URL`, `BASE_PATH=/studio`)
3. Point Firebase `/studio` rewrite at that backend (Cloud Run is the path that keeps `parentledger.org` as the host)

## Required production environment

```env
NODE_ENV=production
APP_URL=https://parentledger.org/studio
AUTH_URL=https://parentledger.org/studio
BASE_PATH=/studio
AUTH_SECRET=<long-random-secret>
AUTH_TRUST_HOST=true
AUTH_COOKIE_DOMAIN=.parentledger.org
AUTH_SESSION_MAX_AGE_HOURS=8
DATABASE_URL=postgresql://...
INITIAL_OWNER_EMAIL=you@parentledger.org
# Do NOT set ALLOW_DEV_ADMIN / DEV_ADMIN_* in production
ALLOW_DEV_ADMIN=false
```

Optional cookie domain:

- `AUTH_COOKIE_DOMAIN=.parentledger.org` if you need cookies scoped across ParentLedger subdomains/paths
- Leave empty for host-only cookies on `parentledger.org`

## Auth.js / Auth callback URLs

With Auth.js (NextAuth v5) credentials provider and `BASE_PATH=/studio`:

| Setting | Value |
| --- | --- |
| Application URL | `https://parentledger.org/studio` |
| Auth base | `https://parentledger.org/studio/api/auth` |
| Sign-in page | `https://parentledger.org/studio/login` |
| CSRF / session endpoints | `https://parentledger.org/studio/api/auth/*` |
| Invite accept | `https://parentledger.org/studio/invite?token=...` |
| Password reset | `https://parentledger.org/studio/reset-password?token=...` |

Trusted host:

- `AUTH_TRUST_HOST=true` (required behind proxies/load balancers)
- Production `APP_URL` must be `https://`

## Cookie & session hardening

Production cookies are configured as:

- `httpOnly: true`
- `secure: true` (`__Secure-` / `__Host-` prefixes where applicable)
- `sameSite: lax`
- Session max age from `AUTH_SESSION_MAX_AGE_HOURS` (default 8 hours)
- Server-side `AuthSession` rows enable revocation

Unauthenticated users are redirected to `/login` (publicly `…/studio/login`). Authenticated users hitting `/login` or `/` are redirected to `/dashboard`.

## Access model

- No public registration / no “Create Account” CTA
- First OWNER is created by `npm run prisma:seed` using `INITIAL_OWNER_EMAIL`
- Additional users are added only via expiring, single-use, revocable invitation links
- Roles: `OWNER`, `ADMIN`, `EDITOR`, `VIEWER`
- Uploaded screenshots and rendered MP4s are served only through authenticated (or render-worker token) routes

## Seeding the first owner

```bash
# set in your secret store / CI env — never commit real values
export INITIAL_OWNER_EMAIL="you@parentledger.org"
# optional; if omitted, seed prints a one-time strong password once
export INITIAL_OWNER_TEMP_PASSWORD=""

npm run prisma:migrate
npm run prisma:seed
```

## Development-only admin

```env
ALLOW_DEV_ADMIN=true
DEV_ADMIN_EMAIL=...
DEV_ADMIN_PASSWORD=...
```

These are rejected when `NODE_ENV=production` on a real HTTPS production `APP_URL`.
