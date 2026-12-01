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
- No payments: every event is free.
- No email or push notifications: members check the site.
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
- When it fails: no API key, no answer within 10 seconds, a rate limit (429), any other error, or an answer that is not the agreed JSON all fall back to a simple keyword matcher (lab name words, weekday, date, morning/afternoon/evening), with a notice that says so. The student always gets an answer and can always book from the list by hand. Only the failure reason is logged, never the student's text.

## Auth
<!-- Local sign-in plus at least one provider. Say how an account signing in both ways stays one account. -->
- Local: Students can register and sign in using their email address and password. Passwords are stored as bcrypt hashes, never as plaintext.
- Provider: Google Sign-In using OAuth 2.0 authorization-code flow, handled by the Express backend.
- Linking: Google accounts are linked to existing local accounts only when Google confirms that the email address is verified. Account linking must not create duplicate accounts for the same verified email address.

## MCP tools
<!-- At least three tools your own MCP server exposes over this project's data.
     Each tool calls the same service functions the HTTP API calls, so the same rules apply.
     A description shorter than 20 characters is not a description. -->
Every tool calls the same service function the HTTP API calls (`mcp-server/tools.js`). Clients start it from `.vscode/mcp.json` (VS Code Copilot) or `.mcp.json` (Claude Code), both with `node --env-file-if-exists=.env mcp-server/server.js`, so the token stays in the git-ignored `.env`. The server reads `.env` once when it starts: after changing MCP_TOKEN, restart it. The server runs as the user whose session token is in `MCP_TOKEN` (made with `npm run mcp:token`), checked by `authService.authenticate` like the browser's cookie; without a valid token every project tool is refused.

| Tool | What it does | Who may call it |
| --- | --- | --- |
| list_available_labs | Lists every laboratory session with id, name, date, time slot, capacity, free places, and whether it has started | any signed-in user (MCP_TOKEN) |
| get_lab_details | Returns one laboratory session by id: name, date, time slot, capacity, free places, and whether it has started | any signed-in user (MCP_TOKEN) |
| check_lab_availability | Says whether the token's user could book a session now: free places, started or not, already booked by them | any signed-in user (MCP_TOKEN) |
| get_student_bookings | Returns the token user's own bookings, active and cancelled, with session details and status; never anyone else's | the student themselves (MCP_TOKEN) |
| create_lab_booking | Books a session for the token's user through bookingService.createBooking, with every booking rule; the client asks the person to confirm first | the student themselves (MCP_TOKEN) |
| cancel_lab_booking | Cancels one of the token user's own bookings through bookingService.cancelBooking; refused for someone else's booking or once started | the student themselves (MCP_TOKEN) |

## UI
<!-- Stack, and the three or more screens. The graded checklist lives in docs/UI.md. -->
- Stack: Plain HTML, CSS, and JavaScript for the frontend, with Node.js and Express for the backend. PostgreSQL is used for persistent data storage. The interface communicates with the backend through REST API endpoints.
- Screens:
     - Login: Student login using email and password, with an option to sign in using Google.
     - Registration: Student account creation.
     - Available Laboratories: Displays available laboratory sessions, dates, times, and remaining capacity.
     - Lab Details: Displays detailed information about a selected laboratory session and allows students to book an available slot.
     - My Bookings: Displays the student's reservations and allows cancellation.
     - Admin Dashboard: Allows administrators to create, edit, and remove laboratory sessions and manage bookings.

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

Where the code does not match this layering:
- Whether a session "has started" is a business rule, but it is computed in SQL in the data layer (`has_started` in `src/data/bookingData.js` and `src/data/labData.js`), and the service only reads the result. It lives there so the check uses the database clock inside the same locked transaction; the cost is that the rule is split across two layers.
- `src/app.js` (HTTP) imports `DatabaseBusyError` straight from `src/data/errors.js`, skipping the service layer, to answer a database timeout with 503.

## Acceptance criteria
<!-- Every criterion carries an id. A test proves it by naming that id in its title, for example
     test('AC-3 a booking that overlaps another is refused with 409', ...).
     Say who acts, what they see, and what must be true in the database. -->
- [AC-1] A visitor who attempts to access the laboratory booking page without signing in is redirected to /login, and no booking information is displayed.
- [AC-2] A student who registers with valid information sees a registration success message, and a new user record appears in the users table with their password stored as a hash.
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

### Slice 1: sign-in and <list screen>
- [AC-14] A visitor who opens /labs without signing in is redirected to /login instead.
- [AC-15] After signing in with a seeded student account, /labs displays the three seeded laboratory sessions, each with its name, date, time slot, and number of available places.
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

## Traceability
<!-- Filled in from Exercise 3 onward: each AC id, and the test that names it. -->
| Criterion | Test |
| --- | --- |
| AC-1 | test/auth.test.js, test/bookingPages.test.js: refused or redirected to /login without a session |
| AC-2 | not built yet (registration) |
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
