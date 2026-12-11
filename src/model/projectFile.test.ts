import { describe, expect, it } from 'vitest';
import type { Scenario } from '../engine/types';
import { applyOrgPreset, makeVariant, sampleScenario } from './index';
import {
  MIGRATIONS,
  PROJECT_FILE_FORMAT,
  PROJECT_FILE_VERSION,
  buildProjectFile,
  migrate,
  migrateWith,
  parseProjectFile,
  projectFileName,
  referencedIds,
  remapProjectIds,
  serializeProjectFile,
} from './projectFile';
import type { Project } from './projectFile';

function family(): Scenario[] {
  const base: Scenario = { ...sampleScenario(), name: 'Matrix' };
  const product = applyOrgPreset(makeVariant(base, 'Product team'), 'product');
  const hybrid = applyOrgPreset(makeVariant(product, 'Hybrid'), 'hybrid');
  return [base, product, hybrid];
}

function fileText(change?: (file: Record<string, unknown>) => void, variants = family()): string {
  const file = buildProjectFile({ projectId: variants[0]!.id, variants, activeVariantId: variants[1]?.id }) as unknown as Record<string, unknown>;
  change?.(file);
  return JSON.stringify(file);
}

function problemsOf(text: unknown): string[] {
  const parsed = parseProjectFile(text);
  if (parsed.ok) throw new Error('expected problems');
  return parsed.problems;
}

function projectOf(text: string): { project: Project; warnings: string[] } {
  const parsed = parseProjectFile(text);
  if (!parsed.ok) throw new Error(parsed.problems.join(' '));
  return parsed;
}

describe('buildProjectFile', () => {
  it('writes the format, versions, date, name, variants and the open variant', () => {
    const variants = family();
    const file = buildProjectFile({
      projectId: 'p1',
      variants,
      activeVariantId: variants[2]!.id,
      savedAt: new Date('2026-12-11T10:42:07.000Z'),
    });
    expect(file.format).toBe('procygang-project');
    expect(file.formatVersion).toBe(1);
    expect(file.app).toEqual({ name: 'ProcyGang', scenarioSchema: 1, resultsSchema: 1 });
    expect(file.savedAt).toBe('2026-12-11T10:42:07.000Z');
    expect(file.name).toBe(variants[0]!.project.name);
    expect(file.projectId).toBe('p1');
    expect(file.activeVariantId).toBe(variants[2]!.id);
    expect(file.variants).toEqual(variants);
    expect('results' in file).toBe(false);
  });

  it('falls back to the first variant when the open one is not in the project', () => {
    const variants = family();
    expect(buildProjectFile({ projectId: 'p', variants, activeVariantId: 'nope' }).activeVariantId).toBe(variants[0]!.id);
    expect(buildProjectFile({ projectId: 'p', variants }).activeVariantId).toBe(variants[0]!.id);
  });

  it('keeps only the results of its own variants', () => {
    const variants = family();
    const file = buildProjectFile({
      projectId: 'p',
      variants,
      results: {
        batches: { [variants[0]!.id]: { fingerprint: 'a' }, stranger: { fingerprint: 'b' } },
        rankings: { [variants[1]!.id]: { simulation: 's' }, [variants[2]!.id]: 'not an object' },
      },
    });
    expect(Object.keys(file.results!.batches)).toEqual([variants[0]!.id]);
    expect(Object.keys(file.results!.rankings)).toEqual([variants[1]!.id]);
  });

  it('refuses a project without variants', () => {
    expect(() => buildProjectFile({ projectId: 'p', variants: [] })).toThrow();
  });

  it('names the file after the project', () => {
    expect(projectFileName('Sensor module rev B')).toBe('sensor-module-rev-b.procygang.json');
    expect(projectFileName('  ')).toBe('x.procygang.json');
  });
});

describe('parseProjectFile', () => {
  it('reads back what was written, results with Infinity included', () => {
    const variants = family();
    const batch = { fingerprint: 'f', result: { stats: { never: { max: Infinity, min: -Infinity, mean: NaN } } } };
    const file = buildProjectFile({
      projectId: variants[0]!.id,
      variants,
      activeVariantId: variants[1]!.id,
      results: { batches: { [variants[1]!.id]: batch }, rankings: { [variants[0]!.id]: { simulation: 's', scoring: 't' } } },
      savedAt: new Date('2026-12-11T10:42:07.000Z'),
    });
    const text = serializeProjectFile(file);
    const { project, warnings } = projectOf(text);
    expect(warnings).toEqual([]);
    expect(project.name).toBe(variants[0]!.project.name);
    expect(project.savedAt).toBe('2026-12-11T10:42:07.000Z');
    expect(project.projectId).toBe(variants[0]!.id);
    expect(project.activeVariantId).toBe(variants[1]!.id);
    expect(project.variants).toEqual(variants);
    expect(project.legacy).toBe(false);
    expect(project.results.batches[variants[1]!.id]).toEqual(batch);
    expect(project.results.rankings[variants[0]!.id]).toEqual({ simulation: 's', scoring: 't' });
  });

  it('never throws, whatever it is given', () => {
    for (const input of [undefined, null, 42, {}, [], '', '   ', '{', 'null', '[]', '"text"', '{"format":1}', '﻿{}']) {
      expect(() => parseProjectFile(input)).not.toThrow();
      expect(parseProjectFile(input).ok).toBe(false);
    }
  });

  it('says so when the file is empty or not JSON', () => {
    expect(problemsOf('')).toEqual(['The file is empty.']);
    expect(problemsOf('graph TD; a-->b')[0]).toMatch(/not JSON/);
    expect(problemsOf(fileText().slice(0, 400))[0]).toMatch(/not JSON/);
  });

  it('says so when the JSON is something else', () => {
    expect(problemsOf('[1,2]')[0]).toMatch(/not a ProcyGang project file/);
    expect(problemsOf('{"hello":"world"}')[0]).toMatch(/not marked as “procygang-project”/);
    expect(problemsOf('{"format":"something-else","formatVersion":1}')[0]).toMatch(/“something-else”/);
  });

  it('refuses a file of a newer format with a message that says what to do', () => {
    const problems = problemsOf(fileText((f) => (f['formatVersion'] = 2)));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/newer version of ProcyGang/);
    expect(problems[0]).toMatch(/file format 2/);
    expect(problems[0]).toMatch(/Update ProcyGang/);
  });

  it('refuses a file without a usable version', () => {
    for (const bad of [undefined, '1', 0, 1.5, null]) {
      expect(problemsOf(fileText((f) => (f['formatVersion'] = bad)))[0]).toMatch(/formatVersion/);
    }
  });

  it('refuses a file without variants', () => {
    expect(problemsOf(fileText((f) => (f['variants'] = [])))[0]).toMatch(/no variants/);
    expect(problemsOf(fileText((f) => delete f['variants']))[0]).toMatch(/no variants/);
  });

  it('names every variant that is not a scenario', () => {
    const problems = problemsOf(
      fileText((f) => {
        const variants = f['variants'] as Record<string, unknown>[];
        variants[1] = { ...variants[1], processes: 'none' };
        variants[2] = { ...variants[2], schemaVersion: 2 };
        variants.push(7 as unknown as Record<string, unknown>);
      }),
    );
    expect(problems).toHaveLength(3);
    expect(problems[0]).toBe('Variant 2 (“Product team”) is not a complete scenario: settings it needs are missing or of the wrong type.');
    expect(problems[1]).toMatch(/Variant 3 \(“Hybrid”\) was made by a newer version/);
    expect(problems[2]).toBe('Variant 4 is not a scenario.');
  });

  it('refuses two variants with the same id', () => {
    const problems = problemsOf(
      fileText((f) => {
        const variants = f['variants'] as Record<string, unknown>[];
        variants[2] = { ...variants[2], id: variants[0]!['id'] };
      }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/Variant 3 \(“Hybrid”\) has the same id as variant 1/);
  });

  it('opens the first variant, with a note, when the open one is unknown', () => {
    const { project, warnings } = projectOf(fileText((f) => (f['activeVariantId'] = 'gone')));
    expect(project.activeVariantId).toBe(project.variants[0]!.id);
    expect(warnings.join(' ')).toMatch(/“Matrix” is opened/);
  });

  it('fills in a missing name and date', () => {
    const { project } = projectOf(
      fileText((f) => {
        delete f['name'];
        f['savedAt'] = 'yesterday';
        delete f['projectId'];
      }),
    );
    expect(project.name).toBe(sampleScenario().project.name);
    expect(project.savedAt).toBeNull();
    expect(project.projectId).toBeNull();
  });

  it('leaves out results it cannot place, and says so', () => {
    const variants = family();
    const { project, warnings } = projectOf(
      fileText((f) => {
        f['results'] = { batches: { [variants[0]!.id]: { a: 1 }, stranger: { a: 1 }, [variants[1]!.id]: 5 }, rankings: 'x' };
      }, variants),
    );
    expect(Object.keys(project.results.batches)).toEqual([variants[0]!.id]);
    expect(project.results.rankings).toEqual({});
    expect(warnings).toEqual(['3 results in the file belong to no variant in it and are left out.']);
  });

  it('leaves out results of a newer shape or of no shape, and still opens the variants', () => {
    const newer = projectOf(
      fileText((f) => {
        f['app'] = { name: 'ProcyGang', scenarioSchema: 1, resultsSchema: 2 };
        f['results'] = { batches: {}, rankings: {} };
      }),
    );
    expect(newer.project.variants).toHaveLength(3);
    expect(newer.warnings[0]).toMatch(/newer version of ProcyGang and are left out/);
    const odd = projectOf(fileText((f) => (f['results'] = [1, 2])));
    expect(odd.project.results).toEqual({ batches: {}, rankings: {} });
    expect(odd.warnings[0]).toMatch(/could not be read/);
  });

  it('reads an old single-scenario export as a project of one variant', () => {
    const scenario = { ...sampleScenario(), name: 'Matrix' };
    const { project, warnings } = projectOf(JSON.stringify(scenario, null, 2));
    expect(project.legacy).toBe(true);
    expect(project.variants).toEqual([scenario]);
    expect(project.activeVariantId).toBe(scenario.id);
    expect(project.name).toBe(scenario.project.name);
    expect(project.savedAt).toBeNull();
    expect(project.results).toEqual({ batches: {}, rankings: {} });
    expect(warnings[0]).toMatch(/single-variant export/);
  });

  it('explains a single-scenario export that is broken or newer', () => {
    expect(problemsOf(JSON.stringify({ schemaVersion: 1, id: 'x' }))[0]).toMatch(/The scenario in this file is not a complete scenario/);
    expect(problemsOf(JSON.stringify({ ...sampleScenario(), schemaVersion: 3 }))[0]).toMatch(/newer version of ProcyGang \(scenario version 3/);
  });

  it('keeps a scenario with validation errors: a project file is work in progress', () => {
    const broken = { ...sampleScenario(), project: { ...sampleScenario().project, targetDay: -5 } };
    expect(projectOf(fileText(undefined, [broken])).project.variants[0]!.project.targetDay).toBe(-5);
  });
});

describe('migrate', () => {
  it('is the identity for the current version', () => {
    const file = JSON.parse(fileText()) as Record<string, unknown>;
    expect(migrate(file)).toBe(file);
    expect(Object.keys(MIGRATIONS)).toEqual([]);
    expect(PROJECT_FILE_VERSION).toBe(1);
    expect(PROJECT_FILE_FORMAT).toBe('procygang-project');
  });

  it('runs one step per version, in order, up to the current one', () => {
    const steps = {
      1: (f: Record<string, unknown>) => ({ ...f, title: f['name'], trail: ['1→2'] }),
      2: (f: Record<string, unknown>) => ({ ...f, trail: [...(f['trail'] as string[]), '2→3'] }),
    };
    const out = migrateWith({ formatVersion: 1, name: 'P' }, steps, 3);
    expect(out).toEqual({ formatVersion: 3, name: 'P', title: 'P', trail: ['1→2', '2→3'] });
    expect(migrateWith({ formatVersion: 2, trail: [] }, steps, 3)).toEqual({ formatVersion: 3, trail: ['2→3'] });
    const current = { formatVersion: 3 };
    expect(migrateWith(current, steps, 3)).toBe(current);
  });

  it('fails when a step is missing', () => {
    expect(() => migrateWith({ formatVersion: 1 }, {}, 2)).toThrow(/No migration from file format 1/);
  });
});

describe('remapProjectIds', () => {
  const counter = () => {
    let n = 0;
    return () => `new-${++n}`;
  };

  it('gives every variant a new id and keeps the links between them', () => {
    const [base, product, hybrid] = family() as [Scenario, Scenario, Scenario];
    const out = remapProjectIds(
      {
        variants: [base, product, hybrid],
        activeVariantId: hybrid.id,
        results: { batches: { [product.id]: { scenarioId: product.id, score: 70 } }, rankings: { [base.id]: { scenarioId: base.id } } },
      },
      counter(),
    );
    const [b, p, h] = out.variants as [Scenario, Scenario, Scenario];
    const oldIds = [base.id, product.id, hybrid.id];
    expect(new Set([b.id, p.id, h.id]).size).toBe(3);
    for (const v of out.variants) expect(oldIds).not.toContain(v.id);
    expect(b.basedOn).toBeNull();
    expect(p.basedOn).toBe(b.id);
    expect(h.basedOn).toBe(p.id);
    expect(out.activeVariantId).toBe(h.id);
    expect(out.results.batches).toEqual({ [p.id]: { scenarioId: p.id, score: 70 } });
    expect(out.results.rankings).toEqual({ [b.id]: { scenarioId: b.id } });
    expect(out.ids.get(base.id)).toBe(b.id);
    // Everything else is the same scenario.
    expect({ ...p, id: product.id, basedOn: product.basedOn }).toEqual(product);
    // The input is not touched.
    expect(product.basedOn).toBe(base.id);
  });

  it('keeps variants together whose common origin is not in the project', () => {
    const [, product, hybrid] = family() as [Scenario, Scenario, Scenario];
    const sibling = { ...hybrid, basedOn: product.basedOn };
    const out = remapProjectIds({ variants: [product, sibling], activeVariantId: product.id, results: { batches: {}, rankings: {} } }, counter());
    const [p, s] = out.variants as [Scenario, Scenario];
    expect(p.basedOn).toBe(s.basedOn);
    expect(p.basedOn).not.toBe(product.basedOn);
    expect(typeof p.basedOn).toBe('string');
    expect([...referencedIds([product, sibling])].sort()).toEqual([product.basedOn, product.id, sibling.id].sort());
  });
});
