# ProcyGang — Base Requirements (Draft 0.7)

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

"Personnel configuration" means how the engineering work is organized:
product-based teams, a functional hierarchy, a matrix, or a hybrid, along with
who is in it, in what roles, with what skills and availability. Comparing these
structures on the same project is a primary use.

**What "game" means here.** Playing is *configuring*: the player sets up
processes, rules, and personnel organization, then lets the simulation play out
in accelerated time and is scored on the outcome. The game feel comes from deep
customization and rules, and from a rich visual presentation of the run, in the
manner of management and strategy games. It does not come from reflexes or
from making decisions under time pressure during a run.

**Variance is central.** Human work is unpredictable, so durations, defects, and
lead times are drawn from distributions, and a configuration is judged over many
runs (Monte Carlo), not one.

**Informed by real projects (later).** The intent is for the simulator to read
data from past or related projects to set its inputs and check its outputs.
How that import works is deferred and needs approval before it is built
(section 5.9). Until then, inputs are entered by hand or come from templates. It
remains a tool for deciding how to run future work: it does not track or manage
live work, and it does not replace Jira, a PLM system, or a scheduling tool.

## 2. Goals and non-goals

Goals

- G1. Make a process visible: anyone can see where work is, where it queues,
  and why it is late.
- G2. Make team and process changes cheap to try: change a configuration, rerun,
  compare.
- G3. Let several people build and run a scenario together in real time.
- G5. Score outcomes, so configurations can be ranked against stated objectives.
- G6. Report outcomes as distributions with confidence levels, not single numbers.
- G7. Use past and related project data to ground the model, so comparisons
  inform real decisions about future projects.
- G4. Model hardware and digital work in the same project, including the
  dependencies between them.

Non-goals (for the base release)

- N1. Managing real work, real assignments, or real budgets.
- N2. Detailed engineering content (no CAD, no code execution, no document
  authoring). Deliverables are abstract work items.
- N3. Guaranteed schedule prediction. Outputs are primarily comparative;
  calibration against past projects (section 5.9) shows how far to trust them.
- N4. Writing anything back to source systems. Data flows in only.

## 3. Users

| Role | What they do |
|---|---|
| Scenario author | Defines projects, deliverables, process flow, and team. |
| Player / participant | Joins a session, proposes and edits configurations, launches runs. |
| Facilitator | Starts, pauses, and steers a shared session; controls simulation speed. Optional at the initial team size. |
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
| **Organization structure** | How people are grouped and who directs their work: product team, functional hierarchy, matrix, or hybrid. |
| **Team configuration** | A set of people plus the organization structure they sit in. |
| **Milestone** | A named point in a project (first prototype, design freeze, release) reached when chosen deliverables hit a chosen stage. |
| **Resource** | A non-person constraint: lab, test rig, fabrication vendor, compute. |
| **Event** | Something that perturbs a run: requirement change, part shortage, failed test, attrition. |
| **Reference project** | An imported record of a past or related project: what was delivered, by whom, how long each step took, and what was reworked. |
| **Calibration** | Fitting model inputs (durations, defect rates, lead times, organization effects) to reference projects. |
| **Rule** | A configurable policy that governs how work moves: assignment policy, work-in-progress limit, gate criteria, review requirement, escalation. |
| **Run** | One execution of a scenario with one random seed, producing a timeline and metrics. |
| **Batch** | Many runs of the same scenario with different seeds (Monte Carlo), producing outcome distributions. |
| **Scorecard** | Weighted objectives that turn a run's or batch's metrics into a score. |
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
| FR-A11 | Configure rules per process, stage, or team: assignment policy, work-in-progress limits, gate pass criteria, required reviewers, and what happens on failure. | M |
| FR-A12 | Define the organization structure as groups, reporting lines, and membership, starting from a preset: product-based team, functional hierarchy, matrix, or hybrid. | M |
| FR-A14 | Define milestones on a project. "First prototype" exists by default on any project with a hardware deliverable. | M |
| FR-A13 | Every tunable value is visible and editable in the UI with a sensible default, so a scenario runs before it is fully customized. | M |
| FR-A15 | Inputs come in two tiers: the few most people change are shown, the rest sit behind "More settings". An input that differs from its default is marked as changed and can be reset; a view can be narrowed to the changed inputs only. | M |
| FR-A16 | Each kind of input has its own field: chance, share, duration, effort, money, count, factor, distribution, choice. Units and limits are part of the field. | M |
| FR-A17 | A process can also be edited as text, one stage per line, and exported as a Mermaid flowchart. | S |
| FR-A18 | From any list that names an input (validation problems, sensitivity ranking, setup differences), one action opens that input in its editor with the right stage, person, or row selected. | S |
| FR-A19 | Save a project (every variant of one scenario family, which variant is open and, optionally, each variant's last batch summary and input ranking) to one JSON file, and open such a file. The file states its format and version: a file of a newer version is refused with a plain message, an older one is migrated. Results carry the fingerprints of the variant they were made for, so out-of-date results are marked after opening. A single-scenario export (FR-A9) opens as a project of one variant. | S |
| FR-A20 | Opening a project file never overwrites silently. The contents are shown first (project name, date saved, variants with structure and score, whether the same project is already open). The user then opens it as a new project, with ids changed so nothing is replaced and the links between variants kept, or replaces the project that is open, which first makes an automatic save point. A file that cannot be read gets the reasons in plain words and changes nothing. | S |
| FR-A21 | Show, per project, whether it has changed since it was last saved to or opened from a file. Work in progress is also saved in the browser as it is edited, so no warning is needed on leaving the page. | S |
| FR-A22 | Save points: named, dated copies of a whole project kept in the browser. From the list, newest first: restore one, open it as a copy, rename it, delete it (after confirmation), and see which settings changed since, variant by variant. Restoring first makes an automatic save point, so it can be undone. | S |
| FR-A23 | Automatic save points are made before a restore, before a project is replaced from a file, before a reset to the sample and before a variant is deleted. The newest 10 automatic ones per project are kept; named ones are removed only by the user. Storage used is shown, and a full storage is reported without losing the save point for the session. | S |

### 5.1a Organization structure effects

The structure must change outcomes, or comparing structures is meaningless.
The simple model uses four effects, each with a tunable strength.

| ID | Requirement | Pri |
|---|---|---|
| FR-O1 | Hand-off cost: work crossing a group boundary incurs a delay and a chance of information loss (added defect probability). Product teams have few boundaries; functional hierarchies have many. | M |
| FR-O2 | Decision path: gate and approval time depends on how many reporting levels the decision must climb. | M |
| FR-O3 | Split direction: a person reporting to more than one lead (matrix) divides capacity between them and pays a context-switching cost. | M |
| FR-O4 | Specialist pooling: a functional group can share scarce specialists across projects (higher utilization, longer queues); a product team holds them dedicated (lower utilization, shorter queues). | M |
| FR-O5 | Swap the organization structure on a scenario while keeping the same people, project, and process, to isolate its effect. | M |
| FR-O6 | Organization view: the structure drawn as a chart, with load and queueing shown per group. | S |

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
| FR-S1 | Run a scenario forward in accelerated simulated time with play, pause, step, and speed control. | M |
| FR-S2 | Assign work to people according to skill match, capacity, and a selectable assignment policy. | M |
| FR-S3 | Model queues and blocking: work waits for a person, a resource, a dependency, or a gate. | M |
| FR-S4 | Runs are reproducible: same scenario + same random seed = same result. | M |
| FR-S5 | Events (requirement change, part shortage, attrition) occur during a run, either scripted at a set time or random with a configured probability. | S |
| FR-S6 | Allow player decisions during a run (reprioritize, reassign, add/remove staff, pass or fail a gate). | C |
| FR-S7 | Model multitasking and context-switching cost when a person is split across items. | S |
| FR-S8 | Monte Carlo batch: run a scenario N times with different seeds, headless, and report the distribution of every outcome metric. | M |
| FR-S10 | Task duration, defect occurrence, and lead time are drawn from configurable distributions (at minimum: fixed, triangular/three-point, lognormal). | M |
| FR-S11 | Per-person variability: a person's speed and error rate vary around their skill level, with the spread configurable. | M |
| FR-S12 | A batch shows progress while running and can be cancelled. | S |
| FR-S13 | Any single run from a batch (e.g. the worst, the median) can be opened and replayed visually. | S |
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
| FR-V8 | Distribution view for a batch: histogram and percentiles (P10/P50/P80/P90) for duration, cost, and rework. | M |
| FR-V9 | Probability of meeting the scenario's target date and budget. | M |
| FR-V10 | Sensitivity view: rank the inputs by how much a small change in each moves the score ("What matters most"), and mark the high-impact inputs where they are edited. A ranking made before the last edit is shown as out of date. | S |
| FR-V11 | Dashboard: score, objectives, what matters most, comparison of variants, time and team summaries, and validation checks on one page. | M |
| FR-V12 | Schedule view: deliverables and people on a calendar of working days for one run. | S |
| FR-V13 | Navigation by a sidebar of views and scenarios that collapses to icons; light and dark themes. | S |
| FR-V7 | Explain a delay: for a late item, show the chain of waits that caused it. | C |

### 5.5 Experiments and comparison

| ID | Requirement | Pri |
|---|---|---|
| FR-E1 | Create a variant of a scenario that changes team, process, or both, keeping the project fixed. | M |
| FR-E2 | Compare two or more runs or batches side by side on the FR-V4 metrics, overlaying their distributions. | M |
| FR-E3 | Show what differs between two scenario variants ("Setup differences"): by area, with a way to the editor and a way to copy a value across; all variants side by side when there are three or more. | S |
| FR-E4 | Export run results (CSV/JSON) and a shareable summary report. | S |

### 5.6 Scoring

| ID | Requirement | Pri |
|---|---|---|
| FR-G1 | Each scenario has a scorecard: objectives with targets and weights. Default objectives: time to first prototype, finish date, cost, quality (escaped defects), and team overload. | M |
| FR-G7 | Time to any milestone can be used as an objective and is reported as a distribution in batches. | M |
| FR-G2 | A run or batch produces a score with its breakdown by objective, so it is clear why one configuration beat another. | M |
| FR-G3 | Batch scores account for risk, e.g. scoring on the P80 outcome rather than the average, selectable per scorecard. | M |
| FR-G4 | Ranked table of all variants of a scenario by score. | S |
| FR-G5 | Scenario constraints (maximum headcount, budget cap) that a configuration must satisfy to be scored. | S |
| FR-G6 | Challenge scenarios: a fixed project and constraints published for others to beat. | C |

### 5.7 Real-time collaboration

| ID | Requirement | Pri |
|---|---|---|
| FR-C1 | Multiple users edit the same scenario at the same time, with changes appearing for everyone without a reload. | M |
| FR-C2 | Presence: show who is in the session and what each person is looking at or has selected. | M |
| FR-C3 | Concurrent edits never lose data; conflicting edits to the same field resolve predictably. | M |
| FR-C4 | A shared run: all participants see the same simulation state at the same simulated time, and the same batch results. | M |
| FR-C5 | Session roles (facilitator, player, observer) control who can edit and who can drive the run. | M |
| FR-C6 | Invite others to a scenario by link, subject to workspace access. | M |
| FR-C7 | Comments or annotations pinned to stages, people, or deliverables. | S |
| FR-C8 | Per-user undo/redo that does not revert other users' edits. | S |
| FR-C9 | A user who briefly disconnects rejoins and catches up automatically. | M |
| FR-C10 | Activity history: who changed what, and when. | S |

### 5.8 Identity and access

| ID | Requirement | Pri |
|---|---|---|
| FR-I1 | Authentication goes through a standard OpenID Connect layer from day one, so Okta can be switched on without rework. | M |
| FR-I2 | Okta SSO via OIDC (SAML if the organization requires it). | S |
| FR-I3 | Map Okta groups to workspace roles. | S |
| FR-I4 | Provision and deprovision users from Okta (SCIM). | C |
| FR-I5 | Role-based access at workspace and scenario level (owner, editor, viewer). | M |
| FR-I6 | A local/dev sign-in for development and demos before Okta is connected. | M |

### 5.9 Project data import and calibration — DEFERRED

**Status: to be determined; requires approval before any of it is built.** The
capability is wanted, but the import process, data sources, and handling of
real project records are not decided. The list below is a candidate set kept
for that later discussion, not a commitment, and nothing here is in the build
phases of section 8.

One requirement applies now so the option stays open:

| ID | Requirement | Pri |
|---|---|---|
| FR-P0 | Every model input (durations, rework rates, lead times, organization-effect strengths) is a named, replaceable value with a recorded source, so data-derived values can be supplied later without changing the engine. | M |

Candidates for later:

| ID | Requirement | Pri |
|---|---|---|
| FR-P1 | Import a reference project from a file (CSV/JSON) in a documented format: work items with type, stage history with dates, assignee role, and rework/defect records. | TBD |
| FR-P2 | Column mapping on import, so exports from common tools can be loaded without reformatting by hand. | TBD |
| FR-P3 | Validate imports and report what was missing, inconsistent, or skipped. | TBD |
| FR-P4 | Derive distributions from reference projects: duration per stage and deliverable type, rework rate per stage, vendor lead time. Show sample size next to each. | TBD |
| FR-P5 | Apply derived distributions to a scenario as defaults; any value can be overridden, and the UI shows whether a value came from data, a template, or a manual entry. | TBD |
| FR-P6 | Generate a starting scenario (deliverables, process flow, team shape) from a reference project. | TBD |
| FR-P7 | Back-test: simulate a reference project with its actual configuration and show the actual outcome against the simulated distribution. | TBD |
| FR-P8 | Anonymize on import: replace people's names with roles and optionally strip item titles, keeping only type, size, and timing. On by default. | TBD |
| FR-P9 | Direct connectors to source systems (issue tracker, PLM, scheduling tool), read-only. | TBD |
| FR-P10 | Combine several reference projects, with filters (by product line, team, date range), to form a calibration set. | TBD |
| FR-P11 | Estimate organization-effect strengths (FR-O1–O4) from reference projects run under different structures, where enough data exists. | TBD |

## 6. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-1 | Runs in current Chrome, Edge, Firefox, and Safari on desktop with no install. Tablet is usable for viewing; phone is out of scope. |
| NFR-2 | Edits by one user appear for others within about 200 ms on a normal connection. |
| NFR-3 | A session supports at least 10 concurrent editors. Initial use is a handful of engineers, so this leaves headroom. |
| NFR-4 | A scenario of 500 deliverables, 50 people, and 30 stages animates smoothly and simulates a multi-year project in seconds when run headless **[ASSUMPTION]** on sizes. |
| NFR-5 | The simulation engine is deterministic and runs without the UI, so it can be unit-tested and batch-run. |
| NFR-6 | All traffic is encrypted in transit; data is encrypted at rest; workspaces are isolated from each other. |
| NFR-7 | Scenario edits are persisted continuously; a browser crash loses no more than a few seconds of work. |
| NFR-8 | Keyboard-navigable, and no information is carried by color alone (WCAG 2.1 AA as the target). |
| NFR-9 | Deployable as containers to a mainstream cloud or to an internal cluster. |
| NFR-11 | A 1,000-run batch of the NFR-4 scenario completes in about a minute **[ASSUMPTION]**. |
| NFR-12 | Scenario content is abstract (roles, effort, generic deliverable names). The application is not intended to hold export-controlled or customer-proprietary technical data, and says so to users. |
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

## 7a. Visual style (decided)

**Decided: a clean, abstract 2D "flow map"**, not an isometric world
with characters. The user approved the flow-map style; it was later extended
with layout patterns from Homarr (dashboard tiles), Dayflow Scheduler
(schedule), SingularityApp (sidebar) and Mermaid Design (process diagrams).

- Stages are stations, work items are tokens that travel between them, and
  queues pile up visibly where work waits. The reference points are the
  legibility of a transit-map puzzle game and the at-a-glance bottleneck
  reading of a factory-building game.
- Hardware and digital items get distinct token shapes, so the two streams and
  where they block each other are visible without reading labels.
- People appear as a roster or org chart panel beside the flow, with load bars,
  rather than as animated figures.
- Depth comes from layered overlays (utilization, wait time, defect origin) and
  inspectable detail on every element, which is where the "incredible amount
  of customization" feel lives.

Why this over a richer, character-based look: it stays readable at 500 work
items, it needs no art pipeline, it renders well in a browser, and it keeps the
effort on the model and the rules. A more illustrated skin can be layered on
later without changing the model.

## 8. Suggested build order

Technology choices are deliberately left out of this document; they belong in
an architecture decision once the open questions are answered.

| Phase | Outcome | Covers |
|---|---|---|
| 0. Engine spike | Headless, seeded simulation of one project with one process and one team, with variance and Monte Carlo batches; results as data. | FR-S1–S4, S8, S10–S11, FR-D1–D3, D5, NFR-5 |
| 1. Single-player | Author a scenario, its rules, and its organization structure in the browser, run it, watch the views, score it, compare batches. | FR-A1–A5, A11–A14, FR-P0, FR-O1–O5, FR-V1–V4, V8–V9, FR-E1–E2, FR-G1–G3, G7, FR-I6 |
| 2. Multiplayer | Shared editing, presence, shared run, session roles, reconnect. | FR-C1–C6, C9, FR-I1, I5 |
| 3. Depth | Events, templates, ranking, bottleneck highlighting, replay of a run from a batch. | FR-S5, S7, S12–S13, FR-A6–A10, FR-V5–V6, FR-G4–G5 |
| 4. Enterprise | Okta SSO, group mapping, audit, hardening, deployment. | FR-I2–I4, NFR-6, NFR-9–10 |

Collaboration is phase 2 rather than phase 1 only for sequencing. The data
model and state handling in phase 1 must be designed for shared editing from
the start, because retrofitting it is expensive.

## 9. Decisions and open questions

Decided

| Topic | Decision |
|---|---|
| Meaning of "game" | Configure-then-run with scoring; deep customization of rules and organization; rich visualization. No real-time decision pressure. |
| Time model | Accelerated time, with Monte Carlo batches as the main way to judge a configuration. |
| Variance | Built into the model from the start to represent human involvement. |
| First users | A handful of engineers. |
| Model fidelity | Simple: effort, skills, queues, rework probabilities, distributions. |
| Data sensitivity | No explicit export-controlled information in the application. |
| Platform | Web application (section 7). |
| Personnel configuration | The organization of engineering work: product team, functional hierarchy, matrix, hybrid. |
| Real project data | Wanted: past and related project data should inform inputs. The import process is deferred and needs approval before it is built. |
| Key scoring objective | Time to first prototype, alongside finish date, cost, quality, and team overload. |
| Visual style | The flow-map style of section 7a, approved by the user; later extended with layout patterns from Homarr, Dayflow Scheduler, SingularityApp and Mermaid Design. |

Still open

1. **Visual style.** Decided: see the table above and section 7a.
2. **Hosting.** Public cloud or inside a corporate network. To be determined;
   NFR-9 keeps both possible.
3. **Multiple organizations.** One company's internal tool, or multi-tenant?

Deferred, pending approval

4. **Project data import** (section 5.9): sources, format, what is imported,
   how sensitive records are handled, and who approves it.
