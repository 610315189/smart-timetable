# Smart Timetable · smart-timetable

A WeChat Mini Program for class reminders, free-classroom lookup and smart timetable import.

## Features

- **Today** — daily class timeline with chime + vibration reminders before class starts
- **Timetable** — weekly grid view with odd/even week support, tap a course to edit
- **Free classrooms** — pick a weekday and section range to see which rooms are free
- **Settings** — daily schedule, reminder toggles, sync courses to the phone calendar
- **Import** — xlsx / xls / csv / txt / image / pasted text, local rule parser first, LLM fallback

## Tech stack

- Native WeChat Mini Program (no npm build step; third-party libs are vendored as single files)
- WorkBuddy Cloud Service (PostgreSQL + row level security)
- SheetJS 0.18.5 full build for spreadsheet parsing
- `packageImport` sub-package for the import flow to keep the main package small

## Quick start

```bash
git clone https://gitee.com/lu-mingbo/smart-timetable.git
```

1. Open the project in WeChat DevTools (select the repo root)
2. Fill in your own AppID in `project.config.json`
3. Adjust `endpoint` / `publishableKey` in `utils/public-config.js` if you use your own cloud app
4. Required tables: `courses`, `classrooms`, `profiles`, `import_records` — each with
   `owner_id TEXT NOT NULL DEFAULT auth.uid()` and an RLS policy

## Import pipeline

```text
file → type sniffing → decode (UTF-8 → declared charset → GBK fallback)
     → local rule parser  ├─ success → preview
                          └─ failure → LLM (JSON output) → preview
                                              ↓
                                    confirm → bulk insert into courses
```

The local parser handles the common academic grid: weekdays in the header row, sections in the
left column, cells formatted as `course◇weeks(sections)◇room◇teacher`. It is a pure function and
never calls the network.

## Development notes

1. Do not introduce npm dependencies — there is no "build npm" step in this project.
2. Respect sub-package boundaries: the main package must not require sub-package files.
3. `utils/timetable.js` must re-export all constants from `defaults.js`; a missing export makes
   pages throw `undefined[0]`, which surfaces misleadingly as "import failed".
4. Keep the local-parser-first order; never swap it for LLM-first.
5. Run the regression scripts in `../tools/` (`audit-exports.js`, `sim-pages.js`, `sim-import.js`,
   `verify-structure.py`) before committing.

## License

MIT
