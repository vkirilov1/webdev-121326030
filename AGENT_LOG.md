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
- Changed by hand: nothing

Plan
1. Migration `src/data/migrations/004_bookings.sql`: bookings (user, lab session, status active/cancelled, created_at, cancelled_at), a partial unique index so a student holds at most one active booking per session.
2. Service `bookingService.createBooking(userId, labSessionId)` with its rule tests written first: one transaction that locks the lab session row, then refuses with NotFound, SessionStarted, AlreadyBooked, TooManyUpcoming or SessionFull. SQL in `src/data/bookingData.js`. Concurrency test: parallel bookings never exceed capacity (AC-24).
3. Endpoints `POST /api/bookings` (201, 400, 401, 404, 409) and `GET /api/bookings` (200, 401) with API tests; the route only maps errors to status codes. Available places become capacity minus active bookings.
4. Authorization: `DELETE /api/bookings/:id` (204, 401, 403, 404, 409). 401 before the service runs, 403 raised by `cancelBooking` (NotOwner). API tests for both.
5. UI: Book button on /labs, a My Bookings page with Cancel, each with loading, empty and error states.