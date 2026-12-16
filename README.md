# Invigiflow V2

## Start on a Mac with Apple Silicon

1. Extract the entire ZIP into a writable folder.
2. Double-click **Start Invigiflow.command**. Keep its Terminal window open. The app opens in your browser automatically.
3. Choose **Create account** on first use, then sign in with the same email and password. Each extracted copy has its own account database.
4. To stop the server, press Control-C in Terminal. To reopen the same records, use the launcher in the same folder.

The ZIP includes Node.js 24.24.0 for macOS arm64, its license, the app dependencies and `backend/.env`. Signup, login and scheduling work offline. No npm installation is needed.

**Private package** — The file named Private contains the original email credentials in `backend/.env`. Keep that ZIP and its extracted folder private. The standard ZIP leaves email settings blank and can be shared before use. Both copies generate their own signing secret on first launch.

### Login troubleshooting

Use the address printed by the launcher, usually [http://127.0.0.1:5398/](http://127.0.0.1:5398/). A different port may be printed if another copy is running. Opening the HTML files through a static preview server can return HTML for API calls. Use the launcher to start the app and its login API together. The original V1 folder also has a login page pointing to a different server.

If the launcher lost its executable permissions during extraction, open Terminal in the extracted folder and run the following.

```sh
chmod +x runtime/bin/node "Start Invigiflow.command"
./"Start Invigiflow.command"
```

### Other platforms

The included runtime is specific to Apple Silicon. On another platform with Node.js 20 or newer installed, run `node backend/server.js` in the project directory. To rebuild the dependencies from the lock file, run `npm ci` inside `backend`.

## Try the sample week

Use a fresh account for this walkthrough. Importing an availability CSV replaces the current school class list.

1. In **Teacher Database → Upload**, choose `examples/teachers.csv`, preview and save.
2. Create an exam week from **14 to 18 December 2026**. Choose any name.
3. In **Timetable**, add two periods to Monday. Keep the initial 08:00–08:50 and 08:50–09:40 times. Use **Copy day** to select all other weekdays. Check **Align blocks with lesson periods** and save.
4. In **Availability**, import `examples/availability.csv` and leave both year groups selected.
5. In **Exam sessions**, import `examples/exams.csv`. Review the blocks and generate allocations. One Monday morning duty should be unfilled.
6. Use the stage list to return to **Availability**. Uncheck Y12 to cancel those classes. Return to **Review exams** and regenerate. All duties should now have cover.
7. Confirm the schedule. Choose **Edit allocations**, remove a teacher, and reload. The change is saved and the week is a draft again. Add an eligible teacher and confirm again. Open the week from the dashboard to see the saved schedule.

## Timetables and availability

- The teacher roster, repeating timetable and imported class list are shared by the exam weeks in one account. A different account has its own data. Time off, teacher overrides, cancelled year groups, starting cycle week and block alignment are specific to each exam week.
- Use **School Timetable** on the dashboard to update the schedule. Add cycle weeks for rotations up to 26 weeks. The selected starting cycle week contains the first exam-week date. The cycle advances on Mondays. Use unique day codes. The seventh lesson on day WB has code `7(WB)`.
- Copying a day replaces the destination lessons and keeps its day code. Copying a period inserts it in time order or replaces one overlapping lesson. A copy that would overwrite multiple lessons is rejected.
- Save the timetable before leaving for the dashboard. Moving between stages using the stage links saves changes to the timetable, settings and exam review. Use **Add Exam** to commit a manual entry.
- Availability CSVs use `Class code,year group,teacher email,period codes`. Use UTF-8 and quote fields containing commas. The app expands grouped codes such as `1(TA,THA,TB,THB) 2(WA)`. Emails match without regard to case. Check warnings for missing teachers or periods.
- Imported lessons represent unavailable time. A replacement CSV resets class selections across the account. It preserves manual time off and force-available settings. Uncheck a year or expand it to release individual period codes. Other running classes still block the teacher.
- Forcing availability overrides classes and manual time off. It cannot bypass overlapping assignments or the external exam subject restriction.
- Aligned blocks split at every lesson start and end within an exam. Breaks remain covered. Without matching periods or when alignment is off, exams over 90 minutes split into hourly blocks. Each block needs one teacher per 30 students, rounded up. Generation considers workload and prefers at least one teacher with two years of experience where possible.
- Enter same-day exams in school local time. The selected UTC offset is fixed. Overlapping assignments are checked across saved weeks, including drafts. Adjacent duties are allowed. Changes that invalidate assignments require confirmation. Regenerating replaces manual edits.
- Use the final schedule to print by exam or teacher. Email preview generates individual messages locally without sending them.

## Local storage and tests

The loopback server uses one Node process and writes account and schedule JSON files under `backend/data`. Keep this directory private and back it up between uses. The server creates a local signing secret on first run. No saved local accounts or signing secrets are included. Signup is local with no email verification. Password reset requires `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER` and `EMAIL_PASS` in `backend/.env`. The app also accepts `PORT`, `DATA_DIR` and `JWT_SECRET`.

Run `./runtime/bin/node --test tests/*.test.js` from the project root on Apple Silicon, or `npm test` from `backend` with system Node.js installed, for the scheduling and HTTP tests. For the optional browser test, install Python Playwright with Chromium and run the following from the project root in two terminals. Use a separate data directory because the browser test creates an account and sample records.

```sh
DATA_DIR="$(mktemp -d)" PORT=5397 node backend/server.js
```

```sh
python3 tests/browser.py
```
