# Readiness report: Lab booking

## 1. Live URL and how to verify it
https://webdev-121326030.onrender.com

- `https://webdev-121326030.onrender.com/health` answers `{"status":"ok","db":"ok"}`: the app is up and Neon answers.
- `/` redirects to `/labs`, which sends a visitor to `/login`. Sign in with Google, or as the demo student `student@example.com` (password on request; test data only), and book an upcoming session on `/labs`; it appears under My bookings, Upcoming.
- The admin `admin@example.com` manages sessions at `/admin` and cannot book.

How I checked: Three requests to `/health` from the codespace: 200 each, in 0.08–0.09 s, the service awake. `/` gives 302 to `/labs`; `/login` gives 200 with the title "Sign in - Lab booking"; `node checks/ex4.mjs` passes every live check.

## 2. Environment variables

| Name | What it is for | Where the value comes from | Secret |
|---|---|---|---|
| `DATABASE_URL` | the PostgreSQL connection string; the only variable the app refuses to start without | Neon dashboard, Connect (the pooled connection string, `sslmode=require`); local: docker-compose.yml | yes |
| `PUBLIC_BASE_URL` | the address users open; the Google redirect URI is built from it | the Render URL, no trailing slash | no |
| `GOOGLE_CLIENT_ID` | identifies the app to Google sign-in | Google Cloud console, Credentials | no (it appears in every sign-in URL) |
| `GOOGLE_CLIENT_SECRET` | proves to Google that the code exchange comes from this server | Google Cloud console, Credentials | yes |
| `GEMINI_API_KEY` | the model feature; without it the keyword fallback answers | aistudio.google.com | yes |
| `MODEL_NAME` | which Gemini model; default `gemini-3.5-flash-lite` | chosen by me | no |
| `SEED_STUDENT_PASSWORD`, `SEED_ADMIN_PASSWORD` | passwords the seed gives the two demo accounts | chosen by me; typed into Render and .env | yes |
| `SEED_ON_START` | `true` for one deploy: the app loads the demo data itself (Neon cannot be reached from the codespace) | set once in Render, then removed | no |
| `PORT` | the port the app listens on | set by Render (10000), read by `src/server.js`; 3000 locally | no |
| `NODE_ENV` | production mode; makes the session cookie Secure | set by the Dockerfile | no |
| `MCP_TOKEN` | the session token the local MCP server acts as | `npm run mcp:token`; only in my local .env, not on Render | yes |
| `TEST_DATABASE_URL` | the database the tests use; never the production one | optional; default the local Docker database | no |

There is no `SESSION_SECRET`: sessions are random 32-byte tokens stored as SHA-256 hashes, so nothing is signed.

## 3. What happens when things fail

| What fails | What the user sees | What the app does |
|---|---|---|
| The database is down | `/login` still loads; signing in shows "Something went wrong." (HTTP 500, see gap 4) | `/health` answers 503 `{"status":"error","db":"down"}`; migrations retry after 1, 2, 5, 10, then every 30 s and log one line each; the app does not crash |
| A user sends broken JSON | a 400 and one sentence: `{"error":"Invalid request body."}` | the parser's SyntaxError goes to the log as one line; no stack trace in the response |
| A user sends a valid body without signing in | 401 `{"error":"Please sign in."}` | nothing is read or saved |
| A body over 10 KB | 413 `{"error":"The request body is too large."}` | |
| An unknown page or API path | a one-line page with a link to the lab list; `{"error":"Not found."}` for the API | |
| Gemini is down, slow (10 s), rate-limited, or answers nonsense | suggestions from the keyword matcher, with a line saying the assistant did not answer | the reason (with Google's own error text) goes to the log, never the student's words |
| A redeploy | a session created before a redeploy is still there | the data lives in Neon, not in the container, which is replaced on every deploy |
| A bad deploy | Render can roll back to an earlier deploy; with Health Check Path set to `/health` it keeps the previous version until the new one answers |

How I checked: Database down: ran the image with `-e DATABASE_URL=postgresql://user:wrong@localhost:5432/none`; `/health` gave `HTTP/1.1 503` and `{"status":"error","db":"down"}`, `/login` gave 200, a sign-in gave 500 "Something went wrong." in 0.02 s, and the log showed "migrations failed (attempt 1: ECONNREFUSED …), retrying in 1 s". Garbage on the live site (2026-12-02): broken JSON to `POST /api/bookings` gave `HTTP/2 400 {"error":"Invalid request body."}`; `{}` without a session gave `HTTP/2 401 {"error":"Please sign in."}`. Gemini: a real 503 from Google on 2026-12-01 fell back to the keyword matcher; so did the 404 when the 2.5 models were closed to new keys.

## 4. Four states of one screen
Screen: My bookings (`/bookings`), rendered in the browser from one request (`GET /api/bookings`).

- Loading: three grey placeholder cards the size of a booking card, animated, with "Loading…" above them, until the data arrives; buttons say "Cancelling…" while their request runs (docs/image-2.png).
![alt text](image.png)
- Content: two tabs, Upcoming (soonest first, Cancel on active ones) and Previous (Finished or Cancelled), each with its count; after a cancel, a green message names the session (docs/image-6.png).
- Empty: "You have no bookings yet." with a link to book, both tabs at (0) (docs/image-3.png); an empty Previous tab says a booking moves there once its session has ended.
- Error: "Could not load … Reload the page to try again." and the placeholders disappear; with the network off the page also says "Could not reach the server. Check your connection and try again." (seen on /labs, docs/image-4.png).

## 5. Request waterfall
Screen: Available laboratories (`/labs`).
![alt text](image-1.png)
8 requests, 572ms

What to look for, from the code: `labs.html`, then `styles.css`, `ui.js` and `labs.js` in parallel; then `/api/auth/me` (the role decides whether Book buttons and suggestions appear); only after that `/api/labs` and `/api/bookings`, in parallel with each other. So two API requests wait for a third: the waterfall has three steps.

## 6. Security basics checked

**Secrets.** Searched every commit on every ref with `git log -p --all` and the exercise's sharp pattern, and for the shapes of Google keys (`AIza…`), Google client secrets (`GOCSPX-…`), Gemini keys and Neon passwords (`npg_…`). Found:
- My real Neon connection string, password included, in `.env.example`, commit `464b14e` (2026-12-02), pushed to this public repository. I rotated the Neon password the same day, put the new string into Render, and replaced the line with the local placeholder. The old password in the history no longer works.
- The old demo password `Student123…` in `.env.example` history; it is not used on Neon.
- A revoked MCP session token in Copilot's local checkpoint refs only (`refs/agents/…`), never on GitHub.
- No Google client secret, Gemini key or Google API key anywhere.

**HTTPS.** `http://webdev-121326030.onrender.com/login` answers 301 to the `https://` address; Render provides the certificate. There is no `Strict-Transport-Security` header (gap 6).

**Every write endpoint, two separate checks.**

| Endpoint | Refuses a caller who is not signed in | Refuses a signed-in caller who may not do it |
|---|---|---|
| `POST /api/bookings` | `router.use(requireAuth)`, src/routes/bookingRoutes.js:15 → 401 | `createBooking`, src/services/bookingService.js:31: only students book → 403 |
| `DELETE /api/bookings/:id` | bookingRoutes.js:15 → 401 | `cancelBooking`, bookingService.js:68: only the booking's owner → 403 |
| `POST /api/labs`, `PUT /api/labs/:id`, `DELETE /api/labs/:id` | `router.use(requireAuth)`, src/routes/labRoutes.js:12 → 401 | `requireAdmin`, src/middleware/requireAuth.js:57 → 403 |
| `POST /api/recommendations` | src/routes/recommendationRoutes.js:13 → 401 | changes no data; any signed-in user |
| `POST /api/auth/logout` | not needed: without a session it does nothing | ends only the caller's own session |

How I checked: As the demo student: create, edit and delete a lab each gave 403 "Only administrators can manage lab sessions."; `/admin` gave 302 to `/labs`. As the admin: booking gave 403 "Only students can book lab sessions."; cancelling the student's active booking gave 403 "You can only cancel your own bookings." and the booking was still active afterwards. After signing out, the old cookie gave 401. Each of these is also an automated test (AC-26, AC-35, AC-38), and removing the owner check, the admin guard or the students-only rule fails them.
The second account here is the admin, a different user from the student who made the booking; the student-against-student case is the same owner check (`cancelBooking`, bookingService.js:68) and is an automated test (AC-26).

**The session cookie** `sid`: `HttpOnly` (page scripts cannot read it, so an injected script cannot steal it), `Secure` (sent over HTTPS only), `SameSite=Lax` (not sent with forms or background requests from other sites, which stops cross-site request forgery), `Max-Age` 7 days, renewed on use, never past 30 days. The server stores only the token's SHA-256 hash. How I checked: The live sign-in's `Set-Cookie` lists Max-Age, Path, Expires, HttpOnly, Secure, SameSite; a wrong password got 401 and no cookie.

## 7. Known gaps, ranked by risk
<!-- Ranked by: what would hurt most if a hundred students used the app tomorrow. -->

1. **Only my own Google account can sign in with Google.** The OAuth client is in Testing mode, where Google lets only listed test users through; a hundred new students would see "Access blocked".
   Next step: publish the OAuth consent screen in the Google Cloud console, or add the students as test users.
   How I checked: Verified in Google Cloud
   ![alt text](image-2.png)
2. **Sign-in has no rate limit.** `POST /api/auth/login` accepts wrong passwords as fast as they arrive, so a password can be guessed.
   Next step: refuse an address and account for 15 minutes after 10 failures, with a test.
   How I checked: 20 wrong passwords for the demo student in 8.0 s: all 401, none refused.
3. **No secret scanning before a push.** A real database password reached a public commit and stayed there until a manual search found it.
   Next step: a secret-scanning step (for example gitleaks) in CI, and `git diff --staged` read for values, not only file names, before every commit.
   How I checked: The history search in section 6.
4. **A database outage shows "Something went wrong." (500) instead of "try again in a moment" (503).** `/health` reports it correctly, but a refused connection is not translated into the app's busy error. The health log line also loses the reason (it prints an empty message for this kind of error).
   Next step: treat connection errors like timeouts (503 with Retry-After), and log the inner errors as the migration log already does.
   How I checked: Sign-in against a container with a wrong `DATABASE_URL`: 500 `{"error":"Something went wrong."}`; the log said `health: database did not answer ()`.
5. **No limit on the model endpoint.** One signed-in user can call `/api/recommendations` in a loop and use up the free Gemini quota for everyone; the fallback keeps working, so it costs quality, not availability.
   Next step: a per-user limit, for example 10 suggestions a minute.
   How I checked: Rread `src/routes/recommendationRoutes.js`: no limit.
6. **Missing security headers.** No `Strict-Transport-Security` and no `Content-Security-Policy`; `X-Powered-By: Express` names the framework.
   Next step: `app.disable('x-powered-by')` and the two headers.
   How I checked: `curl -I` on the live `/login`.
7. **Cold starts.** Render's free service sleeps after about 15 minutes and Neon scales to zero, so the first visitor after a pause waits.
   Next step: accept it on the free plan, or pay for an always-on instance.
   How I checked: The first-request time after 15+ minutes idle:
   ![alt text](image-3.png)
8. **Deleting a session is permanent.** An admin's delete removes the session and its students' bookings; the confirmation says how many, but nobody is told and there is no undo.
   Next step: cancel instead of delete when a session has bookings.
   How I checked: The AC-13 test: the bookings are gone with the session.
9. **No email-and-password registration.** Accounts come from Google sign-in (AC-2); building password registration needs email verification first, or it allows account pre-hijacking.

## 8. Model feature
- **What leaves the app:** the sentence the student typed (3 to 300 characters) and the list of sessions they could book: id, name, date, weekday, time slot, free places. No name, email, user id or booking. The prompt marks the student's text as data, not instructions. Only the failure reason is logged, never the text.
- **What one call costs:** measured on 2026-12-02 with `gemini-3.5-flash-lite`, five sessions in the list: 380 input tokens and 84 output tokens (464 in all, from Google's own `usageMetadata`), answered in 0.5 s. At the standard paid price on Google's Gemini API pricing page on 2026-12-03 ($0.30 per million input tokens, $2.50 per million output tokens) that is 380 × $0.30/1M + 84 × $2.50/1M ≈ $0.0003 per suggestion, about 3,000 suggestions per dollar. On the free tier the app uses, it costs nothing, within the free rate limits.
- **When the provider is down:** the app answers anyway, from the keyword matcher, and says so under the suggestions ("The AI assistant did not answer, so these are simple keyword matches."). Without a key it says the assistant is not set up. The model call gives up after 10 seconds.
- **What it cannot do:** book. Every suggested id is checked against the real bookable sessions; invented ones are dropped. The student books with the normal Book button.

How I checked: The failure on the live site: "The AI assistant did not answer, so these are simple keyword matches." with keyword reasons ("Matches: computer."), and the lab list still working (docs/image-16.png); the labelled AI answer for comparison in docs/image-17.png.

## 9. MCP
- **Tools:** `list_available_labs`, `get_lab_details`, `check_lab_availability`, `get_student_bookings`, `create_lab_booking`, `cancel_lab_booking` (plus `find_lecture` from Exercise 1). Each calls the same service function as the website, so every rule, lock and message is the same.
- **Who may call them:** whoever holds a session token in `MCP_TOKEN`, made with `npm run mcp:token`. The token is checked on every call exactly like the browser's cookie. It grants what that user may do on the website and nothing more: a student books and cancels their own bookings, an admin is refused when booking; without a valid token every tool is refused. It expires like any session (7 days unused, 30 at most).
- **Not deployed, on purpose.** It is a stdio server that an AI client (VS Code Copilot, Claude Code) starts on the same machine; it has no network port. Deploying it would mean an HTTP transport with its own authentication, a second public door to the data, for a feature only I use.

How I checked: Tests drive the real server process over stdin/stdout; without a token every project tool answers "Not signed in"; an admin's token is refused for `create_lab_booking`.