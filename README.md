# ProcyGang

A prototype for trying out how engineering work is organized. You set up a
project (deliverables, process stages, people, organization structure), replay
one simulated run on a flow map, and run Monte Carlo batches to compare
structures such as a product team, a functional hierarchy, a matrix or a hybrid.

Requirements and scope: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).

## Run it

Needs Node 22 or newer.

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:5173. Everything runs in the browser; see
"Saving your work" below for where your work is kept.

## Saving your work

There are three ways, from the lightest to the most durable. The last two are in the Project menu in the top bar.

- **Autosave in the browser.** Every edit is saved in this browser as you make it, with the score of each variant's
  last batch. Reloading the page loses nothing. It stays in this one browser on this one computer, and clearing the
  browser's site data removes it.
- **Save points** ("Save point now", "Save points…"). A save point is a named copy of a whole project (all its
  variants, which one was open, and their batch results) kept in this browser. Make one before trying something. From
  the list you can restore one, open it as a copy beside your work, rename or delete it, and see which settings
  changed since. Restoring first makes an automatic save point of what you have, so it can be undone. Automatic save
  points are also made before a project is replaced from a file, before "Reset to sample" and before a variant is
  deleted; the newest 10 per project are kept. Named ones stay until you delete them.
- **Project files** ("Save project to file", Ctrl+S or Cmd+S; "Open project file", or drop a file on the window). A
  project file (`.procygang.json`) holds one project: every variant, which one was open and, unless you turn "Put
  scores in project files" off, each variant's last batch result and ranking of inputs, so scores show without running
  again. Use it to back up, to move work to another browser or computer, or to send it to someone. Opening a file
  shows what is in it first; you then open it as a new project (nothing is replaced) or replace the project you have
  (a save point is made first). The top bar says whether the project has changed since it was last saved to or opened
  from a file.

What is not in a save point or a project file: the single runs of a batch (only the summary is kept, so a batch has
to be run again before a single run can be opened), the undo history, and view settings such as the theme. Keep
scenario content abstract: a project file is plain JSON that anyone you send it to can read.

Setup › Import / export still copies one variant as JSON and exports the flow as a Mermaid flowchart. A single-variant
JSON file can also be opened with "Open project file".

## Other commands

- `npm test`: unit tests for the simulation engine, model and view logic
- `npm run typecheck`: TypeScript check
- `npm run build`: production build into `dist/`

## Layout

- `src/engine`: deterministic, seeded simulation, scoring and batch statistics (no browser APIs)
- `src/model`: sample scenario, organization presets, validation, the input catalog (`inputs.ts`: every editable
  input with its type, tier, default and place), the sensitivity ranking, the text form of a process with its
  Mermaid export, and the project file format (`projectFile.ts`)
- `src/ui`: React views and the app store (`store.ts`: scenarios, undo, the open view, selection, `focusInput`)
  - `shell`: top bar, sidebar, light and dark theme
  - `dashboard`, `run` (flow map), `schedule`, `org` (organization), `setup`: one folder per view
  - `results`: batch results, comparison of variants, setup differences
  - `sensitivity`: "What matters most" (ranking of inputs) and the impact marks on inputs
  - `saves`: the Project menu, project files, save points (kept in IndexedDB) and the "saved to a file" indicator
  - `components`: shared fields; `InputField` draws any input of the catalog, `Inputs.tsx` connects editors to it

## Finding your way around the inputs

- Each editor shows the few inputs most people change. The rest are behind "More settings"; "Show all settings"
  opens every one of them.
- A dot and "changed" mark an input that differs from its default, with Reset beside it. "Only changed" hides the rest.
- "What matters most" on the Dashboard ranks the inputs by how much they move the score. Ranked inputs then carry
  "High impact · #n" (a triangle on stages, people and table rows). After an edit the marks are dimmed until you rank again.
- "Setup differences" (Flow map, under Compare variants) lists what differs between two variants and can copy a value across.
- "Edit" in either list, and every problem under Checks, opens the input itself: the right section, stage or person,
  with the field focused.

## Not built yet

Real-time collaboration, sign-in (Okta), and import of past project data.
