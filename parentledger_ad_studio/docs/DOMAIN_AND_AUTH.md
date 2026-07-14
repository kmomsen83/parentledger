# Production domain & authentication

ParentLedger Ad Studio is a **private internal tool**. It must not be publicly usable without authentication.

## Canonical production URL

```env
APP_URL=https://studio.parentledger.org
AUTH_URL=https://studio.parentledger.org
```

Use `studio.parentledger.org` as the public hostname for DNS, TLS, Auth.js callbacks, and cookie settings.

> Note: marketing references may say `studio.parentledger.com`. This project’s configured production host is **`studio.parentledger.org`** via `APP_URL`.

## DNS setup

Point the hostname to your hosting provider:

| Record | Host | Value |
| --- | --- | --- |
| `A` / `AAAA` or `CNAME` | `studio` | Provider target for the Ad Studio deployment |

Examples:

### Vercel

1. Project → Settings → Domains → add `studio.parentledger.org`
2. Create the DNS record Vercel shows (usually `CNAME studio → cname.vercel-dns.com`)
3. Wait for TLS certificate issuance
4. Set production env vars (below) and redeploy

### Railway / Render / Fly.io

1. Attach custom domain `studio.parentledger.org` in the service settings
2. Create the `CNAME` (or `A`) record provided by the host
3. Enable HTTPS / managed certificates
4. Ensure the service listens on the platform’s assigned port and trusts `X-Forwarded-*` headers

### Reverse proxy (nginx / Cloudflare)

- Terminate TLS for `studio.parentledger.org`
- Proxy to the Node process (`next start`) or container
- Forward `Host`, `X-Forwarded-Proto=https`, `X-Forwarded-For`
- Do not expose `/storage`, Postgres, or render worker ports publicly

## Required production environment

```env
NODE_ENV=production
APP_URL=https://studio.parentledger.org
AUTH_URL=https://studio.parentledger.org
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

- `AUTH_COOKIE_DOMAIN=.parentledger.org` if you need cookies scoped to ParentLedger subdomains
- Leave empty to default to host-only cookies for `studio.parentledger.org`

## Auth.js / Auth callback URLs

With Auth.js (NextAuth v5) credentials provider:

| Setting | Value |
| --- | --- |
| Application URL | `https://studio.parentledger.org` |
| Auth base | `https://studio.parentledger.org/api/auth` |
| Sign-in page | `https://studio.parentledger.org/login` |
| CSRF / session endpoints | `https://studio.parentledger.org/api/auth/*` |
| Invite accept | `https://studio.parentledger.org/invite?token=...` |
| Password reset | `https://studio.parentledger.org/reset-password?token=...` |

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

Unauthenticated users are redirected to `/login`. Authenticated users hitting `/login` or `/` are redirected to `/dashboard`.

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

These are rejected when `NODE_ENV=production`.
