# UI checklist

<!-- Exercise 4 hands this in. Tick an item only when you have checked it, and replace
     the "how I checked" line with what you actually did. An unticked box is not a
     failure: it is a gap you then write into READINESS.md. A ticked box you cannot
     demonstrate at the defence is worse than an unticked one. -->

"Modern" is not a style. It is a short list of things a user notices when they are
missing: the screen tells you what is happening, you can get through it with a keyboard,
the text is readable, and nothing jumps around while it loads.

## Layout and typography

- [x] **One spacing scale and one type scale.** Sizes come from a small set of design tokens, not from numbers typed where they were needed.
  - how I checked: The sheet public/css/styles.css defines `--space-1` to `--space-6` (4 to 32 px) and `--text-sm` to `--text-xl` (15 to 24 px); test/uiChecklist.test.js fails on any rem size typed into a margin, padding, gap or font size outside the tokens.
- [x] **Responsive at 380, 768 and 1280 pixels wide.** No horizontal scrollbar, no text running under another element.
  - how I checked: DevTools device toolbar at 380, 768 and 1280 px on /login, /labs, /bookings and /admin: no horizontal scrollbar, nothing overlapping.
- [x] **Nothing jumps while the page loads.** Images and cards reserve their space before their content arrives.
  - how I checked: Every lab and booking card has the same minimum height (`--card-min`), and /labs, /bookings and /admin start with three grey placeholder cards of that height that the real cards replace; the animation stops under prefers-reduced-motion.

## The four states, on every screen

A screen that only handles "it worked" is a screen that lies to the user on the day it matters.

- [x] **Loading.** Something tells the user the app is working, within about 100 ms.
  - how I checked: The placeholders and "Loading…" are in the page itself, so they show with the first paint, before any request; buttons say "Booking…", "Cancelling…", "Thinking…" while their request runs. The register page says "Creating your account…" the same way. Since the Exercise 5 review (R18) the sign-in screen does too: the button says "Signing in…" and is disabled while the request runs, so a slow first request after the server has slept shows progress and cannot be sent twice (test `R18` in test/reviewFindings.test.js).
  ![alt text](image.png)
  ![alt text](image-1.png)
  ![alt text](image-2.png)
- [x] **Empty.** The screen says what this list is for and what to do next, instead of showing nothing.
  - how I checked: /bookings: "You have no bookings yet." with a link to book; an empty Previous tab explains when bookings move there; /labs: "There are no upcoming laboratory sessions right now."; /admin: "There are no lab sessions yet. Create the first one above."
  ![alt text](image-3.png)
- [x] **Error.** A sentence a person can read. Never a raw JSON body, never a stack trace, never just "Error".
  - how I checked: Every request goes through `callApi` in public/js/ui.js, which turns any failure into one sentence (a 503 says the system is busy, any other 5xx "Something went wrong. Please try again.", offline "Could not reach the server…"); a failed list load says "Could not load … Reload the page to try again." and removes the placeholders. Tests run those functions on real API replies. Since R17, a page that fails on the server (for example /labs while the database is down) shows a one-sentence HTML page with a link to the lab list instead of a JSON body (test `R17`).
  ![alt text](image-4.png)
  ![alt text](image-5.png)
- [x] **Success.** The user can see that what they did took effect, without reloading the page to find out.
  - how I checked: Booking shows a green message naming the session and the time, and the list reloads (places drop, the button says Booked); cancelling shows a message and the booking turns Cancelled; the admin page confirms create, save and delete.
  ![alt text](image-6.png)
  ![alt text](image-7.png)

## Keyboard and accessibility

- [x] **The main flow works with the keyboard alone.** Sign in, do the core action, sign out, without touching the mouse.
  - how I checked: With Tab, Shift+Tab, Enter and Space only: sign in, book a session, open My bookings, cancel (the confirm dialog takes Enter), sign out. All controls are real buttons, links and form fields, so they are reachable by default. Since R19 the My bookings tabs also follow the keyboard pattern for tabs: Left, Right, Home and End move between them and only the selected tab is in the Tab order (test `R19`).
- [x] **The focused element is visible.** A `:focus-visible` outline that is not switched off.
  - how I checked: `:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }` in styles.css, and a test fails if any rule sets `outline: none`; the ring measures 5.0:1 on white and 4.6:1 on the page grey in the light theme, and 9.9:1 and 11.1:1 in the dark theme (where it is a lighter amber).
  ![alt text](image-8.png)
- [x] **Text contrast is at least 4.5:1.** Name the tool you measured with.
  - how I checked: test/uiChecklist.test.js computes the WCAG ratio of every text and background pair from the colour tokens, separately for the light and the dark theme: the lowest text pair is 5.8:1 in light and 6.0:1 in dark (grey labels 7.5:1 on white, 6.6:1 on an ended card); ended cards are tinted instead of faded with opacity. Field outlines are held to 3:1 (WCAG 1.4.11): the old light border measured 1.97:1 and was darkened to 3.4:1 (dark theme 3.9:1).
  DevTools Accessability check:
  ![alt text](image-9.png)
- [x] **Every input has a label** a screen reader reads, not just placeholder text.
  - how I checked: Every input and textarea on the five pages (sign in, register, labs, my bookings, admin) has a `<label for>`; a test checks each id.
  ![alt text](image-10.png)
- [x] **The page has a correct `<title>` and `lang`.**
  - how I checked: `<html lang="en">` and a title of the form "Sign in - Lab booking", "Available laboratories - Lab booking", "My bookings - Lab booking", "Manage lab sessions - Lab booking", "Create an account - Lab booking"; a test checks all five.
  ![alt text](image-14.png)
  ![alt text](image-11.png)
  ![alt text](image-12.png)
  ![alt text](image-13.png)
- [x] **Touch targets are at least 44 pixels.**
  - how I checked: Buttons, the Google button, inputs, nav links and tabs have `min-height: var(--tap)` (2.75rem, 44 px); a test checks the rules.
  ![alt text](image-15.png)

## The model feature

- [x] **It shows that it is thinking.** A model call is slow and a free service may have been asleep; a frozen button is the worst possible answer.
  - how I checked: The Suggest button changes to "Thinking…" and is disabled while the request runs, and the earlier suggestions are cleared.
  ![alt text](image-1.png)
- [x] **It shows when it failed,** and the rest of the screen still works.
  - how I checked: When the model fails the student still gets keyword suggestions with "The AI assistant did not answer, so these are simple keyword matches."; a refused request shows a sentence under the box; the lab list and Book buttons keep working.
  ![alt text](image-16.png)
- [x] **The user can tell the model's suggestion from a fact.** It is labelled as a suggestion, not presented as data the app knows.
  - how I checked: Under the suggestions: "Suggested by AI (Gemini gemini-3.5-flash-lite). Check the details before you book."; each suggestion shows its reason in italics, apart from the session's facts; the model's text is inserted as text, never as HTML.
  ![alt text](image-17.png)

## Decisions

- [x] **Dark mode, or a written decision not to have one.**
  - what I decided and why: the app follows the system setting: with the operating system or browser set to dark, every page is dark; otherwise light. No toggle and no script: a `@media (prefers-color-scheme: dark)` block in public/css/styles.css gives the colour tokens a second set of values, and every rule uses the tokens, so nothing can be missed (a test fails if a colour is typed into a rule). The pages declare `color-scheme: light dark`, so form fields and scrollbars follow too. Every dark text pair is measured at 6.0:1 or more, field outlines at 3.9:1, the focus ring at 9.9:1, by the same test as the light theme.
  Dark
  ![alt text](image-21.png)
  Light
  ![alt text](image-22.png)

## Evidence

<!-- Screenshots of at least the four states of one screen, and of the model feature
     thinking and failing. A link to them is enough; they do not have to be in the repo. -->

  - All evidence screenshots are attached to their corresponding entry in the checklist.
  Four states of the "My bookings" screen:
  loading
  ![alt text](image-18.png)
  content
  ![alt text](image-19.png)
  empty
  ![alt text](image-3.png)
  error
  ![alt text](image-20.png)
