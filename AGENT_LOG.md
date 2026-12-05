# Agent log

One entry per agent session, newest at the bottom. Be honest: what went wrong is the useful part.

<!-- Copy this block for each session:

## YYYY-MM-DD · <short title>
- Goal:
- Delegated:
- Checkpoints:
- Went wrong:
- Changed by hand:

-->

## 2026-11-19 · Build Slice 1
- Goal: Sign-in, show labs list, sign out
- Delegated: plan, project setup, sign-in, list screen
- Checkpoints: read the plan, implemented database setup, implemented users login and seeding, implemented lists and sign out
- Went wrong: nothing
- Changed by hand: nothing

## 2026-11-30 · Slice 2 plan: book a lab session
- Goal: students book and cancel lab sessions (AC-18 to AC-27); the capacity, duplicate and three-upcoming-bookings rules live in the service layer
- Delegated: the plan, migration, service, endpoints, authorization, UI and first drafts of the tests
- Autonomy: the agent works alone within one step of the plan, then stops; I run the tests, read the diff and make the commit. Everything on the "Always ask before" list in AGENTS.md stops it with a permission prompt (rules in .claude/settings.json), which I answer once, never "always".
- Checkpoints: plan review before any code; the rule test shown failing before the service exists; npm test green before each commit; the migration applied to an empty database; a permission prompt for every always-ask action
- Went wrong: step 2's transaction helper released row locks on errors, but a failed ROLLBACK put a broken connection back in the pool, and a stuck lock could block bookings forever. Fixed: the broken connection is destroyed, lock_timeout 5 s and statement_timeout 10 s apply, proven by test/transaction.test.js.
- Changed by hand: set the database session time zone to Europe/Sofia in src/data/db.js ("started" was judged in UTC, two hours late); added Computer Lab D and E to the seed data.
- Changed evidence: step 3 changed the AC-15 test in test/labs.test.js, which expected every seeded session to show its full capacity; since bookings exist it expects capacity minus active bookings. Listed so nobody mistakes it for a test bent to pass.
- Changed in review: added AC-28 (no cancelling once the session has started) after step 4; AC-8 named in the two concurrency tests; step 5 kept the page logic in public/js/ui.js so Node tests can check it without a browser dependency.

Plan
1. Migration `src/data/migrations/004_bookings.sql`: bookings (user, lab session, status active/cancelled, created_at, cancelled_at), a partial unique index so a student holds at most one active booking per session.
2. Service `bookingService.createBooking(userId, labSessionId)` with its rule tests written first: one transaction that locks the lab session row, then refuses with NotFound, SessionStarted, AlreadyBooked, TooManyUpcoming or SessionFull. SQL in `src/data/bookingData.js`. Concurrency test: parallel bookings never exceed capacity (AC-24).
3. Endpoints `POST /api/bookings` (201, 400, 401, 404, 409) and `GET /api/bookings` (200, 401) with API tests; the route only maps errors to status codes. Available places become capacity minus active bookings.
4. Authorization: `DELETE /api/bookings/:id` (204, 401, 403, 404, 409). 401 before the service runs, 403 raised by `cancelBooking` (NotOwner). API tests for both.
5. UI: Book button on /labs, a My Bookings page with Cancel, each with loading, empty and error states.

## 2026-12-02 · Slice 3: model suggestions and the MCP server
- Goal: "Suggest a session" with Gemini behind a timeout and a fallback (AC-29 to AC-32); the project's MCP server with six tools that call the services as the MCP_TOKEN user (AC-33, AC-34)
- Delegated: design, service, provider client, route, UI, MCP tools, token command, tests, SPEC.md updates
- Autonomy: one prompt for both parts; package.json and mcp-server/ edits went through permission prompts
- Checkpoints: tests use a fake model client and a fake fetch, never the network; MCP tools tested in-process and through the real server process; removing the token check fails both AC-34 tests; Exercise 1 MCP check still 12/12
- Went wrong: the MCP config from the template started the server without .env, so it had no DATABASE_URL, and its empty MCP_TOKEN would have hidden the one in .env; both configs now load .env. `npm test` reads .env, so a test that assumed the default model saw MODEL_NAME from .env; tests now name their model.
- Went wrong while testing by hand:
  - Gemini answered 404: new API keys can no longer use the 2.5 models. The default became gemini-3.5-flash-lite, and the client now logs Google's own error text, which names the problem.
  - The fix seemed not to apply: `.vscode/settings.json` (`python.terminal.useEnvFile`) had copied the old .env into the terminal, and Node's --env-file never overrides a variable that is already set. A new terminal fixed it.
  - Copilot said "not signed in": its MCP server processes had started before MCP_TOKEN was saved in .env, and they read .env once. Restarting the server in VS Code fixed it.
- Changed by hand: capped the suggestion textarea's height (`min-height: 100px; max-height: 300px`) in public/labs.html, so it cannot grow without limit; put `$MCP_TOKEN` back into .gemini/settings.json in place of the pasted token.

## 2026-12-02 · Slice 4: administrators manage lab sessions, and CI with PostgreSQL
- Goal: AC-11 to AC-13 (admin create, edit, delete) with AC-35 to AC-37 for the refusals; then a CI run that is green on GitHub, which until now had no database
- Delegated: authorization middleware, service rules, routes, /admin page, admin seed account, tests, the CI service container, SPEC.md, AGENTS.md
- Autonomy: one prompt; the authorization change in src/middleware/requireAuth.js, the package of CI changes and .github/ went through permission prompts; I had asked for both in the prompt
- Checkpoints: removing `requireAdmin` from one route fails the 403 test; removing the capacity rule fails its 409 test; CI rehearsed locally on a brand-new empty database with no .env (test, coverage, MCP and spec jobs all pass); `node checks/ex3.mjs` 18/18
- Decisions: hard delete (the bookings go with the session, and the admin is warned how many); capacity may not drop below active bookings, checked under the same row lock bookings take; a new session may not be dated before today; DELETE answers 200 with what was removed instead of 204
- Went wrong: an administrator could book lab sessions and had a "My bookings" page, because the booking service checked only that the account existed, not its role, and neither the spec nor the plan said who may book. Caught in review: booking is a student's job. Fixed with AC-38: `createBooking` refuses any non-student with 403 (StudentsOnlyError), which covers the website, the API and the MCP tools at once (removing that one line fails all three AC-38 tests); the admin sees the lab list without Book buttons or suggestions, has no My bookings link, and /bookings redirects them to /labs.
- Changed by hand: nothing

## 2026-12-02 · Exercise 4, step 1: start-up check, /health, errors
- Goal: the app refuses to start without its required variables, answers /health, and never shows a stack trace for an unknown path or a bad body
- Delegated: src/config.js, /health (route, service, data), the 404 handler, 413 and other refused bodies, the `/` redirect, tests
- Checkpoints: ran the exercise's commands myself: `DATABASE_URL= npm start` stops with `missing DATABASE_URL: see .env.example`; /health 200; an unknown page and API path 404 with one line; broken JSON 400 with one sentence and the SyntaxError in the server log
- Decisions: only DATABASE_URL is required. The exercise's SESSION_SECRET does not exist here: sessions are random tokens stored as hashes, nothing is signed. /health runs before the session code, so it needs no sign-in
- Went wrong: the self-check requests `/`, which had no route (404); now it redirects to /labs. A body over 10 KB was a 500; now 413
- Changed by hand: cleaned up .env.example (removed the committed seed password); created the Google OAuth client

## 2026-12-02 · Exercise 4, step 2: Dockerfile
- Goal: an image that builds and runs the app the same way locally and on Render
- Delegated: Dockerfile, .dockerignore, shutdown on SIGTERM in src/server.js
- Checkpoints: built the image; listed /app inside it (no .env, .git, tests or MCP server; runs as user `node`); bcrypt works on Alpine; ran the container and got /health 200 from it; a sign-in through the container sets a cookie with HttpOnly, Secure and SameSite; `docker stop` takes 134 ms
- Decisions: node:22-alpine, one stage (bcrypt ships a musl binary, nothing to compile); `npm ci --omit=dev`; CMD runs `node src/server.js` directly rather than `npm start`, so the app itself receives SIGTERM
- Went wrong: (1) as PID 1 in a container, Node ignores SIGTERM unless it handles it, so every deploy would have waited out the platform's timeout and killed requests; the server now closes and exits. (2) The codespace could not reach Docker Hub (timeouts, Google reachable); the same node:22-alpine came from Google's mirror, mirror.gcr.io, for the local build only; the Dockerfile still names node:22-alpine. (3) `--env-file .env` with `localhost` in DATABASE_URL cannot work inside a container; with Neon in .env it will.
- Changed by hand:

## 2026-12-02 · Exercise 4: Neon and Render (database, migrations on start, first deploy)
- Goal: the database on Neon (Frankfurt) and the app on Render (Docker, Frankfurt, free) at a public https address; the app creates its tables in Neon by itself, and the demo data is loaded without reaching Neon from the codespace
- Delegated: migrations on start with retries, readiness in /health, SEED_ON_START, an explicit Sofia clock in SQL, the test database guard
- Checkpoints: rehearsed the first Render deploy locally on a brand-new empty database (4 migrations applied, demo data seeded, /health 200, both demo accounts sign in with the passwords from .env, a restart changes nothing); ran the image against the real Neon string: /health 503 and a log line naming every address tried; the Sofia clock test fails when one query goes back to LOCALTIMESTAMP
- Decisions: migrations run after the server starts listening and retry with a growing wait, so /health can answer 503 meanwhile; each migration takes a transaction-level advisory lock (works through Neon's pooler; two containers overlap during a deploy). Seeding stays opt-in and refuses to run without both passwords, so no random password lands in Render's log
- Went wrong: (1) once .env held the Neon string, `npm test` would have run the tests against the production database: they create and delete users and bookings. It failed only because Neon is unreachable here. The tests now always use TEST_DATABASE_URL or the local database and refuse a neon.tech address. (2) The codespace cannot reach Neon at all (5432 times out over IPv4, IPv6 unreachable), so the exercise's "npm start against Neon, see the record in the console" has to happen on Render. (3) The pool set Europe/Sofia with a start-up option, which Neon's pooled connections are not certain to pass through; "now in Sofia" is now spelled out in SQL (src/data/clock.js). (4) A connection timeout logged an empty message (AggregateError); it now lists the inner errors.
- Changed evidence: the time zone test used to check the connection's TimeZone setting, which no longer exists; it now checks that "started" is judged in Sofia time with the connection set to UTC, Los Angeles and Sofia.
- Render: service webdev-121326030, live at https://webdev-121326030.onrender.com (Docker, Frankfurt, free). First deploy of commit 464b14e on 2026-12-02 succeeded in 1 min 18 s. Its log shows the app listening on port 10000 (the PORT Render sets, so reading PORT mattered), the four migrations applied in Neon, "migrations up to date", "demo data seeded", then "Your service is live". Neon's console shows the compute active and the tables present. Signed in on the live site as admin@example.com.
- Checked from the codespace against the live URL: /health 200 {"status":"ok","db":"ok"} in 0.18 s, / redirects to /labs, /login 200 with the title "Sign in - Lab booking", /api/labs 401 without a session, an unknown page 404; `node checks/ex4.mjs` passes every deployment check (15/19: the four left are READINESS.md, the docs/UI.md ticks and screenshots, and "no .env is committed", which fails only because the check looks for a .env file on disk; it is git-ignored and has never been committed)
- Still to do on Render: remove SEED_ON_START, set Health Check Path to /health, set Auto-Deploy to "After CI Checks Pass" and prove it with one failing test
- The pg driver prints an SSL warning at start-up because the Neon string says sslmode=require; harmless (it already verifies the certificate), and sslmode=verify-full in Render's DATABASE_URL silences it
- False claims about the deployment: (1) the agent said `docker run --env-file .env` would reach the local database; false, `localhost` inside a container is the container itself. (2) Its first default Gemini model, gemini-2.5-flash-lite, answered 404: Google no longer gives the 2.5 models to new keys. (3) Before the deploy it suggested Neon's pooled connection might reject the time zone start-up option; never confirmed either way, because the code stopped depending on it before the deploy
- Changed by hand: created the Neon project (Frankfurt) and put its string and both seed passwords in .env; created the Render service and typed every real value into its Environment

## 2026-12-02 · Exercise 4, step 4: sign in with Google
- Goal: "Sign in with Google" that works on the live URL, with state and PKCE, and the account-linking rule from SPEC.md (AC-39 to AC-41)
- Delegated: migration 005 (password optional, google_sub), the Google client, the routes, loginWithGoogle in the auth service, the login page button and messages, tests
- Autonomy: the auth service, the migration and package-level changes went through permission prompts
- Checkpoints: the real client and routes run in the tests with only Google's token endpoint faked; removing the state check fails the AC-40 test, removing the verified-email rule fails the AC-41 test; coverage gate 100% on services
- Decisions: no OAuth library; the state and the PKCE verifier live in a ten-minute HttpOnly, SameSite=Lax cookie scoped to /api/auth/google and are used once; the ID token comes straight from Google's token endpoint over HTTPS, so its claims (issuer, audience, expiry) are checked and its signature is not; a Google account is recognised by its permanent id, not its email; an unverified email never links or creates an account; new Google users are students
- Went wrong: the first test run passed but the service gate failed at 97.8% branches: the "another sign-in created the account a moment ago" path only ran when two parallel requests happened to collide; a deterministic test now covers it
- Live check: Signed in with Google on https://webdev-121326030.onrender.com in a private window, with the client id, secret and PUBLIC_BASE_URL set in Render
- Changed by hand: created the OAuth client and added the Render callback as an authorized redirect URI; typed the client id and secret into Render

## 2026-12-02 · Previous bookings (AC-42)
- Goal: bookings whose session is over leave the main list: My bookings gets an Upcoming and a Previous tab
- Delegated: has_ended in the booking list query, the tab split and labels in public/js/ui.js, the tabs on /bookings, tests, SPEC.md
- Decisions: "ended" is the session's end time in Sofia time (src/data/clock.js), so a booking moves at the moment the lab finishes. A booking in progress stays under Upcoming, marked "In progress, can no longer be cancelled", rather than being hidden: less code, and it does not vanish while the student is in the lab. Previous shows the most recent first; cancelled bookings go to the tab their session's time belongs to. The tabs are drawn from one request; #previous in the address opens the second tab
- Checkpoints: making "ended" use the start time fails two tests; coverage gate 100% on services
- Went wrong: (1) my first rewrite of the old AC-28 page test cut it at the `});` of an inner call and left five lines behind, which broke the file's syntax; fixed by hand. (2) The new "just ended" test sessions started 120 minutes back, which would break the end-after-start rule when the suite runs between midnight and 02:00; now 3 minutes
- Changed evidence: the AC-28 page test expected "Started, can no longer be cancelled" for a session that ended yesterday; it now checks a session in progress ("In progress, can no longer be cancelled"), and the finished case is covered by the AC-42 tests
- Changed by hand:

## 2026-12-02 · Ended sessions leave the lab list (AC-43)
- Goal: what the live site showed at 20:30 Sofia time: Chemistry Lab A (1 December) said "Started" and Physics Lab B (13:00 to 15:00 that day, booked) said "Booked", although both were over
- Diagnosis: the time logic was right; two things were missing. /labs listed every session, ended ones included, and the button checked "booked" before "started". The proposal was a check on page load that moves past bookings to the Previous tab of whoever booked them; that is already what happens, without moving anything: Previous is computed per student from the clock each time My bookings loads (AC-42), so every booker sees it, and one user's page load could not update anyone else's view anyway
- Delegated: has_ended on the lab list, the /labs filter, the label order, the admin status line, tests, SPEC.md
- Decisions: the API still returns ended sessions (marked hasEnded) because the admin page needs them; /labs filters them in public/js/ui.js (availableLabs). A session in progress stays on /labs, unbookable: "Booked, in progress" for a student with a place, "Started" for others
- Checkpoints: two students who booked a session that ended both find it under their own Previous and a third finds it nowhere; letting /labs keep ended sessions fails a test, and so does putting "Booked" back before "Started"
- Went wrong: the AC-42 change fixed My bookings but not the lab list; only looking at the live site showed it
- Changed by hand:

## 2026-12-02 · Exercise 4: UI checklist fixes (code only; the ticks in docs/UI.md are mine)
- Goal: make the docs/UI.md items that failed in the code demonstrable: one spacing and type scale, a visible focus ring, 44 px touch targets, 4.5:1 text contrast, no jumping while lists load
- Delegated: rewrite of public/css/styles.css around design tokens (same selectors, no markup changes), loading placeholders in the three lists, a color-scheme meta tag, test/uiChecklist.test.js
- Checkpoints: the test computes the WCAG contrast of every text/background pair from the tokens (grey labels 7.5:1 on white, 6.6:1 on an ended card; focus ring 5.0:1 on white, 4.6:1 on the page) and fails on any rem typed outside the tokens, any `outline: none`, any opacity-faded text or any inline style; 176 tests pass; I still have to look at every page myself at 380, 768 and 1280 px and with the keyboard before ticking anything
- Went wrong: (1) ended-session cards were faded with opacity 0.7, which put grey text at about 3.5:1, below the 4.5:1 minimum; now a tinted background. (2) My first focus-ring test demanded contrast against the blue buttons and failed (about 1.2:1); the ring is drawn 2 px outside the element, on the card or page behind it, so it is now measured against those
- Decisions: dark mode left out for now (to be written in docs/UI.md by me); the pages declare `color-scheme: light` so browsers do not darken form controls on their own. Skeleton animation stops under prefers-reduced-motion
- Changed by hand: my textarea height fix (min-height 100px, max-height 300px) moved from an inline style into the stylesheet, same values

## 2026-12-02 · AC-2 rewritten: accounts come from Google sign-in
- Goal: decide AC-2 (email-and-password registration), the last criterion with no feature behind it
- Decision (mine, on the agent's recommendation): no password registration. A student gets an account by signing in with Google, which already works (AC-39). Password registration without email verification would allow account pre-hijacking: someone registers another person's address with their own password, and the verified-email linking rule later attaches the real owner's Google sign-in to that account
- What changed: AC-2's text in SPEC.md; Auth lists registration under "Not built, on purpose" with the reason; the Registration screen is gone from the planned screens; the AC-39 test that already proves it is now titled "AC-2 AC-39"; Spec vs result explains the change
- Went wrong: the self-check had reported AC-2 as tested all along, because it looks for the text "AC-2" and every title from AC-20 to AC-29 contains it. No test was about registration until this change. Found while checking the traceability, not by the check
- Changed by hand: nothing

## 2026-12-03 · Dark mode, and a review of docs/UI.md
- Goal: dark mode (the earlier decision was "no dark mode for now"); then a review of my ticked docs/UI.md
- Delegated: the dark colour set, the tests for both themes, the docs/UI.md decision text, the review
- Decisions: dark mode follows the system setting (`prefers-color-scheme`), no toggle and no script, so it cannot flash the wrong theme or get stuck; only the colour tokens get a second value; the pages declare `color-scheme: light dark`
- Checkpoints: the test reads the light and the dark tokens separately and checks every text pair at 4.5:1 and field outlines and the focus ring at 3:1 in both (lowest text pair: light 5.8:1, dark 6.0:1); a bad grey in the dark set fails it ("dark: --ink-muted on --surface: 2.20:1"); a test fails if a colour is typed into a rule instead of a token
- Went wrong: (1) the light theme's field borders measured 1.97:1, below the 3:1 a control's outline needs; the first contrast test only checked text, so it never saw it; darkened to 3.4:1. (2) The old test read all tokens in one pass, so the dark values would have overwritten the light ones and the light theme would no longer have been checked. (3) I ticked docs/UI.md with "✔": the self-check only counts [x], so it found no checklist at all; converted to [x]
- Changed evidence: the page test now expects `color-scheme: light dark` instead of `light`, because the decision changed
- Changed by hand: ticked all docs/UI.md items after checking them, with screenshots; deleted SEED_ON_START in Render

## 2026-12-04 · Exercise 5, Part A: self-review with agents (reviewer session)
- Goal: an adversarial review of my own project at commit 50c62ae (agreed with the lecturer: no peer was assigned), on a local copy built from that commit with a throwaway database and throwaway accounts
- Delegated: two independent read-only passes, each a fresh Claude Code sub-agent (Claude Opus 5.5): pass A with the course's skeptical-reviewer prompt, pass B with its attacker prompt; then triage of every finding on the copy, the manual pass (MCP, authorization, model feature, docs/UI.md, history, npm audit, CSRF, errors, headers) and REVIEW.md
- Autonomy: the reviewer could create only REVIEW.md, never read .env, and sent only single read-only requests to the live site; I approved commands one by one and answered no to file changes
- Checkpoints: every cited line opened by the reviewer itself; every finding proved by a request on the copy, a script or the code; 26 findings: pass A precision 0.78 (7 confirmed, 2 false positive, 1 unsure), pass B 1.00 (8 confirmed, 0 false positive, 1 unsure); 11 found only by the manual pass
- Went wrong: pass B cited many line numbers that do not exist (googleAuthRoutes.js:128 in an 86-line file, sessionData.js:142 in a 41-line file), although the code it quoted was real; both passes used the same model and shared blind spots (neither looked at the git history, the UI or the environment files)
- Changed by hand: nothing in the code; I read REVIEW.md and confirmed which findings to fix and which to dispute

## 2026-12-04 · Exercise 5, Part B: fixes, test first
- Goal: fix the confirmed findings with a failing test first, and answer the rest with evidence
- Delegated: each regression test, each fix, the Replies section of REVIEW.md; for this exercise only I allowed the agent to commit and push the test(Rn) and fix(Rn) pairs, with plain commit messages
- Checkpoints: before every test(Rn) commit the new test was run and seen failing for the reason in the finding; before every fix(Rn) commit the whole suite passed and `git diff --stat` showed no test file; CI went red on all 12 test(Rn) commits and green on all 12 fix(Rn) commits; after Render deployed 0fe72f8, single requests to the live site showed the fixes: the security headers present and X-Powered-By gone (R5), //admin.html, /%61dmin.html and /admin%2Ehtml answering 404 (R12), `sid=j:{...}` answering 401 (R13), a broken body without a session answering 401 (R24); coverage stayed at 100% on the services; `node checks/ex5.mjs` 16/16
- Fixed: R12 (static folder let //admin.html past the guard), R13 (sid=j:{...} gave 500), R2 (sign-in lockout), R4 (suggestion limit), R20 (admin rule inside labService), R5 (security headers), R17 (HTML error page for page requests), R24 (401 before the body is parsed), R23 (NODE_ENV out of .env.example), R18 (sign-in loading state), R19 (tab keys), R8 (expired sessions removed)
- Disputed or not changed, with evidence in REVIEW.md: R3, R7, R9, R21, R22, R25, R26; R10 (CI permissions) accepted but left for a separate change because CI is on my always-ask list
- Went wrong: GitHub Actions was about six minutes behind, so the first CI runs looked missing although the pushes had arrived. For R20 the test commit also had to pass the admin as caller in the existing service tests; the old code ignored that option, so only the new R20 test went red
- Changed by hand: nothing

## 2026-12-04 · Registration with email and password, confirmed by email (AC-2, AC-44, AC-45)
- Goal: let a student create an account on the site itself; a sign-in page that only Google can open for new users is weak for the defence, and Google should stay optional
- Delegated: migrations 006 (email_verified) and 007 (email_confirmations), the Brevo client, authService.register, confirmEmail and resendConfirmation, the routes, the /register page, the resend button and notices on /login, tests first, SPEC.md, READINESS.md, AGENTS.md, .env.example
- Decisions (mine): an unconfirmed account cannot sign in at all; Brevo may receive the student's email address and the link, nothing else. Then: the role is always student; the password needs 10 to 72 bytes (bcrypt, cost 10); the link is one-time, valid 24 hours and stored only as a hash; asking for a new link gives the same answer for every email and is limited to 3 an hour; without a mail service registering answers 503; an unconfirmed account whose address Google proves loses its password (account pre-hijacking guard)
- Checkpoints: the tests were written first and run before the code; with the confirmed-email check removed from sign-in the AC-45 test fails, and with the Google guard switched off the AC-44 test fails; services stay at 100% coverage; no test sends real email (a fake mailer records the messages and the test opens the link from the text)
- Went wrong: the first version signed students in straight after registering and relied on Google alone to prove an address; I did not want Google to be the only trusted method, so it was replaced with the confirmation email before anything was committed. The new error class was first placed above the class it extends, so the errors module failed to load; the coverage gate caught untested branches twice (a database failure while registering, the early exits of the resend)
- Went wrong on the live site: no confirmation email arrived. Render had Brevo's SMTP key (from the SMTP tab), but the app calls Brevo's HTTP API, which needs an API key from "API keys & MCP" (xkeysib-…); EMAIL_FROM must be a sender verified in Brevo, and the SMTP login is not used. Also, "Send the confirmation link again" sent a request with an empty email field; the page now asks for the email first
- Changed by hand: Made API key. Fixed the environment variables and successfully refgistered a new account.

## 2026-12-05 · Final reviews of the docs, DEFENSE.md help, local Docker demo of the MCP server
- Goal: make every .md file match the code before the defence, and prepare a local demo of the MCP server with Copilot
- Delegated: reviews of SPEC, READINESS, AGENTS, REVIEW, AGENT_LOG and docs/UI.md for stale statements (fixed: the non-goal "no email", the data model, the AC-2 traceability row, the R3 reply, READINESS section 1 and the write-endpoint table, the UI checklist's page lists); a review of DEFENSE.md with factual corrections for me to make, and drafts of its "What is wrong with it" and "How I know it works" sections, which I reworked; the local demo: the image built from the current code and run against the local database, the demo accounts seeded, four upcoming sessions created through the app as admin, and the MCP path rehearsed with a student token
- Checkpoints: all self-checks pass (ex2 32/32, ex3 18/18, ex4 34/34, ex5 16/16, project 6/6), 211 tests; every file path and line number cited in the docs exists; the MCP rehearsal answered the handshake, listed 7 tools and read the student's bookings, with the token never printed
- Went wrong: the local database no longer had the demo accounts, so the first sign-ins through the container answered 401; the normal seed recreated them with the passwords from .env. My rewrite of the registration log entry had dropped its "Changed by hand" line; restored
- Changed by hand: DEFENSE.md is mine; I used the agent's corrections and drafts as input and reworded them
