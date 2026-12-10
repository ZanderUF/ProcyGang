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
- `src/model`: sample scenario, organization presets, validation
- `src/ui`: React views (dashboard, flow map, schedule, organization, setup, results)

## Not built yet

Real-time collaboration, sign-in (Okta), and import of past project data.
