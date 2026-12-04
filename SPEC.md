# Lab booking

<!-- Exercise 2. Write the non-goals first. Every acceptance criterion must be checkable in under a minute.
     Keep these headings exactly as they are: the self-checks look for them by name.
     The full target is on the course site under Resources → The course project. -->

## Project option
<!-- One line: lab booking, study groups, club events, or the own project the lecturer approved. -->
Lab booking

## Goals
- Easy Lab Booking: allow students to easily browse available laboratory sessions and book a time slot.
- Availability Management: display real-time availability of laboratory rooms and time slots to prevent double bookings.
- Booking Management: allow students to view, modify, and cancel their existing reservations.
- Booking Confirmation: provide students with clear confirmation after successfully booking a laboratory session.
- Administrative Control: allow administrators or lab assistants to manage laboratory schedules, available time slots, and bookings.

## Non-goals
- No payments: every lab session is free.
- No email or push notifications about bookings: students check the site. The only email the app sends is the one-time link that confirms a new account's address (AC-45).
- No mobile app: one web UI that also works on a phone screen.
- No academic management: grades, assignment and courses are not managed through the app.
- No tracking: whether the student attended the lab session or used any equipment is not tracked.

## Constraints
- Node with Express,
- PostgreSQL, plain HTML and JavaScript in the UI.
- Passwords are stored only as a hash, never as readable text.
- Students must authenticate before accessing booking functionality.
- The system must distinguish between students and administrators, with different permissions for each role.
- A laboratory time slot cannot be booked by multiple students if its capacity has been reached.
- All user input must be validated on both the frontend and backend. Backend validation is mandatory.
- The user interface must be usable on desktop and mobile devices.

## The model feature
<!-- Which model, which modality, and what it does for a user.
     Name three things or the check fails: the input it receives, the output it produces,
     and what happens when the model is slow, rate-limited or wrong. -->
- Model: Google Gemini (`gemini-3.5-flash-lite` by default, free API key from aistudio.google.com; `MODEL_NAME` in `.env` can choose another Gemini model). Text in, JSON out. Called from the backend only, over Gemini's REST API with `fetch`, in `src/clients/geminiClient.js`, the one file that names the provider; the rules live in `src/services/recommendService.js`.
- Input: on /labs, "Suggest a session for me": the student's own words (3 to 300 characters), for example "chemistry, Thursday morning", plus the public list of sessions they could book right now (not started, free places, not already booked by them): id, name, date, weekday, time slot, free places. The model never receives the student's name, email, id or bookings.
- Output: up to three suggested sessions, each with a one-sentence reason, shown with a Book button and a line saying who made the suggestions. Every suggested id is checked against the real bookable sessions; invented, started, full or duplicate ids are dropped. The model never books: the student presses Book, and the normal booking rules apply.
- When it fails: no API key, no answer within 10 seconds, a rate limit (429), any other error, or an answer that is not the agreed JSON all fall back to a simple keyword matcher (lab name words, weekday, date, morning/afternoon/evening), with a notice that says so. The student always gets an answer and can always book from the list by hand. Only the failure reason is logged, never the student's text. One student gets at most 10 suggestions a minute (then 429), so nobody can use up the shared model quota.

## Auth
<!-- Local sign-in plus at least one provider. Say how an account signing in both ways stays one account. -->
Built:
- Local sign-in: email and password at /login. Passwords are bcrypt hashes (cost 10), never stored or logged as text. A wrong email and a wrong password get the same answer, and the same bcrypt work runs for an unknown email, so the reply does not reveal which accounts exist.
- Sessions: sign-in creates a random 32-byte token sent in an HttpOnly, SameSite=Lax cookie `sid` (Secure in production). Only its SHA-256 hash is stored, in the `sessions` table, so a database leak gives no usable token. A session ends after 7 days without use (each request extends it) and after 30 days at most; signing out deletes it, and every sign-in deletes the sessions that have expired. The MCP server uses the same kind of token (`MCP_TOKEN`).
- Password guessing: after 10 failed sign-ins for one email within 15 minutes, every attempt for that email gets 429 with Retry-After until the window ends, the right password included (checked in `authService` before bcrypt; the counts live in memory).
- Roles: `student` or `admin` in the users table, read through the session on every request, never taken from the request. Students browse, book and cancel; admins create, edit and delete lab sessions and cannot book (AC-38). Both rules live in the services: `bookingService` refuses non-students, and `labService` refuses to create, edit or delete for anyone but an admin passed in as `caller`. Guards in front of them: `requireAuth` (401) and `requireAdmin` (403) for the API, `requireAuthPage`, `requireAdminPage` and `requireStudentPage` (redirects) for pages, all in `src/middleware/requireAuth.js`.
- Accounts: `npm run db:seed` creates `student@example.com` and `admin@example.com`.

- Google: "Sign in with Google" on /login, the OAuth 2.0 authorization-code flow with state and PKCE (S256), written with fetch in `src/clients/googleOAuthClient.js` and `src/routes/googleAuthRoutes.js`. /start keeps a random state and the PKCE verifier in a ten-minute HttpOnly, SameSite=Lax cookie and sends the browser to Google; /callback refuses any state that does not match that cookie before it exchanges the code, sends the verifier and the client secret from the server, checks the ID token's issuer, audience and expiry, and starts a normal session. The redirect URI is `${PUBLIC_BASE_URL}/api/auth/google/callback`. Without GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and PUBLIC_BASE_URL the button is replaced by a note.
- Linking (one person, one account), in `authService.loginWithGoogle`: a Google account is recognised by Google's permanent account id (`sub`), not by its email. A Google account seen for the first time is linked to the existing account with the same email only when Google says the email is verified; otherwise, with a verified email, a new student account without a password is created. An unverified email never links or creates anything, and an account already linked to one Google account is never moved to another.

- Registration: at /register a visitor creates a student account with email and password (10 to 72 bytes, stored as a bcrypt hash); the role is never taken from the request (AC-2). The account cannot sign in until its address is confirmed: the app emails a one-time link through Brevo (`src/clients/brevoClient.js`), stored only as a SHA-256 hash and valid for 24 hours; signing in before that answers 403 with a button to send a new link, at most 3 an hour, with the same answer whatever the email (AC-45). Brevo receives only the address and the link. Without a mail service configured, registering is refused with 503. Signing in with Google proves an address too: if it is the address of an account whose owner never confirmed it, the account is linked and its password removed, so someone who registered another person's address first is locked out (account pre-hijacking, AC-44). Google stays optional: accounts confirmed by email keep their password when Google is linked.

## MCP tools
<!-- At least three tools your own MCP server exposes over this project's data.
     Each tool calls the same service functions the HTTP API calls, so the same rules apply.
     A description shorter than 20 characters is not a description. -->
The project's own MCP server, grown out of Exercise 1: hand-written JSON-RPC over stdin/stdout, one message per line (`mcp-server/server.js`), no SDK. The tools are in `mcp-server/tools.js`, and each calls the same service function the HTTP API calls, so the same rules, locks and messages apply; no tool contains SQL. A refused rule comes back as a tool error (`isError`) carrying the service's own message; anything unexpected is logged to stderr and the client gets "Something went wrong.".

Who is calling: the server runs as the user whose session token is in `MCP_TOKEN`, checked on every call by `authService.authenticate`, exactly like the browser's cookie. Without a valid token every project tool is refused (AC-34). `npm run mcp:token` signs in and prints a token; it expires like any session.

Setup: VS Code Copilot starts the server from `.vscode/mcp.json`, Claude Code from `.mcp.json`, both as `node --env-file-if-exists=.env mcp-server/server.js`, so the token stays in the git-ignored `.env`. The server reads `.env` once when it starts: after changing `MCP_TOKEN`, restart it. `find_lecture` stays from Exercise 1 so that exercise's check still passes; it is not one of the project's tools.

| Tool | What it does | Who may call it |
| --- | --- | --- |
| list_available_labs | Lists every laboratory session with id, name, date, time slot, capacity, free places, and whether it has started | any signed-in user (MCP_TOKEN) |
| get_lab_details | Returns one laboratory session by id: name, date, time slot, capacity, free places, and whether it has started | any signed-in user (MCP_TOKEN) |
| check_lab_availability | Says whether the token's user could book a session now: free places, started or not, already booked by them | any signed-in user (MCP_TOKEN) |
| get_student_bookings | Returns the token user's own bookings, active and cancelled, with session details and status; never anyone else's | the user themselves (MCP_TOKEN) |
| create_lab_booking | Books a session for the token's user through bookingService.createBooking, with every booking rule; the client asks the person to confirm first | students only; an admin's token is refused (AC-38) |
| cancel_lab_booking | Cancels one of the token user's own bookings through bookingService.cancelBooking; refused for someone else's booking or once started | the student who made the booking (MCP_TOKEN) |

## UI
<!-- Stack, and the three or more screens. The graded checklist lives in docs/UI.md. -->
- Stack: plain HTML, CSS and JavaScript in `public/`, no framework and no build step; Node.js with Express 5 serves the pages and a JSON API; PostgreSQL 16 stores the data. Pages talk to the API with `fetch` through one helper, `callApi` in `public/js/ui.js`, which sends a signed-out user to /login and turns every failure into one readable sentence.
- Shared logic: what a screen shows (button labels, messages, the client-side checks) is in pure functions in `public/js/ui.js`, which the Node tests run on real API replies. The page scripts only build elements and wire buttons. Text from the server or the model is always inserted with `textContent`, never as HTML.
- Every screen has four states: loading ("Loading…" with placeholder cards, buttons that say "Signing in…", "Booking…", "Cancelling…", "Thinking…"), empty (what the list is for and what to do next), error (a sentence, never a raw body; a 503 says the system is busy; a page that fails on the server is a one-sentence HTML page) and success (a confirmation that names the session, and the list reloads).
- Light and dark: the pages follow the system's colour setting (`prefers-color-scheme`); every colour is a token in public/css/styles.css with a light and a dark value, each text pair measured at 4.5:1 or more and field outlines at 3:1 or more, by test/uiChecklist.test.js.
- Validation: the browser checks input first (the suggestion text, the admin form) so the user gets an answer at once; the server checks everything again, and its answer is the one that counts.
- Screens built:
     - Login (/login): email and password, or "Sign in with Google"; a failed Google sign-in comes back here with a sentence saying why. Links to Register.
     - Register (/register): email, password and the password again, checked in the browser first; "Creating your account…" while it runs, then a message saying where the confirmation link went. The sign-in page shows a green notice after the link has been opened, and a "Send the confirmation link again" button when an account is not confirmed yet.
     - Available laboratories (/labs): the sessions that have not ended, with date, time slot and free places. Students see a Book button (Book, Booked, Full or Started) and "Suggest a session for me", the model feature; admins see the list only.
     - My bookings (/bookings): two tabs, Upcoming (sessions not ended yet, soonest first, Cancel for active ones that have not started, after a confirmation) and Previous (sessions that have ended, most recent first, Finished or Cancelled); each tab shows its count, and #previous opens the second. Switching tabs needs no new request; Left, Right, Home and End move between the tabs, and only the selected tab is in the Tab order. Admins are sent to /labs.
     - Admin (/admin): a form that creates or edits a session, and the list of every session with "Booked n of m", its status (Upcoming, In progress, Ended), Edit and Delete (the confirmation says how many bookings go with it). Students are sent to /labs.
     - The nav fits the role: students see My bookings, admins see Admin.
- Screens planned (not built yet):
     - Lab Details: one session on its own page. The lab list already shows every detail the database holds, so this waits for more data (room, description).
     - Admin booking management: seeing and cancelling students' bookings.

## Architecture
<!-- Exercise 3. One request traced through every layer, naming the file for each one,
     plus one place where your own code does not match this layering. -->
One request traced: a student clicks Book on /labs (`POST /api/bookings {"labSessionId": 2}`).
- Browser: `public/js/labs.js` `book()` calls `callApi` in `public/js/ui.js`, which sends the POST with the `sid` cookie.
- App: `src/app.js` parses the JSON body and the cookie, then hands `/api/bookings` to the booking router.
- Auth middleware: `src/middleware/requireAuth.js` asks `src/services/authService.js` who the cookie belongs to; no valid session ends the request with 401, otherwise `req.user` is set.
- Route: `src/routes/bookingRoutes.js` reads `labSessionId` and calls `bookingService.createBooking(req.user.id, labSessionId)`; it holds no rule.
- Service: `src/services/bookingService.js` validates the id and checks every rule (exists, not started, no duplicate, at most 3 upcoming, capacity) inside one transaction from `src/data/transaction.js`.
- Data: `src/data/bookingData.js` holds the SQL: it locks the student row, then the session row (`FOR UPDATE`), counts, and inserts; `src/data/db.js` is the connection pool.
- Database: the `bookings` table from `src/data/migrations/004_bookings.sql`; its unique partial index is the last guard against a duplicate active booking.
- Back up: a refused rule is a service error that `src/routes/httpErrors.js` turns into 400/403/404/409; success is 201, and `labs.js` shows the confirmation from `ui.js`.

Layers (one folder each; a layer only calls the one below it):
- Pages: `public/*.html` and `public/js/` (browser).
- HTTP: `src/app.js` (security headers on every response, cookies, routers, static files from /css and /js only, the last error handler), `src/routes/jsonBody.js` (each router parses JSON only after its session check), `src/middleware/requireAuth.js` (who is signed in, which role), `src/routes/*.js` (read the request, call one service function, map errors to status codes in `src/routes/httpErrors.js`). No rule lives here.
- Services: `src/services/*.js`, every business rule: `authService`, `bookingService`, `labService`, `recommendService`. They throw errors from `src/services/errors.js` that carry no HTTP status.
- Data: `src/data/*.js`, all SQL; `transaction.js` runs a function in one transaction with lock and statement timeouts; `db.js` is the pool (time zone Europe/Sofia); migrations in `src/data/migrations/`.
- Outside the app: `src/clients/geminiClient.js` is the only code that talks to the model provider.

Data model (migrations 001 to 007):
- `lab_sessions`: name, date, start and end time, capacity; unique per name, date and start time; end after start; capacity above 0.
- `users`: email (unique, lowercase), bcrypt hash (empty for an account that only signs in with Google), role `student` or `admin`, Google's account id `google_sub` (unique, 005), `email_verified` (false for a registered account until its link is opened, 006); every user has a password or a Google account.
- `sessions`: SHA-256 of the sign-in token, user, idle and absolute expiry.
- `email_confirmations`: SHA-256 of the token in a confirmation link, user, expiry 24 hours after it was sent (007).
- `bookings`: user, lab session, status `active` or `cancelled`, created and cancelled time. A partial unique index allows one active booking per student and session. Deleting a user or a lab session deletes its bookings.

Errors, one mapping for the whole API: ValidationError 400, ForbiddenError 403, NotFoundError 404, ConflictError 409, TooManyAttemptsError 429 with Retry-After, each with `{ error, code }`; malformed JSON 400 (after the session check, so 401 comes first); a lock or query timeout (DatabaseBusyError) 503 with Retry-After; anything else 500 with a general message, details only in the server log. Paths under /api/ answer JSON; a page request answers a one-sentence HTML page instead.

Concurrency: a booking locks the student's row, then the session's row, always in that order, so two bookings cannot both take the last place (AC-24) and two transactions cannot wait for each other in a circle. Cancelling locks the booking row; an admin's capacity change locks the session row, the same row bookings lock.

The other front doors use the same layers:
- MCP: `mcp-server/server.js` → `mcp-server/tools.js` → `authService.authenticate(MCP_TOKEN)` → the same service function the route calls.
- Suggestions: `POST /api/recommendations` → `src/routes/recommendationRoutes.js` → `recommendService` → `labService` and `bookingService` for the session list, and `geminiClient` for the ranking; the provider is chosen in `createApp`, so tests pass a fake.
- Admin: `POST/PUT/DELETE /api/labs` → `requireAdmin` → `src/routes/labRoutes.js` → `labService` (checks again that the caller is an admin) → `src/data/labData.js`.

Where the code does not match this layering:
- Whether a session "has started" is a business rule, but it is computed in SQL in the data layer (`has_started` in `src/data/bookingData.js` and `src/data/labData.js`), and the service only reads the result. It lives there so the check uses the database clock inside the same locked transaction; the cost is that the rule is split across two layers.
- `src/app.js` (HTTP) imports `DatabaseBusyError` straight from `src/data/errors.js`, skipping the service layer, to answer a database timeout with 503.
- The same error class is imported by `mcp-server/tools.js`, so a timeout reaches an MCP client as "the system is busy" instead of "Something went wrong.", and `src/services/labService.js` catches the data layer's `DuplicateRowError` to turn a unique-index violation into a 409. Both let the layers above know a data-layer type.

## Acceptance criteria
<!-- Every criterion carries an id. A test proves it by naming that id in its title, for example
     test('AC-3 a booking that overlaps another is refused with 409', ...).
     Say who acts, what they see, and what must be true in the database. -->
- [AC-1] A visitor who attempts to access the laboratory booking page without signing in is redirected to /login, and no booking information is displayed.
- [AC-2] A visitor who registers with a valid email and a password of at least 10 characters gets 201 and a message that a confirmation link was sent to their address, and a new student row appears in the users table with the password stored only as a bcrypt hash; an email that already has an account is refused with 409, invalid details with 400, and the role cannot be chosen.
- [AC-3] A student who signs in with valid credentials is redirected to the laboratory booking page and can access the available laboratory sessions.
- [AC-4] A student who signs in with an incorrect password sees an error message, remains on the login page, and no authenticated session is created.
- [AC-5] A student who views available laboratory sessions sees each session's laboratory name, date, time slot, and number of available places.
- [AC-6] A student who books an available laboratory time slot sees a booking confirmation message, and a new record appears in the bookings table.
- [AC-7] A student who attempts to book a laboratory time slot that has reached its maximum capacity sees an error message stating that the slot is full, and no new booking record is created.
- [AC-8] A student who attempts to book an already fully occupied time slot cannot exceed its capacity, even if multiple students attempt to book it simultaneously.
- [AC-9] A student who cancels an existing booking sees a cancellation confirmation message, and the corresponding booking record is removed or marked as cancelled in the database.
- [AC-10] A student who views their bookings sees only reservations associated with their own user account.
- [AC-11] An administrator who creates a new laboratory session sees it appear in the available sessions list, and the corresponding record is stored in the database.
- [AC-12] An administrator who modifies a laboratory session sees the updated information on the booking page, and the changes are persisted in the database.
- [AC-13] An administrator who deletes a laboratory session no longer sees it in the available sessions list, and the database reflects its deletion or inactive status.

### Slice 1: sign-in and the lab list
- [AC-14] A visitor who opens /labs without signing in is redirected to /login instead.
- [AC-15] After signing in with a seeded student account, /labs displays the seeded laboratory sessions (three at first, five since Slice 2), each with its name, date, time slot, and number of available places.
- [AC-16] Deleting one laboratory session from the database and reloading /labs removes that session from the displayed list.
- [AC-17] A student who signs out is redirected to /login and cannot access /labs until signing in again.

### Slice 2: book a lab session
- [AC-18] A signed-in student who books a lab session that exists and has not started yet gets 201 and sees a booking confirmation message, and an active booking for that student and session is saved in the bookings table.
- [AC-19] Booking a lab session that does not exist is refused with 404, and no booking is created.
- [AC-20] Booking a lab session that has already started, or sending a request without a valid lab session id, is refused with 400, and no booking is created.
- [AC-21] A student who books the same lab session twice is refused with 409 and an error naming the session, and the bookings table still holds only one active booking for that student and session.
- [AC-22] A student who already has three upcoming active bookings and tries to book a fourth session is refused with 409, and no booking is created.
- [AC-23] Booking a lab session whose active bookings have reached its capacity is refused with 409 and a message saying the session is full, and no booking is created.
- [AC-24] When more students than there are free places book the same session at the same moment, exactly as many bookings succeed as there were free places, the rest are refused with 409, and the session's capacity is never exceeded in the database.
- [AC-25] A student who cancels their own active booking gets 204 and sees a cancellation message; the booking is marked cancelled in the database and its place becomes available again.
- [AC-26] A student who tries to cancel another student's booking is refused with 403, and that booking stays active.
- [AC-27] A booking or cancellation request without a signed-in session is refused with 401 before anything is checked or saved.
- [AC-28] A student who tries to cancel their booking for a lab session that has already started (in progress or finished) is refused with 400 and a message saying it can no longer be cancelled, and the booking stays active.

### Slice 3: suggestions from a model, and the MCP server
- [AC-29] A signed-in student who describes what suits them on /labs gets at most three suggested sessions, each with a reason; every suggestion is a real session that has not started, has a free place and is not already booked by them, and the model never receives the student's name, email or bookings.
- [AC-30] When the model is not configured, does not answer within 10 seconds, is rate-limited or unavailable, or answers with nothing usable, the student still gets suggestions from the keyword fallback with a notice saying so, and no error.
- [AC-31] Asking for suggestions never creates a booking; a suggested session is booked only when the student presses Book, and every booking rule applies.
- [AC-32] A suggestion request without a signed-in session is refused with 401; an empty, shorter than 3 or longer than 300 character request is refused with 400 before the model is asked.
- [AC-33] An MCP client running with a valid MCP_TOKEN can list sessions, see one session and its availability, see only the token user's bookings, and book and cancel as that user; the same rules and messages as the website apply.
- [AC-34] An MCP tool call without a valid MCP_TOKEN is refused with a tool error saying the caller is not signed in, and nothing is read or saved.

### Slice 4: administrators manage lab sessions
- [AC-35] A student who tries to create, edit or delete a lab session is refused with 403, and a visitor who is not signed in with 401; nothing changes. Opening /admin sends a visitor to /login and a student back to /labs.
- [AC-36] Session details with an empty or over-long name, a date that is not a real date or is before today, a time that is not HH:MM, an end time not after the start time, or a capacity outside 1 to 500 are refused with 400 and a message naming the problem; nothing is stored.
- [AC-37] A session with the same name, date and start time as another is refused with 409, and an edit that would set the capacity below the session's active bookings is refused with 409 and leaves it unchanged.
- [AC-38] An administrator cannot book a lab session: through the website, the API or an MCP tool the booking is refused with 403 ("Only students can book lab sessions.") and nothing is saved. The administrator's screens show the lab list without Book buttons or the suggestion box, and no My bookings link; opening /bookings sends them to /labs.

### Slice 5: sign in with Google
- [AC-39] A visitor who clicks "Sign in with Google" is sent to Google with a fresh state and a PKCE challenge, and after choosing an account comes back signed in on /labs; a person new to the app gets a student account with no password, and the code is exchanged with the matching PKCE verifier.
- [AC-40] A callback the browser did not start (a state that does not match, or no attempt cookie), a sign-in cancelled at Google, a code Google refuses, an ID token for another client or past its expiry, or Google not answering, signs nobody in: the user is back on /login with a sentence saying why, and the code is never exchanged when the state is wrong.
- [AC-41] Signing in with Google as someone who already has an account with the same email, verified by Google, links the two: still one account, with its role and password; next time it is recognised by the Google account even if the email changed. An email Google has not verified never links or creates an account, an account linked to one Google account is not taken over by another, and a Google-only account cannot sign in with a password.

### Slice 6: previous bookings
- [AC-42] My bookings has two tabs. Upcoming lists the bookings whose session has not ended yet, soonest first, including one in progress ("In progress, can no longer be cancelled"). Previous lists the bookings whose session has ended (its end time has passed in Sofia time), most recent first, each marked Finished or Cancelled and none with a Cancel button. Each tab shows its count, and an empty tab says why it is empty.
- [AC-43] Available laboratories (/labs) lists only sessions that have not ended. A session that has ended is gone from it for everyone, and each student who booked it finds it under their own Previous tab; nothing is moved, both pages compare the session's times with the clock when they load. A session in progress stays listed and can no longer be booked: its button says "Booked, in progress" to a student who holds a place and "Started" to anyone else. The admin page still lists every session, each marked Upcoming, In progress or Ended.

### Slice 7: registration
- [AC-44] An account created by registration counts as unconfirmed until its link is opened. When someone signs in with Google using an unconfirmed account's email, and Google has verified it, the account is linked and its password removed, so whoever registered the address first can no longer sign in with that password; an account confirmed by email, or made by the seed, keeps its password when Google is linked.
- [AC-45] A registered account cannot sign in until its email is confirmed: signing in answers 403 with a way to ask for a new link. The link from the email confirms the address once and then sign-in works; an expired (over 24 hours), used or unknown link confirms nothing. Asking for a new link gives the same answer for every email and sends one only to an unconfirmed account, at most 3 an hour, and the new link replaces the old one. Without a mail service, registering is refused with 503 and creates nothing; if the email cannot be sent, the account exists and the answer says to ask for a new link.

## Traceability
<!-- Filled in from Exercise 3 onward: each AC id, and the test that names it. -->
| Criterion | Test |
| --- | --- |
| AC-1 | test/auth.test.js, test/bookingPages.test.js: refused or redirected to /login without a session |
| AC-2 | test/register.test.js: registration answers 201 with a confirmation message, stores a bcrypt hash and a student role, refuses duplicates and bad details; the page and its checks |
| AC-3 | test/auth.test.js: valid credentials sign in with an HttpOnly session cookie |
| AC-4 | test/auth.test.js: a wrong password gets 401, no cookie, no session |
| AC-5 | test/bookingRoutes.test.js: available places drop with each active booking |
| AC-6 | test/bookingPages.test.js: booking from /labs shows a confirmation, a row is saved |
| AC-7 | test/bookingPages.test.js: a full session shows Full and the message says it is full |
| AC-8 | test/bookingService.test.js, test/bookingRoutes.test.js: simultaneous bookings never exceed capacity |
| AC-9 | test/bookingPages.test.js, test/bookingService.test.js, test/bookingRoutes.test.js: cancellation message, row marked cancelled |
| AC-10 | test/bookingRoutes.test.js, test/bookingPages.test.js: a student sees only their own bookings |
| AC-11 | test/adminLabs.test.js: an admin creates a session, students see it, the row is stored |
| AC-12 | test/adminLabs.test.js: an admin edits a session, the booking page shows it, the change is stored |
| AC-13 | test/adminLabs.test.js: an admin deletes a session, it is gone from the list and the database |
| AC-14 | test/labs.test.js: /labs redirects to /login without signing in |
| AC-15 | test/labs.test.js: the seeded sessions with name, date, time slot and places |
| AC-16 | test/labs.test.js: a deleted session is gone on the next load |
| AC-17 | test/labs.test.js: after sign-out /labs is closed again |
| AC-18 | test/bookingService.test.js, test/bookingRoutes.test.js: 201 and an active row |
| AC-19 | test/bookingService.test.js, test/bookingRoutes.test.js: unknown session 404 |
| AC-20 | test/bookingService.test.js, test/bookingRoutes.test.js, test/bookingPages.test.js: started or invalid 400 |
| AC-21 | test/bookingService.test.js, test/bookingRoutes.test.js: duplicate 409 naming the session |
| AC-22 | test/bookingService.test.js, test/bookingRoutes.test.js: a fourth upcoming booking 409 |
| AC-23 | test/bookingService.test.js, test/bookingRoutes.test.js: full session 409 |
| AC-24 | test/bookingService.test.js, test/bookingRoutes.test.js, test/transaction.test.js: concurrency, locks and timeouts |
| AC-25 | test/bookingService.test.js, test/bookingRoutes.test.js: own cancel 204, place freed |
| AC-26 | test/bookingService.test.js, test/bookingRoutes.test.js: someone else's booking 403 |
| AC-27 | test/bookingRoutes.test.js: 401 before any check |
| AC-28 | test/bookingService.test.js, test/bookingRoutes.test.js, test/bookingPages.test.js: no cancellation once started |
| AC-29 | test/recommendService.test.js, test/recommendationRoutes.test.js, test/geminiClient.test.js: suggestions are real bookable sessions with reasons |
| AC-30 | test/recommendService.test.js, test/geminiClient.test.js, test/recommendationRoutes.test.js: timeout, rate limit, bad answers and no key fall back |
| AC-31 | test/recommendationRoutes.test.js: a suggestion never books; booking it follows the rules |
| AC-32 | test/recommendService.test.js, test/recommendationRoutes.test.js: 401 and 400 |
| AC-33 | test/mcp.test.js: tools act as the token's user with the same rules |
| AC-34 | test/mcp.test.js: no valid token, no tool |
| AC-35 | test/adminLabs.test.js: students 403, visitors 401, /admin redirects |
| AC-36 | test/adminLabs.test.js, test/labService.test.js: invalid details 400 |
| AC-37 | test/adminLabs.test.js, test/labService.test.js: duplicates and capacity below bookings 409 |
| AC-38 | test/bookingService.test.js, test/bookingRoutes.test.js, test/mcp.test.js, test/adminLabs.test.js: admins cannot book, and their screens offer no booking |
| AC-39 | test/googleAuth.test.js: the redirect to Google with state and PKCE; a new user signed in as a student |
| AC-40 | test/googleAuth.test.js: wrong state, cancel, refused code, bad ID token, timeout and no configuration all sign nobody in |
| AC-41 | test/googleAuth.test.js: linking by verified email only, one account, no takeover, no password for Google-only accounts |
| AC-42 | test/bookingPages.test.js: ended bookings under Previous, in-progress under Upcoming, order, labels, tabs and empty messages |
| AC-43 | test/bookingPages.test.js: ended sessions leave /labs and sit under each booker's Previous; in-progress label; admin status |
| AC-44 | test/register.test.js: an unconfirmed registered account loses its password when Google proves the address; a confirmed or seeded one keeps it |
| AC-45 | test/register.test.js: no sign-in before confirming, one-time and expiring links, resend without revealing accounts and limited, no mail service, a failed email; the Brevo client with a fake fetch |

## Spec vs result
<!-- After the agent builds the slice: which criteria passed, which it missed or reinterpreted, and what you changed in this spec because of it. -->
Slice 1
- Passed: Opening /labs without signing redirects successfully. After signing in, three seeded labs are present with all properties described. Deleting a laboratory works. Sign Out successfully redirects
- Missed: None
- Changed: None

Slice 2 (booking)
- Passed: AC-18 to AC-27 as written, each with rule tests on the service and API tests over HTTP; AC-24 holds under parallel requests (row locks, proven by removing them).
- Missed: nothing in the criteria. Found while testing by hand: "started" was judged in UTC, two hours late for Sofia.
- Changed: added AC-28 (a booking cannot be cancelled once its session has started); set the database time zone to Europe/Sofia; the seed now holds five sessions, so AC-15's "three seeded sessions" is checked against whatever the seed holds.

Slice 3 (model suggestions and MCP)
- Passed: AC-29 to AC-34. The model only ranks real bookable sessions and never books; with no key, a timeout, a rate limit or a bad answer the keyword fallback answers. The MCP tools act as the MCP_TOKEN user through the same services, with the same messages.
- Missed: none in the tests; by hand the model first failed (404, the 2.5 models are closed to new keys) and showed how quietly a fallback hides a broken model, which is why the log now carries the provider's reason.
- Changed: the model is Gemini (`gemini-3.5-flash-lite`), not "GitHub Copilot-selected"; `get_lab_details` describes what the database holds (no location or description); a sixth tool, `cancel_lab_booking`, was added.

Slice 4 (administration) and CI
- Passed: AC-11 to AC-13 and AC-35 to AC-37. The admin check is middleware on the routes (`requireAdmin`), with the role read from the database through the session; removing it from one route fails the 403 test. CI now runs the tests against a PostgreSQL service container; rehearsed locally on an empty database without .env, all four jobs pass.
- Missed: the first version let an administrator book sessions like a student and showed them My bookings; the spec never said who may book. Found by hand in review.
- Changed: added AC-38 (booking is for students only, enforced in the booking service so the website, API and MCP tools all refuse an admin). AC-13 is a hard delete that removes the session's bookings with it (the spec allowed deletion or an inactive status); AC-35 to AC-37 were added for the refusals the original criteria did not cover. A seeded admin account, admin@example.com, was added.

Exercise 4: deployment and Google sign-in
- Passed: the app runs on Render (https://webdev-121326030.onrender.com) with its data in Neon; AC-39 to AC-41 in tests, with the real Google client and only Google's token endpoint faked. Removing the state check fails AC-40; removing the verified-email rule fails AC-41.
- Changed: Google sign-in was in the spec from the start but planned; it is built now, with the linking rule the spec already described. AC-39 to AC-41 were added for it.

Slice 6 (previous bookings)
- Passed: AC-42. A booking moves to Previous when its session's end time has passed, judged by the same Sofia clock as "started"; making "ended" use the start time instead fails two tests.
- Changed: the idea was to hide bookings that are in progress; they stay under Upcoming, marked "In progress", because that needs less code than hiding them and a student in the lab can still see the booking. The AC-28 page test expected "Started, can no longer be cancelled" for a session that ended yesterday; such a booking is now "Finished" under Previous, so the test now checks a session that is really in progress.

Slice 6, found on the live site
- Missed: AC-42 moved finished bookings to Previous, but /labs still listed sessions that had ended, and a finished session the student had booked said "Booked" because that check came before "Started". Seen on the live site on 2026-12-02 at 20:30 for Physics Lab B (13:00 to 15:00 that day).
- Changed: added AC-43. The fix is not a step that runs on page load and moves bookings: Previous is already worked out per student from the clock each time My bookings loads, so it is right for every student who booked the session. What changed is that /labs hides sessions that have ended, the time check comes before the booked check, and the admin page shows each session's status.

AC-2, rewritten in Exercise 4
- Changed: AC-2 described email-and-password registration with a success message. It now says a new student gets an account by signing in with Google, which AC-39's test already checks (now titled with AC-2 as well). Reason: without sending email the app cannot verify that a registering person owns the address, and with the Google linking rule that allows account pre-hijacking. Before this change the self-check counted AC-2 as tested only because "AC-2" is part of "AC-20" to "AC-29" in test titles; no test was about registration.

Exercise 5: adversarial review (REVIEW.md)
- Found: 26 findings in a self-review with two agent passes and a manual pass; 5 false positives, including every attempt to read or change another user's data over HTTP or MCP (R14, R15).
- Changed: 12 findings fixed test-first, with tests named after them in `test/reviewFindings.test.js`: sign-in lockout (R2), a limit on suggestions (R4), security headers (R5), guarded pages no longer reachable through the static folder (R12), crafted cookies are "not signed in" (R13), HTML error pages (R17), the admin rule inside labService (R20), 401 before the body is read (R24), NODE_ENV out of .env.example (R23), the sign-in loading state (R18), keyboard tabs (R19), expired sessions removed (R8). The rest are answered in REVIEW.md, Replies. No acceptance criterion changed; every AC-n is still named by a test.

Registration, after Exercise 5
- Changed: AC-2 is registration again, as first specified, now built. Leaving it out had been about account pre-hijacking without email verification; now every registered address is confirmed by an email sent through Brevo before the account can sign in (AC-45), and an unconfirmed account loses its password if the real owner proves the address through Google (AC-44). Google sign-in stays optional. The earlier Google-only wording of AC-2 is replaced; the Google path is still AC-39.

Not built yet (planned for later exercises)
- The Lab Details screen and admin booking management, as described under UI.
- Modifying a booking (the Goals mention it): today a student cancels and books another session.
