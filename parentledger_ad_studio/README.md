# ParentLedger Ad Studio

Internal marketing MVP for creating short-form ParentLedger video ads (TikTok, Instagram Reels, Facebook Reels, YouTube Shorts).

Users can upload screenshots, choose a campaign theme, generate AI ad concepts, edit scripts, create voiceovers, preview Remotion compositions, render MP4s, and export a publishing package with captions and hashtags.

This is a **separate Next.js application**. It does not modify the ParentLedger Flutter app.

## Architecture

| Layer | Technology |
| --- | --- |
| Web app | Next.js App Router, React, TypeScript (strict), Tailwind CSS, shadcn/ui |
| Auth | Auth.js (NextAuth v5) credentials + RBAC roles, invitations, 2FA |
| Database | PostgreSQL + Prisma ORM |
| Storage | Local filesystem (default) or Supabase Storage |
| AI scripts | OpenAI Responses API (or mock provider) |
| Voiceover | ElevenLabs TTS (or mock provider) |
| Video | Remotion compositions + `@remotion/renderer` worker |
| Media tooling | FFmpeg / ffprobe (optional for duration probing) |
| Validation | Zod (client + server) |
| Tests | Vitest (unit) + Playwright (e2e) |

Production URL: **`https://parentledger.org/studio`** (`APP_URL`, with `BASE_PATH=/studio`). See [docs/DOMAIN_AND_AUTH.md](docs/DOMAIN_AND_AUTH.md) for DNS/proxy, cookies, callbacks, and trusted-host settings.

## Private access & roles

- No public registration or “Create Account” button
- First OWNER is seeded via `INITIAL_OWNER_EMAIL` (never hardcoded in source)
- Team members join through expiring, single-use, revocable invitation links
- Roles: `OWNER`, `ADMIN`, `EDITOR`, `VIEWER`
- HTTP-only secure cookies, session expiry, login rate limits, account lockout
- Optional TOTP 2FA, password reset, session revocation, audit logging
- Media and renders require authentication (or the render-worker token)

## Google Veo (AI video)

See [docs/VEO.md](docs/VEO.md). Generate Ad creates cinematic clips via Veo (or mock), then Remotion composites real ParentLedger screenshots, captions, voiceover, and CTA into a 1080×1920 MP4.

```
Browser  →  Next.js API routes  →  Prisma / Storage / AI / TTS
                                      ↓
                               Render worker polls RenderJob queue
                                      ↓
                               Remotion renders 1080×1920 MP4
```

## Requirements

- **Node.js** 20+ (tested with Node 24)
- **PostgreSQL** 14+ (local service or Docker)
- **FFmpeg / ffprobe** recommended for media probing (app still runs without them)
- Optional: OpenAI API key, ElevenLabs API key, Supabase project

## Quick start

```bash
cd parentledger_ad_studio
npm install
cp .env.example .env   # already present if you cloned this workspace
```

### PostgreSQL

**Option A — local PostgreSQL (this machine uses port 5432):**

```sql
CREATE ROLE adstudio LOGIN PASSWORD 'adstudio' CREATEDB;
CREATE DATABASE parentledger_ad_studio OWNER adstudio;
```

**Option B — Docker Compose:**

```bash
docker compose up -d
```

Update `DATABASE_URL` in `.env` if needed:

```env
DATABASE_URL="postgresql://adstudio:adstudio@localhost:5432/parentledger_ad_studio?schema=public"
```

### Migrate and seed

```bash
npm run prisma:generate
npm run prisma:migrate
```

Set owner email in `.env` (do not commit real values):

```env
INITIAL_OWNER_EMAIL="you@parentledger.org"
# optional; if omitted, seed prints a one-time strong password once
INITIAL_OWNER_TEMP_PASSWORD=""
```

Development-only admin (never in production):

```env
ALLOW_DEV_ADMIN="true"
DEV_ADMIN_EMAIL="admin@parentledger.local"
DEV_ADMIN_PASSWORD="AdStudioDev123!"
```

```bash
npm run prisma:seed
```

Seed creates:

- OWNER from `INITIAL_OWNER_EMAIL`
- Optional DEV admin when `ALLOW_DEV_ADMIN=true` (non-production only)
- ParentLedger brand settings + feature toggles
- Six Remotion template definitions
- Caption styles + compliance rules
- Sample media placeholder + sample ad projects

Full domain / cookie / callback documentation: [docs/DOMAIN_AND_AUTH.md](docs/DOMAIN_AND_AUTH.md).

### Launch

Terminal 1 — web app:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000)

Terminal 2 — render worker (required for MP4 renders):

```bash
npm run worker:dev
```

Optional — Remotion Studio:

```bash
npm run remotion:studio
```

## Environment variables

See `.env.example`. Important values:

| Variable | Purpose | Default |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection | local adstudio DB |
| `AUTH_SECRET` | Auth.js secret (≥16 chars) | required |
| `APP_URL` | Public app URL | `http://localhost:3000` (prod: `https://parentledger.org/studio`) |
| `AUTH_URL` | Auth.js canonical URL | defaults to `APP_URL` |
| `BASE_PATH` | Next.js path prefix | empty locally / `/studio` in prod |
| `AUTH_COOKIE_DOMAIN` | Cookie domain | empty / `.parentledger.org` in prod |
| `AUTH_SESSION_MAX_AGE_HOURS` | Session lifetime | `8` |
| `INITIAL_OWNER_EMAIL` | Seed OWNER email | required for seed |
| `INITIAL_OWNER_TEMP_PASSWORD` | Optional seed password | generated if omitted |
| `ALLOW_DEV_ADMIN` | Enable dev admin seed | `false` (forbidden in production) |
| `DEV_ADMIN_EMAIL` / `DEV_ADMIN_PASSWORD` | Dev admin only | empty |
| `OPENAI_API_KEY` | Live AI generation | empty → mock |
| `OPENAI_MODEL` | Model id (env-driven) | `gpt-4.1-mini` |
| `ELEVENLABS_API_KEY` | Live TTS | empty → mock |
| `ELEVENLABS_VOICE_ID` | Default voice | documented sample |
| `ELEVENLABS_MODEL_ID` | TTS model | `eleven_multilingual_v2` |
| `STORAGE_PROVIDER` | `local` or `supabase` | `local` |
| `LOCAL_MEDIA_DIRECTORY` | Local media root | `./storage/media` |
| `RENDER_OUTPUT_DIRECTORY` | Render output | `./storage/renders` |
| `MOCK_AI` | Force mock AI | `true` |
| `MOCK_TTS` | Force mock TTS | `true` |
| `MAX_UPLOAD_SIZE_MB` | Upload limit | `50` |

Environment variables are validated at runtime via Zod in `src/lib/env.ts`.

## npm scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Next.js development server |
| `npm run build` | Production build |
| `npm run start` | Start production server |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest unit tests |
| `npm run test:e2e` | Playwright critical path |
| `npm run prisma:generate` | Generate Prisma client |
| `npm run prisma:migrate` | Run migrations |
| `npm run prisma:seed` | Seed database |
| `npm run remotion:studio` | Open Remotion Studio |
| `npm run worker:dev` | Start render worker |
| `npm run worker:start` | Start render worker |
| `npm run render:test` | Smoke-test Remotion render path |

## Feature map

### Working with mocks (no paid API keys)

With `MOCK_AI=true` and `MOCK_TTS=true` (defaults):

- Login / logout / protected routes
- Dashboard stats + provider health
- Create Ad 9-step wizard
- Five distinct mock ad concepts
- Concept selection + script editor + targeted revision endpoints
- Mock voiceover MP3 + caption segmentation + scene timing
- Remotion Player preview (6 compositions)
- Compliance checker before render
- Render queue + worker → downloadable MP4
- Copy caption / hashtags / YouTube text
- Publishing ZIP (MP4 + text files)
- Mark as manually posted
- Media library upload (local storage) with redaction checklist
- Brand settings + feature toggles

### Live providers

Set keys and turn mocks off:

```env
MOCK_AI=false
OPENAI_API_KEY=sk-...
MOCK_TTS=false
ELEVENLABS_API_KEY=...
```

### Intentionally stubbed (future)

Social auto-post adapters in `src/lib/publishing/adapters.ts`:

- Meta Content Publishing
- TikTok Content Posting
- YouTube Data API
- Buffer / schedulers

These throw until credentials and platform approval exist. Manual download + copy + ZIP export is the MVP publishing path.

## Remotion templates

1. **Real User Story** — hook → phone screenshot → CTA  
2. **Message Conflict** — text bubbles → organized record  
3. **Expense and Receipt** — fictional expense/receipt → tracking CTA  
4. **Custody Calendar** — confusion → organized schedule blocks  
5. **Legal Organization** — scattered materials → organized view + disclaimer  
6. **Fast Feature Montage** — calendar / expenses / screenshots / CTA  

All compositions accept typed props validated by Zod (`compositionPropsSchema`).

## Privacy guidance

- Storage is private by default; media is served through authenticated `/api/media/file` routes.
- Upload UI includes a redaction checklist (names, phones, schools, case numbers, etc.).
- Default AI generation uses textual descriptions — do not send private screenshots to AI unless you explicitly enable visual analysis later.
- Never commit `.env` or real family data.
- Provider API keys never ship to the browser.

## API cost control

- Keep `MOCK_AI` / `MOCK_TTS` true during UI development.
- Prefer shorter ad lengths (10–15s) when using live TTS.
- Concept generation and script revisions are logged in `AIUsageLog` with token/cost estimates when available.
- Render locally; Remotion bundling is the heavy step — keep the worker running separately.

## Testing

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
```

E2E expects Postgres seeded and `npm run dev` (Playwright can start the web server). For full render assertions, also run `npm run worker:dev`.

## Production notes

1. Set strong `AUTH_SECRET` and production `DATABASE_URL`.
2. Use Supabase (or similar) for durable media storage.
3. Run web + worker as separate processes (or containers).
4. Restrict CORS / auth to internal marketing users.
5. Monitor render disk usage under `RENDER_OUTPUT_DIRECTORY`.

## Troubleshooting

| Issue | Fix |
| --- | --- |
| Prisma shadow DB error | Grant `CREATEDB` to the DB role, or set `shadowDatabaseUrl` |
| Renders stuck in `QUEUED` | Start `npm run worker:dev` |
| FFmpeg health red | Install FFmpeg and set `FFMPEG_PATH` / `FFPROBE_PATH`, or ignore for mock TTS |
| Login fails | Re-run `npm run prisma:seed` |
| Remotion bundle fails | Ensure Node 20+, free disk space, run `npm run remotion:studio` to debug |

## Test login

Development (when `ALLOW_DEV_ADMIN=true`):

- **Email:** value of `DEV_ADMIN_EMAIL` (local example: `admin@parentledger.local`)
- **Password:** value of `DEV_ADMIN_PASSWORD` (never commit production secrets)

Production / first owner:

- Use `INITIAL_OWNER_EMAIL` and the one-time password printed by `npm run prisma:seed` (or `INITIAL_OWNER_TEMP_PASSWORD` if you set it in your secret store).
- Change the password after first login. Enable 2FA from Settings.
