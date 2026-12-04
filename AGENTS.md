# Instructions for the agent

Read this file at the start of every session. Keep it short and correct; update it when the project changes.

## Project
<!-- One or two sentences: what the app does and for whom. Link SPEC.md. -->
Lab Booking is a web application that allows students to browse available laboratory sessions, book time slots, and manage their reservations. Administrators can manage laboratory schedules and bookings. See SPEC.md for goals, non-goals and acceptance criteria.

## Commands
<!-- How to install, run, test. Keep these exact and working. -->
- Install: npm install
- Run: npm start
- Test: npm test
- Coverage: npm run coverage
- MCP server: npm run --silent mcp (VS Code and Claude Code start it from .vscode/mcp.json / .mcp.json). It acts as the user whose session token is `MCP_TOKEN` in `.env`; `npm run mcp:token` signs in and prints one.
- Model feature: `GEMINI_API_KEY` (and optional `MODEL_NAME`) in `.env`. Without a key the suggestions use the keyword fallback. Tests never call the model: they pass a fake client.
- First time in a codespace: `cp .env.example .env`, then `npm run setup` (starts Postgres in Docker, creates the tables, seeds the demo data). The scripts read `DATABASE_URL` from `.env`; `.env` is git-ignored and the local password is a throwaway.
- Database: `npm run db:up` / `npm run db:down` (start / stop the container; data survives in a Docker volume), `npm run db:migrate` (applies only migrations that have not run yet; never edit one that has), `npm run db:seed` (safe to repeat).
- The seed creates `student@example.com` and `admin@example.com` and prints a random password for each once; set `SEED_STUDENT_PASSWORD` / `SEED_ADMIN_PASSWORD` in `.env` to choose your own. To get a new password, delete that user row and seed again. Admins manage lab sessions at /admin.
- CI (.github/workflows/ci.yml) starts a PostgreSQL 16 service container for the test and coverage jobs; the tests migrate the empty database themselves and never need `.env`.
- `npm test` and `npm run coverage` need the local database running (`npm run db:up`). They never use DATABASE_URL from .env (that is production, Neon): test/setup-env.js points them at TEST_DATABASE_URL or the local Docker database, and refuses a neon.tech address. They run migrations themselves, use their own throwaway users and run one test file at a time.
- The app runs the migrations itself when it starts (after it starts listening; it retries until the database answers, and /health answers 503 until they are done). `npm run db:migrate` still works by hand. `SEED_ON_START=true` makes it seed too.
- Neon is not reachable from this codespace (port 5432 times out over IPv4, IPv6 has no route); the deployed app on Render reaches it.
- Live: https://webdev-121326030.onrender.com (`/health` for a quick check; the free service sleeps after ~15 minutes idle, so the first request can take up to a minute). The address is also in course.json, which `node checks/ex4.mjs` reads.
- Deploy: Render builds the Dockerfile from `main` (Frankfurt, free plan) and deploys only after CI passes; the database is Neon (Frankfurt). Real values live in Render's Environment, never in git: DATABASE_URL, PUBLIC_BASE_URL, GEMINI_API_KEY, MODEL_NAME, the seed passwords, and later the Google client id and secret. PORT is set by Render, NODE_ENV by the Dockerfile. On the first deploy, SEED_ON_START=true loads the demo data; remove it afterwards. Health check path: /health.
- Docker: `docker build -t myapp .` then `docker run --rm -it -p 3000:3000 --env-file .env myapp`. The image has no .env inside; the platform (Render) supplies the variables. With a local database, `localhost` inside the container is the container itself: add `--network webdev-121326030_default -e DATABASE_URL=postgres://postgres:labbooking@labbooking-pg:5432/labbooking`. CI builds the image on every push.
- Start-up: the app stops with `missing <NAME>: see .env.example` when a required variable is missing (only `DATABASE_URL` is required; the list is in src/config.js). `GET /health` answers 200 `{"status":"ok","db":"ok"}` or 503 when the database does not answer.
- Registration: /register (public page) → `POST /api/auth/register` → `authService.register`: a student account that cannot sign in until the emailed link (`GET /api/auth/confirm?token=…`, one use, 24 hours) is opened; `POST /api/auth/resend-confirmation` sends a new one. Email goes through Brevo (`src/clients/brevoClient.js`, needs `BREVO_API_KEY` and `EMAIL_FROM`); without them registering answers 503. Tests pass a fake mailer (`createApp({ mailer })`) and never send real email. Migrations 006 and 007.
- Google sign-in: /api/auth/google/start → Google → /api/auth/google/callback (state and PKCE). Needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and PUBLIC_BASE_URL; the redirect URI is PUBLIC_BASE_URL + /api/auth/google/callback and must be listed in the Google OAuth client. Tests never call Google: they pass a client with a fake fetch.
- Sessions: random token in an HttpOnly cookie (`sid`), stored hashed in the `sessions` table; 7 days idle, 30 days absolute.

## Conventions
<!-- Folder layout, naming, where business rules live, how errors are returned to the client. -->
- Backend code lives in src/, organized into routes, services, and data access.
- Frontend HTML, CSS, and JavaScript files live in public/.
- Business rules go in src/services/. HTTP routes and MCP tools must use the same service functions.
- SQL queries belong exclusively in src/data/.
- Authorization rules live in the services, not only in the routes: `bookingService` refuses non-students, `labService` takes the signed-in user as `{ caller }` and refuses anyone but an admin. Route guards (`requireAuth`, `requireAdmin`) stay in front as an early 401/403.
- Only `public/css` and `public/js` are served as static files. A new HTML page needs its own route in `src/routes/pageRoutes.js` behind the right guard; never serve the whole `public/` folder (REVIEW.md, R12).
- JSON bodies are parsed per router, after the session check (`src/routes/jsonBody.js`), so a request without a session gets 401 before its body is read. A new protected router does `router.use(requireAuth)` first, then `router.use(jsonBody)`.
- Limits use `src/services/rateLimiter.js` (in memory, per process): 10 failed sign-ins per email per 15 minutes, 10 suggestions per user per minute. A refusal is a `TooManyAttemptsError`, answered as 429 with Retry-After.
- Every response carries the security headers set in `src/app.js` (CSP with no inline code, so pages load scripts and styles from files only). Paths under /api/ answer errors as JSON, pages as a one-sentence HTML page.
- Regression tests for review findings are named after the finding (R2, R12, ...) in `test/reviewFindings.test.js`; a fix is committed as test(Rn) first, then fix(Rn).
- Use environment variables for configuration and never commit secrets.
- Use clear, descriptive names for files, functions, variables, and database tables.

## Layers
<!-- Fill in the file or folder for each layer. -->
Requests arrive two ways and both end in the same place:

- HTTP route handler → service → data access → database
- MCP tool → **the same service** → data access → database

A route handler reads the request and turns a result into a status code. A service holds the
rules and knows nothing about HTTP or about MCP. Only the data layer writes SQL. An MCP tool
that talks to the database directly is a second, unguarded way into your data: never add one.

## The model feature
<!-- Provider, env var, and the call site. -->
- The provider is named in exactly one file:
- The key comes from an environment variable and is never committed or logged.
- Every call has a timeout and a deterministic fallback, so the app still works when the provider is down or rate-limited.
- The model's output is re-checked against real data before anything is saved or shown.
- Tests never call the provider: they pass in a fake client.

## The MCP server
<!-- Where it lives and how it authenticates. -->
- Lives in `mcp-server/`, grew out of Exercise 1.
- Every tool calls a service function; none touches the data layer or the database directly.
- It carries a user, and enforces exactly the same authorization rules as the HTTP API.
- Adding a tool means adding a row to the table in `SPEC.md` too.

## Tests and coverage
- Every acceptance criterion in `SPEC.md` has an id like `AC-3`, and a test whose title contains that id.
- The coverage gate runs in CI: 100% of the service layer, 80% overall.
- A test is evidence. Changing a test so the code passes destroys the evidence.

## Always ask before
- deleting files or folders
- editing a migration that has already run
- installing or removing dependencies
- pushing, tagging or changing CI
- anything that touches secrets or `.env`
- changing an authentication or authorization rule
- adding, renaming or removing an MCP tool
- changing a coverage threshold
- sending user data to a third-party model

## Never
- commit secrets, passwords, API keys or an OAuth client secret
- weaken or delete a test to make it pass
- lower a coverage threshold or switch off a CI job to make the build green
- add an MCP tool that reaches past the service layer
- log a prompt that contains somebody's personal data
