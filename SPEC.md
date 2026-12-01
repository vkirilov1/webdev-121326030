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
- Model: GitHub Copilot-selected model (Auto). The model is accessed through a dedicated backend service and is not called directly from the frontend.
- Input: The student's natural-language request, such as a preferred date, time, laboratory type, or available schedule. Only publicly available laboratory session information is provided to the model.
- Output: A recommendation of suitable laboratory sessions, including their names, dates, times, and available places. The student must confirm a selection manually before a booking is created.
- When it fails: If the model is unavailable, slow, rate-limited, or returns invalid information, the system displays a friendly error message and allows the student to browse and book laboratory sessions manually. The model must never create or modify bookings without explicit student confirmation.

## Auth
<!-- Local sign-in plus at least one provider. Say how an account signing in both ways stays one account. -->
- Local: Students can register and sign in using their email address and password. Passwords are stored as bcrypt hashes, never as plaintext.
- Provider: Google Sign-In using OAuth 2.0 authorization-code flow, handled by the Express backend.
- Linking: Google accounts are linked to existing local accounts only when Google confirms that the email address is verified. Account linking must not create duplicate accounts for the same verified email address.

## MCP tools
<!-- At least three tools your own MCP server exposes over this project's data.
     Each tool calls the same service functions the HTTP API calls, so the same rules apply.
     A description shorter than 20 characters is not a description. -->
| Tool                   | What it does                                                            | Who may call it |
| list_available_labs    | Returns available laboratory sessions, including names, dates, capacity | students        |
| get_lab_details        | Returns information about a specific laboratory, including location, description, schedule, capacity | students |
| get_student_bookings   | Returns the authenticated student's existing bookings, including session details and booking status  | students |
| check_lab_availability | Checks whether a specific laboratory session has available places before a student attempts to book it | students |
| create_lab_booking     | Creates a laboratory booking for the authenticated student after checking availability and receiving confirmation | students |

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

## Traceability
<!-- Filled in from Exercise 3 onward: each AC id, and the test that names it. -->
| Criterion | Test |
| --- | --- |
| AC-1 |  |
| AC-18 |  |
| AC-19 |  |
| AC-20 |  |
| AC-21 |  |
| AC-22 |  |
| AC-23 |  |
| AC-24 |  |
| AC-25 |  |
| AC-26 |  |
| AC-27 |  |
| AC-28 |  |

## Spec vs result
<!-- After the agent builds the slice: which criteria passed, which it missed or reinterpreted, and what you changed in this spec because of it. -->
- Passed: Opening /labs without signing redirects successfully. After signing in, three seeded labs are present with all properties described. Deleting a laboratory works. Sign Out successfully redirects
- Missed: None
- Changed: None
