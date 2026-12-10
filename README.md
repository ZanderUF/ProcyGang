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

Then open http://localhost:5173. Everything runs in the browser; scenarios are
saved in the browser's local storage.

## Other commands

- `npm test`: unit tests for the simulation engine, model and view logic
- `npm run typecheck`: TypeScript check
- `npm run build`: production build into `dist/`

## Layout

- `src/engine`: deterministic, seeded simulation, scoring and batch statistics (no browser APIs)
- `src/model`: sample scenario, organization presets, validation, the input catalog (`inputs.ts`: every editable
  input with its type, tier, default and place), the sensitivity ranking, and the text form of a process with its
  Mermaid export
- `src/ui`: React views and the app store (`store.ts`: scenarios, undo, the open view, selection, `focusInput`)
  - `shell`: top bar, sidebar, light and dark theme
  - `dashboard`, `run` (flow map), `schedule`, `org` (organization), `setup`: one folder per view
  - `results`: batch results, comparison of variants, setup differences
  - `sensitivity`: "What matters most" (ranking of inputs) and the impact marks on inputs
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
