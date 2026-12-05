# Defence notes

## What it does

The main idea around the application is the seamless and straightforward booking of diverse laboratories in your university. Students can use it to easily review availability of different laboratories and book them. Admins can create, edit and delete the sessions. Sign-in can be done by e-mail or via a Google Account. Booking is a one click action.

## The three files I will open

1. `src/services/bookingService.js`, because every booking rule is in one function -> inside a transaction that locks the student row, then the session row. That's why simultaneous bookings never exceed capacity.
2. `mcp-server/tools.js`, because the tools are calling exactly the same services as the website, with no SQL. The rules live in one place.
3. `src/services/recommendService.js`, because the try/catch around the model call falls back to fallbackSuggestions, the keyword matcher, and the model's answer is checked against real sessions.

## Decisions I can defend

- Stack: JavaScript, Plain Html + CSS, Node22 + Express 5, Render + Neon for hosting, Docker, PostgreSQL. JavaScript and HTML + CSS keep the implementation simple for the size of the project. Docker is great for local containerization and deployment. A relational database is a good choice due to the strong relations between the three main tables, plus two for sessions and email links.

- Where the rules live: In the service layer (src/services/), and nowhere else. The website's routes and the MCP tools call the same service functions, so they can't disagree. The UI checks only for convenience (the server decides), and the database adds a last guard (a unique index against double bookings, check constraints).

- Authentication and authorization: Passwords are stored always as hashes and are being hashed by BCrypt. A confirmation email is sent to the user via Brevo, so that the email is verified. For users signing in with a Google Account -> no password is needed. Their google account log in is enough confirmation of their identity. Server Sessions are kept in the sessions table, the browser holds a random token in an HttpOnly cookie.

- The model, and why that one: gemini-3.5-flash-lite, a light model, available on the free tier. Is pretty straightforward and does good enough of a job filtering out lab sessions accordingly to the user’s prompt. Has a 10 s timeout, the answer is checked against real bookable sessions, it never books, and only the request text and the public session list are sent.  A fallback has been implemented that matches keywords in the user’s prompt.

- What the MCP server exposes, and what it deliberately does not: 6 tools (plus find_lecture from Exercise 1), used for all available actions a user can make towards lab sessions. Listing available labs, getting details about a specific lab, checking if a lab is available, listing the logged in student’s bookings, creating/canceling a new booking for the logged in user (with their confirmation). It acts as the user whose MCP_TOKEN it holds, with exactly that user's rights.

- The database shape: 5 tables, plus schema_migrations, which records the migrations that have run. One of them is a classic user table. Another one is for the lab sessions.
A table for bookings brings both of them together by keeping the data of each user’s lab sessions booking.
The two other tables are for the server-side session and the email confirmation for newly registered users.

## How I know it works

- Tests: 211 tests in 17 files (`npm test`), against a real PostgreSQL database, not mocks. Every acceptance criterion, AC-1 to AC-45, is named by at least one test; the Traceability table in SPEC.md says which file proves which.
- The rules that matter most have tests that attack them: simultaneous bookings for the last places never exceed capacity (AC-24), another student's booking cannot be cancelled (AC-26, 403), an admin cannot book (AC-38), a student cannot manage sessions (AC-35), a wrong OAuth state is refused before the code is used (AC-40), an unconfirmed account cannot sign in (AC-45). The same rules are tested through the MCP server, by starting the real server process.
- The tests can fail: for the important rules I removed the rule once and watched its test go red (the row locks, the owner check, the admin guard, the OAuth state check, the "confirm your email first" check), then put it back.
- Outside services are faked in the tests: Gemini, Google and Brevo each get a fake that answers, refuses, times out or sends garbage, so the timeouts and fallbacks are tested without the network.
- CI runs every test and the coverage gate on every push, against its own PostgreSQL. Each of the 12 review fixes went red on its test commit and green on its fix commit, and Render deploys only after CI passes.
- By hand, on the live site: /health, a booking and a cancel, sign-in with Google, the 401/403 refusals, the security headers, and the old review attacks now refused (READINESS.md, sections 3 and 6). The failure tests: the database down, a broken JSON body, a redeploy that kept the data, and a rollback. The UI checklist was checked in the browser, light and dark, with screenshots (docs/UI.md).

## What is wrong with it

Ranked by what would hurt most if a hundred students used it tomorrow (details in READINESS.md, section 7, and REVIEW.md):

1. Google sign-in only works for my own account: the Google app is still in Testing mode, so other students would see "Access blocked" until I publish it.
2. A secret already leaked once: the Neon database password was in a public commit. I rotated it the same day, but nothing in CI scans for secrets, so it could happen again.
3. The sign-in lockout can be abused: 10 wrong passwords lock an email for 15 minutes, so anyone can lock out a known account such as the admin. The counts also live in memory and reset on a restart.
4. When the database is down, the API answers 500 "Something went wrong" instead of 503 "try again in a moment" (pages already show a readable error page).
5. Cold starts: the free Render service sleeps after about 15 minutes, so the first visitor waits.
6. An admin's delete is permanent: the session and its bookings are gone, and nobody is told.
7. Registration has no limit, and the confirmation email depends on Brevo's free plan.

## The thing in this repository I did not write and cannot explain
1. The Google OAuth Client connection
2. The Gemini Client
3. The Docker containerization