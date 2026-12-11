/**
 * What the project menu and the save points dialog do: these functions tie
 * the app store, the results, the save points and the file state together.
 * The decisions themselves are in savesLogic.ts and model/projectFile.ts.
 */
import type { Scenario } from '../../engine/types';
import { newId } from '../../model/ids';
import {
  PROJECT_FILE_EXTENSION,
  buildProjectFile,
  parseProjectFile,
  projectFileName,
  serializeProjectFile,
} from '../../model/projectFile';
import type { Project, ProjectResults } from '../../model/projectFile';
import { reviveEntry, slimEntry } from '../results/persist';
import { rescoreEntries, useResultsStore } from '../results/resultsStore';
import type { BatchEntry } from '../results/resultsStore';
import { reviveRanking, slimRanking } from '../sensitivity/persist';
import { isRankingStale, useSensitivityStore } from '../sensitivity/sensitivityStore';
import type { SensitivityEntry } from '../sensitivity/sensitivityStore';
import { scenarioFamilies, useAppStore } from '../store';
import { useFileStore } from './fileStore';
import {
  autoSavePointName,
  batchesToInstall,
  cleanSavePointName,
  filePresence,
  makeSavePoint,
  newProjectPlan,
  projectByKey,
  projectOf,
  projectSignature,
  quoted,
  replacePlan,
  restorePlan,
} from './savesLogic';
import type { AutoReason, ProjectState, SavePoint, ScenarioPlan } from './savesLogic';
import { useSavesStore } from './savesStore';
import { useProjectUi } from './uiStore';

const scenarioId = (): string => newId('scn');

/** The project being edited: the family of the active variant. */
export function currentProject(): ProjectState {
  const { scenarios, activeId } = useAppStore.getState();
  const project = projectOf(scenarios, activeId) ?? projectOf(scenarios, scenarios[0]?.id ?? '');
  if (!project) throw new Error('The store has no scenarios.');
  return project;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

// ---------------------------------------------------------------------------
// Save points
// ---------------------------------------------------------------------------

function addSavePoint(project: ProjectState, name: string, kind: SavePoint['kind']): SavePoint {
  const point = makeSavePoint({
    id: newId('sp'),
    name,
    kind,
    now: Date.now(),
    project,
    entries: useResultsStore.getState().entries,
  });
  useSavesStore.getState().add(point);
  return point;
}

/** Make a named save point of the project being edited. An empty name gets the default. */
export function savePointNow(typedName: string): SavePoint {
  const project = currentProject();
  const taken = useSavesStore
    .getState()
    .points.filter((p) => p.projectKey === project.key)
    .map((p) => p.name);
  const point = addSavePoint(project, cleanSavePointName(typedName, Date.now(), taken), 'named');
  useProjectUi.getState().notify(`Save point ${quoted(point.name)} made: ${plural(point.variants.length, 'variant')}.`);
  return point;
}

function autoSavePoint(reason: AutoReason, project: ProjectState): SavePoint {
  return addSavePoint(project, autoSavePointName(reason), 'auto');
}

/** Put a plan into the app, and the results that belong to it back where they fit. */
function applyPlan(plan: ScenarioPlan): void {
  useAppStore.getState().replaceScenarios({ remove: plan.remove, add: plan.add, activeId: plan.activeId });

  const saved: Record<string, BatchEntry> = {};
  for (const id of Object.keys(plan.results.batches)) {
    const entry = reviveEntry(plan.results.batches[id], id);
    if (entry) saved[id] = entry;
  }
  const live = useResultsStore.getState().entries;
  const install = batchesToInstall(plan.add, saved, live);
  if (Object.keys(install).length > 0) useResultsStore.setState({ entries: { ...live, ...install } });
  // A batch that still has its runs is scored against what is here now, at once (not after the usual pause).
  rescoreEntries();

  const rankings = useSensitivityStore.getState().entries;
  const nextRankings: Record<string, SensitivityEntry> = { ...rankings };
  let changed = false;
  for (const scenario of plan.add) {
    const entry = reviveRanking(plan.results.rankings[scenario.id], scenario.id);
    if (!entry) continue;
    const mine = rankings[scenario.id];
    if (mine && !isRankingStale(mine, scenario)) continue;
    if (mine && isRankingStale(entry, scenario)) continue;
    nextRankings[scenario.id] = entry;
    changed = true;
  }
  if (changed) useSensitivityStore.setState({ entries: nextRankings });
}

export type ActionResult = { ok: true } | { ok: false; message: string };

/**
 * Put a project back as it was at a save point. An automatic save point of
 * the project as it is now is made first, so restoring never loses anything.
 */
export function restoreSavePoint(id: string): ActionResult {
  const point = useSavesStore.getState().points.find((p) => p.id === id);
  if (!point) return { ok: false, message: 'That save point no longer exists.' };
  const { scenarios, activeId } = useAppStore.getState();
  const current = projectByKey(scenarios, point.projectKey, activeId);
  if (current && projectSignature(current.variants) === projectSignature(point.variants)) {
    if (scenarios.some((s) => s.id === point.activeId)) useAppStore.getState().setActive(point.activeId);
    useProjectUi.getState().notify(`Nothing to restore: the project is the same as ${quoted(point.name)}.`);
    return { ok: true };
  }
  const before = current ? autoSavePoint({ kind: 'restore', name: point.name, auto: point.kind === 'auto' }, current) : null;
  applyPlan(restorePlan(point, scenarios, scenarioId));
  useProjectUi.getState().notify(
    before
      ? `Restored ${quoted(point.name)}. The project as it was is kept as the save point ${quoted(before.name)}.`
      : `Restored ${quoted(point.name)}: ${plural(point.variants.length, 'variant')} of ${point.projectName}.`,
    before ? { action: { label: 'Undo restore', run: () => void restoreSavePoint(before.id) } } : undefined,
  );
  return { ok: true };
}

/** Open a save point beside everything else, as a project of its own. */
export function openSavePointAsCopy(id: string): ActionResult {
  const point = useSavesStore.getState().points.find((p) => p.id === id);
  if (!point) return { ok: false, message: 'That save point no longer exists.' };
  const { scenarios } = useAppStore.getState();
  const plan = newProjectPlan(
    { variants: point.variants, activeVariantId: point.activeId, results: { batches: point.batches, rankings: {} } },
    scenarios,
    scenarioId,
  );
  applyPlan(plan);
  const name = plan.add[0]?.project.name ?? point.projectName;
  useProjectUi.getState().notify(`Opened ${quoted(point.name)} as a new project, “${name}”. Nothing was replaced.`);
  return { ok: true };
}

/** Delete a variant, after an automatic save point of its project. */
export function deleteVariant(id: string): void {
  const { scenarios } = useAppStore.getState();
  const variant = scenarios.find((s) => s.id === id);
  const project = projectOf(scenarios, id);
  if (!variant || !project || scenarios.length <= 1) return;
  const before = autoSavePoint({ kind: 'delete', name: variant.name }, project);
  const wasActive = useAppStore.getState().activeId === id;
  const at = project.variants.findIndex((v) => v.id === id);
  useAppStore.getState().deleteScenario(id);
  // Stay in the project: the list may have moved on to the first variant of the next one.
  const sibling = project.variants[at + 1] ?? project.variants[at - 1];
  if (wasActive && sibling) useAppStore.getState().setActive(sibling.id);
  useProjectUi.getState().notify(`Deleted “${variant.name}”. A save point was made first.`, {
    action: { label: 'Undo delete', run: () => void restoreSavePoint(before.id) },
  });
}

/** Replace everything with the sample, after an automatic save point of every project. */
export function resetToSample(): void {
  const { scenarios } = useAppStore.getState();
  let made = 0;
  for (const family of scenarioFamilies(scenarios)) {
    const project = projectByKey(scenarios, family.key);
    if (!project) continue;
    autoSavePoint({ kind: 'reset' }, project);
    made++;
  }
  useAppStore.getState().resetToSample();
  useProjectUi
    .getState()
    .notify(`Reset to the sample. ${made === 1 ? 'A save point of your project was' : `Save points of your ${made} projects were`} made first: see Save points.`);
}

// ---------------------------------------------------------------------------
// Project files: save
// ---------------------------------------------------------------------------

/** The parts of the File System Access API used here (not in every browser, nor in every TypeScript lib). */
interface WritableLike {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
}
interface FileHandleLike {
  name: string;
  createWritable: () => Promise<WritableLike>;
}
type SavePicker = (options: {
  suggestedName?: string;
  types?: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileHandleLike>;

/** Project key → the file it was last saved to, while the tab is open. */
const handles = new Map<string, FileHandleLike>();

function savePicker(): SavePicker | null {
  if (typeof window === 'undefined') return null;
  const picker = (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  return typeof picker === 'function' ? (picker.bind(window) as SavePicker) : null;
}

/** True when "Save" can write straight back to a file, without asking where. */
export function hasFileFor(projectKey: string): boolean {
  return handles.has(projectKey);
}

/** True when this browser lets the app write to a file the user picks; otherwise saving is a download. */
export function canPickSaveFile(): boolean {
  return savePicker() !== null;
}

/** The text of the project file for the project being edited. */
export function projectFileText(project: ProjectState, savedAt = new Date()): string {
  let results: ProjectResults | undefined;
  if (useFileStore.getState().includeResults) {
    const batches: Record<string, unknown> = {};
    const rankings: Record<string, unknown> = {};
    const entries = useResultsStore.getState().entries;
    const ranked = useSensitivityStore.getState().entries;
    for (const v of project.variants) {
      const entry = entries[v.id];
      if (entry) batches[v.id] = slimEntry(entry);
      const ranking = ranked[v.id];
      if (ranking) rankings[v.id] = slimRanking(ranking);
    }
    results = { batches, rankings };
  }
  return serializeProjectFile(
    buildProjectFile({
      name: project.name,
      projectId: project.key,
      variants: project.variants,
      activeVariantId: project.activeId,
      results,
      savedAt,
    }),
  );
}

function download(text: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function isAbort(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';
}

function withExtension(name: string): string {
  if (name.toLowerCase().endsWith('.json')) return name;
  return `${name}${PROJECT_FILE_EXTENSION}`;
}

/**
 * Save the project being edited to a file. With `saveAs` false it goes to
 * the file it was last saved to in this session, when there is one; otherwise
 * the browser asks where. Where the browser cannot write to a picked file,
 * the file is downloaded instead.
 */
export async function saveProject(options: { saveAs: boolean }): Promise<void> {
  const ui = useProjectUi.getState();
  let project: ProjectState;
  let text: string;
  const savedAt = new Date();
  try {
    project = currentProject();
    text = projectFileText(project, savedAt);
  } catch {
    ui.notify('The project could not be written as a file.', { tone: 'error' });
    return;
  }
  const signature = projectSignature(project.variants);
  const known = useFileStore.getState().statuses[project.key];
  const suggested = withExtension(known?.fileName ?? projectFileName(project.name));
  const mark = (fileName: string) =>
    useFileStore.getState().setStatus(project.key, { fileName, at: savedAt.getTime(), kind: 'saved', signature });

  const picker = savePicker();
  if (picker) {
    let handle = options.saveAs ? undefined : handles.get(project.key);
    try {
      handle ??= await picker({
        suggestedName: suggested,
        types: [{ description: 'ProcyGang project', accept: { 'application/json': ['.json'] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      handles.set(project.key, handle);
      mark(handle.name);
      ui.notify(`Project saved to ${handle.name}.`);
      return;
    } catch (err) {
      if (isAbort(err)) return; // The user closed the picker.
      handles.delete(project.key);
      // Anything else (no permission, a picker that is not allowed here): download instead.
    }
  }
  try {
    download(text, suggested);
    mark(suggested);
    ui.notify(`Project saved as ${suggested}, in your downloads folder.`);
  } catch {
    ui.notify('The project file could not be saved. Check that this browser allows downloads.', { tone: 'error' });
  }
}

// ---------------------------------------------------------------------------
// Project files: open
// ---------------------------------------------------------------------------

/** Files larger than this are not read: no project is anywhere near it. */
const MAX_FILE_BYTES = 64 * 1024 * 1024;

/** Read a picked or dropped file and show what is in it. Nothing is opened yet. */
export async function previewFile(file: File): Promise<void> {
  const ui = useProjectUi.getState();
  if (file.size > MAX_FILE_BYTES) {
    ui.openDialog({
      kind: 'open',
      fileName: file.name,
      parsed: { ok: false, problems: ['The file is too large to be a ProcyGang project file.'] },
    });
    return;
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    ui.openDialog({
      kind: 'open',
      fileName: file.name,
      parsed: { ok: false, problems: ['The file could not be read. It may have been moved, or this browser may not be allowed to read it.'] },
    });
    return;
  }
  ui.openDialog({ kind: 'open', fileName: file.name, parsed: parseProjectFile(text) });
}

function markOpened(fileName: string, activeId: string): Scenario[] {
  const { scenarios } = useAppStore.getState();
  const project = projectOf(scenarios, activeId);
  if (!project) return [];
  useFileStore.getState().setStatus(project.key, {
    fileName,
    at: Date.now(),
    kind: 'opened',
    signature: projectSignature(project.variants),
  });
  handles.delete(project.key);
  return project.variants;
}

/** Open the project of a file beside everything else. Nothing is replaced. */
export function openProjectAsNew(project: Project, fileName: string): void {
  const plan = newProjectPlan(project, useAppStore.getState().scenarios, scenarioId);
  applyPlan(plan);
  const variants = markOpened(fileName, plan.activeId);
  const name = variants[0]?.project.name ?? project.name;
  useProjectUi.getState().notify(`Opened “${name}” from ${fileName} as a new project: ${plural(plan.add.length, 'variant')}.`);
}

/**
 * Replace the project that is here with the one of a file, after an
 * automatic save point of what is here.
 */
export function replaceWithProject(project: Project, fileName: string): void {
  const { scenarios, activeId } = useAppStore.getState();
  const presence = filePresence(project, scenarios);
  const made: SavePoint[] = [];
  for (const family of presence.families) {
    const here = projectByKey(scenarios, family.key, activeId);
    if (here) made.push(autoSavePoint({ kind: 'replace', fileName }, here));
    useFileStore.getState().forget(family.key);
    handles.delete(family.key);
  }
  const plan = replacePlan(project, scenarios, scenarioId);
  applyPlan(plan);
  markOpened(fileName, plan.activeId);
  const first = made[0];
  useProjectUi.getState().notify(
    first
      ? `Replaced “${presence.families[0]?.name ?? project.name}” with ${fileName}. What you had is kept as the save point ${quoted(first.name)}.`
      : `Opened “${project.name}” from ${fileName}.`,
    first ? { action: { label: 'Undo replace', run: () => made.forEach((p) => void restoreSavePoint(p.id)) } } : undefined,
  );
}
