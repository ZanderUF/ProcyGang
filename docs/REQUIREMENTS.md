# ProcyGang — Base Requirements (Draft 0.1)

Status: draft for discussion. Items marked **[ASSUMPTION]** are guesses made to
keep the draft moving; the open questions in section 9 list the ones that most
change the design.

## 1. Purpose

ProcyGang is a collaborative, web-based simulation game for visualizing and
experimenting with how engineering work gets done. Players build a team, define
a process, and run projects through it to see how different team configurations
and process flows affect schedule, cost, quality, and rework.

It covers two kinds of deliverable:

- **Physical** — hardware that has lead times, builds, test articles, and
  expensive rework (boards, mechanical parts, assemblies).
- **Digital** — code, reports, specifications, and requirements, where
  iteration is cheap but review and integration still gate progress.

Projects range from short (days to weeks) to long (multi-year programs).

**[ASSUMPTION]** "Personal configurations" in the original brief means
*personnel/team* configurations: who is on the team, in what roles, with what
skills and availability.

**[ASSUMPTION]** This is a *sandbox simulation* for testing ideas, not a tracker
for live project work. It can be seeded from real data later, but it does not
replace Jira, a PLM system, or a scheduling tool.

## 2. Goals and non-goals

Goals

- G1. Make a process visible: anyone can see where work is, where it queues,
  and why it is late.
- G2. Make team and process changes cheap to try: change a configuration, rerun,
  compare.
- G3. Let several people build and run a scenario together in real time.
- G4. Model hardware and digital work in the same project, including the
  dependencies between them.

Non-goals (for the base release)

- N1. Managing real work, real assignments, or real budgets.
- N2. Detailed engineering content (no CAD, no code execution, no document
  authoring). Deliverables are abstract work items.
- N3. Predicting real schedules with stated accuracy. Outputs are comparative.

## 3. Users

| Role | What they do |
|---|---|
| Scenario author | Defines projects, deliverables, process flow, and team. |
| Player / participant | Joins a session, makes decisions during a run (staffing, priorities, gate calls). |
| Facilitator | Starts, pauses, and steers a shared session; controls simulation speed. |
| Observer | Read-only view of a session and its results. |
| Org admin | Manages users, groups, and access (via Okta once deployed). |

## 4. Core concepts

| Concept | Description |
|---|---|
| **Workspace** | An organization's container for scenarios, templates, and members. |
| **Scenario** | A project definition + a process + a team + starting conditions. The unit that gets run, copied, and compared. |
| **Project** | A set of deliverables with dependencies, a target date, and a budget. |
| **Deliverable** | A work product. Has a type (hardware, code, report, specification, requirements, …), size, and type-specific behavior. |
| **Process flow** | A directed graph of stages (design, review, build, test, release, …) with gates, entry/exit criteria, and rework loops. |
| **Person** | A team member with role, skills, skill levels, capacity, and cost. |
| **Team configuration** | A set of people plus how they are organized (functional, cross-functional, shared across projects). |
| **Resource** | A non-person constraint: lab, test rig, fabrication vendor, compute. |
| **Event** | Something that perturbs a run: requirement change, part shortage, failed test, attrition. |
| **Run** | One execution of a scenario, producing a timeline and metrics. |
| **Experiment** | A set of runs of scenario variants, compared side by side. |

## 5. Functional requirements

Priority: **M** = must have for the first usable release, **S** = should,
**C** = could / later.

### 5.1 Scenario authoring

| ID | Requirement | Pri |
|---|---|---|
| FR-A1 | Create, edit, duplicate, and delete scenarios within a workspace. | M |
| FR-A2 | Define deliverables with type, size/effort, required skills, and dependencies on other deliverables. | M |
| FR-A3 | Build a process flow visually as a graph of stages and gates, including rework loops. | M |
| FR-A4 | Assign a process flow per deliverable type, so hardware and digital items can follow different flows in one project. | M |
| FR-A5 | Define people with role, skills, skill level, capacity (hours/week), and cost. | M |
| FR-A6 | Define non-person resources with capacity and lead time. | S |
| FR-A7 | Provide starter templates: process flows (stage-gate, agile/iterative, V-model, hybrid) and deliverable types. | S |
| FR-A8 | Define custom deliverable types and custom stage types. | S |
| FR-A9 | Import and export a scenario as a file (JSON). | S |
| FR-A10 | Version a scenario so a variant can be traced back to what it was derived from. | S |

### 5.2 Deliverable behavior

| ID | Requirement | Pri |
|---|---|---|
| FR-D1 | Hardware deliverables support lead time (wait with no effort consumed), build quantity, and per-iteration material cost. | M |
| FR-D2 | Digital deliverables support cheap iteration: rework costs effort but no lead time or material. | M |
| FR-D3 | Each stage can have a defect/escape probability; defects found later cost more to fix than defects found early. | M |
| FR-D4 | Requirements and specification deliverables can be upstream of others, so a change to one triggers rework downstream. | S |
| FR-D5 | Cross-type dependencies, e.g. firmware blocked until a board revision arrives. | M |

### 5.3 Simulation

| ID | Requirement | Pri |
|---|---|---|
| FR-S1 | Run a scenario forward in simulated time with play, pause, step, and speed control. | M |
| FR-S2 | Assign work to people according to skill match, capacity, and a selectable assignment policy. | M |
| FR-S3 | Model queues and blocking: work waits for a person, a resource, a dependency, or a gate. | M |
| FR-S4 | Runs are reproducible: same scenario + same random seed = same result. | M |
| FR-S5 | Inject events during a run, both scripted in the scenario and triggered live by a facilitator. | S |
| FR-S6 | Allow player decisions during a run (reprioritize, reassign, add/remove staff, pass or fail a gate). | S |
| FR-S7 | Model multitasking and context-switching cost when a person is split across items. | S |
| FR-S8 | Batch mode: run a scenario many times with different seeds and report the distribution of outcomes. | S |
| FR-S9 | Model several concurrent projects competing for the same people and resources. | C |

### 5.4 Visualization

| ID | Requirement | Pri |
|---|---|---|
| FR-V1 | Process view: the flow graph with work items moving through it, showing queue size at each stage. | M |
| FR-V2 | Team view: each person's current work, load, and idle/blocked state. | M |
| FR-V3 | Timeline view: planned vs. actual per deliverable (Gantt-like), including rework. | M |
| FR-V4 | Live metrics: elapsed time, cost, work in progress, throughput, cycle time, rework fraction, utilization. | M |
| FR-V5 | Bottleneck highlighting: surface the stage, person, or resource with the longest queue or wait. | S |
| FR-V6 | Scrub back through a finished run and replay it. | S |
| FR-V7 | Explain a delay: for a late item, show the chain of waits that caused it. | C |

### 5.5 Experiments and comparison

| ID | Requirement | Pri |
|---|---|---|
| FR-E1 | Create a variant of a scenario that changes team, process, or both, keeping the project fixed. | M |
| FR-E2 | Compare two or more runs side by side on the FR-V4 metrics. | M |
| FR-E3 | Show what differs between two scenario variants. | S |
| FR-E4 | Export run results (CSV/JSON) and a shareable summary report. | S |

### 5.6 Real-time collaboration

| ID | Requirement | Pri |
|---|---|---|
| FR-C1 | Multiple users edit the same scenario at the same time, with changes appearing for everyone without a reload. | M |
| FR-C2 | Presence: show who is in the session and what each person is looking at or has selected. | M |
| FR-C3 | Concurrent edits never lose data; conflicting edits to the same field resolve predictably. | M |
| FR-C4 | A shared run: all participants see the same simulation state at the same simulated time. | M |
| FR-C5 | Session roles (facilitator, player, observer) control who can edit and who can drive the run. | M |
| FR-C6 | Invite others to a scenario by link, subject to workspace access. | M |
| FR-C7 | Comments or annotations pinned to stages, people, or deliverables. | S |
| FR-C8 | Per-user undo/redo that does not revert other users' edits. | S |
| FR-C9 | A user who briefly disconnects rejoins and catches up automatically. | M |
| FR-C10 | Activity history: who changed what, and when. | S |

### 5.7 Identity and access

| ID | Requirement | Pri |
|---|---|---|
| FR-I1 | Authentication goes through a standard OpenID Connect layer from day one, so Okta can be switched on without rework. | M |
| FR-I2 | Okta SSO via OIDC (SAML if the organization requires it). | S |
| FR-I3 | Map Okta groups to workspace roles. | S |
| FR-I4 | Provision and deprovision users from Okta (SCIM). | C |
| FR-I5 | Role-based access at workspace and scenario level (owner, editor, viewer). | M |
| FR-I6 | A local/dev sign-in for development and demos before Okta is connected. | M |

## 6. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-1 | Runs in current Chrome, Edge, Firefox, and Safari on desktop with no install. Tablet is usable for viewing; phone is out of scope. |
| NFR-2 | Edits by one user appear for others within about 200 ms on a normal connection. |
| NFR-3 | A session supports at least 10 concurrent editors **[ASSUMPTION]**; target to be confirmed. |
| NFR-4 | A scenario of 500 deliverables, 50 people, and 30 stages animates smoothly and simulates a multi-year project in seconds when run headless **[ASSUMPTION]** on sizes. |
| NFR-5 | The simulation engine is deterministic and runs without the UI, so it can be unit-tested and batch-run. |
| NFR-6 | All traffic is encrypted in transit; data is encrypted at rest; workspaces are isolated from each other. |
| NFR-7 | Scenario edits are persisted continuously; a browser crash loses no more than a few seconds of work. |
| NFR-8 | Keyboard-navigable, and no information is carried by color alone (WCAG 2.1 AA as the target). |
| NFR-9 | Deployable as containers to a mainstream cloud or to an internal cluster. |
| NFR-10 | Audit log of sign-ins and access changes, retained per organization policy. |

## 7. Platform: web or desktop?

**Recommendation: build it as a web application.**

| Factor | Web app | Desktop app |
|---|---|---|
| Real-time collaboration | Needs a server either way; browser connects directly. | Still needs the same server, plus an app to ship. |
| Okta SSO | Standard OIDC redirect flow; the common, well-trodden case. | Works, but needs a system-browser login flow and token storage per OS. |
| Rollout and updates | A URL; everyone is on the same version. | Installers, signing, IT approval, version drift between collaborators. |
| Performance | Sufficient for this kind of 2D visualization and simulation. | More headroom, not needed at the sizes in NFR-4. |
| Offline use | Limited. | Good. |

The requirement that settles it is real-time collaboration. That needs a shared
server regardless of client, so a desktop client adds packaging and update cost
without removing any backend work. Version drift between collaborators is a
real hazard for a shared deterministic simulation.

If offline use or an installed app becomes important later, the same web client
can be wrapped (Tauri or Electron) or made installable as a PWA. Keeping the
simulation engine a UI-independent library (NFR-5) keeps that option open.

## 8. Suggested build order

Technology choices are deliberately left out of this document; they belong in
an architecture decision once the open questions are answered.

| Phase | Outcome | Covers |
|---|---|---|
| 0. Engine spike | Headless, deterministic simulation of one project with one process and one team; results as data. | FR-S1–S4, FR-D1–D3, D5, NFR-5 |
| 1. Single-player | Author a scenario in the browser, run it, watch the three views, compare two runs. | FR-A1–A5, FR-V1–V4, FR-E1–E2, FR-I6 |
| 2. Multiplayer | Shared editing, presence, shared run, session roles, reconnect. | FR-C1–C6, C9, FR-I1, I5 |
| 3. Depth | Events, live player decisions, templates, batch runs, bottleneck highlighting, replay. | FR-S5–S8, FR-A6–A10, FR-V5–V6 |
| 4. Enterprise | Okta SSO, group mapping, audit, hardening, deployment. | FR-I2–I4, NFR-6, NFR-9–10 |

Collaboration is phase 2 rather than phase 1 only for sequencing. The data
model and state handling in phase 1 must be designed for shared editing from
the start, because retrofitting it is expensive.

## 9. Open questions

1. **Sandbox or live data?** Is this purely a what-if simulator, or should it
   eventually read real project data (issue tracker, PLM, schedules) to seed
   scenarios?
2. **How much "game"?** Is the value in *watching* a configuration play out, or
   in *playing* — making decisions under pressure, with scoring, objectives, or
   competition between teams?
3. **"Personal configurations"** — confirm this means personnel/team makeup. If
   it also means per-user settings or individual working styles, that adds
   requirements.
4. **Who are the first users, and how many?** A handful of engineers testing
   ideas, or facilitated workshops with 20+ people? This sets NFR-3.
5. **Fidelity.** Is a simple model (effort, skills, queues, rework
   probabilities) enough, or do specific effects need to be modelled (learning
   curves, communication overhead, vendor variability, review quality)?
6. **Time model.** Should a run be watched in accelerated real time, played in
   turns (e.g. one week per turn with decisions between), or both?
7. **Calibration.** Will there be real historical data to tune the model
   against, or are relative comparisons enough?
8. **Hosting and data sensitivity.** Public cloud, or inside a corporate
   network? Any export-control or customer-data constraints on scenario content?
9. **Multiple organizations.** One company's internal tool, or multi-tenant?
