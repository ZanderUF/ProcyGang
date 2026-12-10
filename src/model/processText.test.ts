import { describe, expect, it } from 'vitest';
import type { ProcessFlow, Scenario, Stage } from '../engine/types';
import {
  PROCESS_TEMPLATES,
  parseProcessText,
  processToText,
  sameProcess,
  sampleScenario,
  scenarioToMermaid,
  stageKeys,
  validateScenario,
} from './index';

const board = (): ProcessFlow => sampleScenario().processes[0] as ProcessFlow;

function read(text: string, existing?: ProcessFlow) {
  const res = parseProcessText(text, existing);
  expect(res.errors).toEqual([]);
  return res.process;
}

describe('processToText', () => {
  it('writes one stage per line with kind, skill, numbers and rework arrows', () => {
    expect(processToText(board())).toBe(
      [
        'process Board process (hardware)',
        '  schematic[Schematic & layout] work electrical effort 28/42/64 defect 20% rework 40%',
        '  design{Design review} gate catch 50% -> schematic',
        '  fab(Fab & assembly) wait 15d~0.25 cost 4000',
        '  bring[Bring-up test] test test effort 3/5/8 catch 75% -> schematic',
        '',
      ].join('\n'),
    );
  });

  it('gives every stage its own key', () => {
    expect(stageKeys([{ name: 'Design' }, { name: 'Design review' }, { name: 'Design' }, { name: '3D print' }, { name: '' }, { name: 'Process' }])).toEqual([
      'design',
      'design-review',
      'design-2',
      'stage',
      'x',
      'process-2',
    ]);
  });

  it('reads back every process of the sample unchanged', () => {
    for (const proc of sampleScenario().processes) {
      const res = parseProcessText(processToText(proc), proc);
      expect(res.errors).toEqual([]);
      expect(res.process).toEqual(proc);
      expect(sameProcess(res.process, proc)).toBe(true);
      expect(res.stageLines).toEqual(proc.stages.map((_, i) => i + 2));
    }
  });

  it('round-trips every field the editor can set, and unusual values', () => {
    const stages: Stage[] = [
      {
        id: 'a',
        name: 'Name with ] and "quotes" \\ slash',
        kind: 'work',
        skill: 'rf design',
        effort: { kind: 'fixed', value: 2.5 },
        defectProb: 0.07,
        reworkEffortFactor: 1.5,
        materialCost: 0,
        wipLimit: 3,
      },
      { id: 'b', name: 'Check (first)', kind: 'review', skill: 'effort', effort: { kind: 'lognormal', median: 3, sigma: 0.4 }, catchProb: 1 / 3, reworkTo: 'a' },
      { id: 'c', name: 'Gate {x}', kind: 'gate', catchProb: 0, reworkTo: 'b', materialCost: 12.5 },
      { id: 'd', name: 'Ship)', kind: 'wait', leadTime: { kind: 'triangular', min: 1, mode: 2, max: 3 } },
      { id: 'e', name: 'Ship', kind: 'wait', leadTime: { kind: 'fixed', value: 4 }, wipLimit: 1 },
      // Fields left empty, and fields the kind does not use.
      { id: 'f', name: 'Bare work', kind: 'work' },
      { id: 'g', name: 'Bare test', kind: 'test', skill: 'none' },
      { id: 'h', name: 'Bare wait', kind: 'wait' },
      { id: 'i', name: 'Odd gate', kind: 'gate', skill: 'test', effort: { kind: 'fixed', value: 1 }, leadTime: { kind: 'fixed', value: 2 }, defectProb: 0.5 },
      { id: 'j', name: '%% not a comment', kind: 'work', skill: '->x', effort: { kind: 'fixed', value: 1e-7 }, defectProb: 1e-9 },
    ];
    const proc: ProcessFlow = { id: 'p', name: 'Odd (v2) process', kind: 'digital', stages };
    const text = processToText(proc);
    const res = parseProcessText(text, proc);
    expect(res.errors).toEqual([]);
    expect(res.process).toEqual(proc);
    // And without the original to take ids from: the same but for the ids.
    const fresh = read(text);
    const strip = (p: ProcessFlow) => p.stages.map(({ id: _id, reworkTo: _r, ...rest }) => rest);
    expect(strip(fresh)).toEqual(strip(proc));
    expect(fresh.stages[1]?.reworkTo).toBe(fresh.stages[0]?.id);
    expect(fresh.stages[2]?.reworkTo).toBe(fresh.stages[1]?.id);
  });

  it('leaves out a rework target that is not in the process', () => {
    const proc = board();
    (proc.stages[1] as Stage).reworkTo = 'gone';
    expect(processToText(proc)).toContain('design{Design review} gate catch 50%\n');
  });
});

describe('parseProcessText', () => {
  it('reads the short form with the defaults of the form editor', () => {
    const p = read(
      [
        'process Board (hardware)',
        '  layout[Schematic & layout] work electrical effort 28/42/64 defect 20%',
        '  review{Design review}',
        '  fab(Fab & assembly) wait 15d cost 12000',
        '  test[Bring-up test] test test catch 80% -> layout',
        '  more[More work]',
      ].join('\n'),
    );
    expect(p.name).toBe('Board');
    expect(p.kind).toBe('hardware');
    const [layout, review, fab, test, more] = p.stages as [Stage, Stage, Stage, Stage, Stage];
    expect(layout).toMatchObject({ name: 'Schematic & layout', kind: 'work', skill: 'electrical', defectProb: 0.2 });
    expect(layout.effort).toEqual({ kind: 'triangular', min: 28, mode: 42, max: 64 });
    expect(review).toEqual({ id: review.id, name: 'Design review', kind: 'gate', catchProb: 0.5 });
    expect(fab).toEqual({ id: fab.id, name: 'Fab & assembly', kind: 'wait', leadTime: { kind: 'fixed', value: 15 }, materialCost: 12000 });
    expect(test).toEqual({
      id: test.id,
      name: 'Bring-up test',
      kind: 'test',
      skill: 'test',
      effort: { kind: 'triangular', min: 1, mode: 2, max: 4 },
      catchProb: 0.8,
      reworkTo: layout.id,
    });
    // A new work stage is what "Add stage" makes; the skill is the one already used in the text's process.
    expect(more).toEqual({
      id: more.id,
      name: 'More work',
      kind: 'work',
      skill: 'electrical',
      effort: { kind: 'triangular', min: 1, mode: 2, max: 4 },
      defectProb: 0.1,
    });
    expect(new Set(p.stages.map((s) => s.id)).size).toBe(5);
  });

  it('takes the default skill from the options, then from the existing process', () => {
    expect(parseProcessText('a[A]', undefined, { defaultSkill: ' Firmware ' }).process.stages[0]?.skill).toBe('firmware');
    expect(parseProcessText('a[A]', sampleScenario().processes[2]).process.stages[0]?.skill).toBe('firmware');
  });

  it('accepts comments, blank lines, any indentation, Windows line ends and upper case words', () => {
    const p = read('%% my process\r\n\r\nPROCESS Docs\r\n\tdraft[Draft] WORK Systems EFFORT 3 %% quick\r\n  [Check] Review systems Catch 0.6 -.-> draft\r\n');
    expect(p.name).toBe('Docs');
    expect(p.kind).toBe('digital');
    expect(p.stages.map((s) => [s.name, s.kind, s.skill])).toEqual([
      ['Draft', 'work', 'systems'],
      ['Check', 'review', 'systems'],
    ]);
    expect(p.stages[0]?.effort).toEqual({ kind: 'fixed', value: 3 });
    expect(p.stages[1]?.catchProb).toBe(0.6);
    expect(p.stages[1]?.reworkTo).toBe(p.stages[0]?.id);
  });

  it('keeps the name and kind of the existing process when there is no process line', () => {
    const p = read('a[A] work electrical', board());
    expect(p).toMatchObject({ id: 'hw-board', name: 'Board process', kind: 'hardware' });
    expect(read('process Renamed\n a[A]', board()).kind).toBe('hardware');
  });

  it('lets an arrow name its target by key or by stage name', () => {
    const p = read('a[First one] work x\n b[Second] review x -> "first one"\n c[Third] review x -> Second\n d[Fourth] gate ->a');
    const ids = p.stages.map((s) => s.id);
    expect(p.stages.map((s) => s.reworkTo)).toEqual([undefined, ids[0], ids[1], ids[0]]);
  });

  describe('stage ids', () => {
    const text = () => processToText(board());

    it('stay when names are unchanged, whatever else changes', () => {
      const edited = text()
        .replace('effort 28/42/64', 'effort 1/2/3')
        .replace('schematic[', 'sch[')
        .replace('-> schematic', '-> sch')
        .replace('-> schematic', '-> sch');
      const p = read(edited, board());
      expect(p.stages.map((s) => s.id)).toEqual(['hw-schematic', 'hw-review', 'hw-fab', 'hw-bringup']);
      expect(p.stages[3]?.reworkTo).toBe('hw-schematic');
    });

    it('follow the names when lines are reordered or removed', () => {
      const lines = text().split('\n');
      const reordered = [lines[0], lines[1], lines[3], lines[2], lines[4]].join('\n');
      expect(read(reordered, board()).stages.map((s) => s.id)).toEqual(['hw-schematic', 'hw-fab', 'hw-review', 'hw-bringup']);
      const removed = [lines[0], lines[1], lines[4]].join('\n');
      expect(read(removed, board()).stages.map((s) => s.id)).toEqual(['hw-schematic', 'hw-bringup']);
    });

    it('stay when a stage is renamed but keeps its key, or keeps its place', () => {
      const renamed = text().replace('[Schematic & layout]', '[Circuit design]');
      expect(read(renamed, board()).stages[0]).toMatchObject({ id: 'hw-schematic', name: 'Circuit design' });
      const both = text().replace('fab(Fab & assembly)', 'build(Build)');
      expect(read(both, board()).stages[2]).toMatchObject({ id: 'hw-fab', name: 'Build' });
      const noKey = text().replace('fab(Fab & assembly)', '(Vendor build)');
      expect(read(noKey, board()).stages[2]).toMatchObject({ id: 'hw-fab', name: 'Vendor build' });
    });

    it('are new for added stages, and never shared', () => {
      const added = `${text()}  extra[Extra test] test test\n  again[Bring-up test] test test\n`;
      const p = read(added, board());
      const ids = p.stages.map((s) => s.id);
      expect(ids.slice(0, 4)).toEqual(['hw-schematic', 'hw-review', 'hw-fab', 'hw-bringup']);
      expect(new Set(ids).size).toBe(6);
      expect(ids[4]).toMatch(/^st-/);
    });

    it('are taken by name only when the text replaces the process with another one', () => {
      const other = PROCESS_TEMPLATES.find((t) => t.id === 'firmware')?.text ?? '';
      const loose = parseProcessText(other, board()).process.stages.map((s) => s.id);
      expect(loose.filter((id) => id.startsWith('hw-')).length).toBeGreaterThan(0);
      const fresh = parseProcessText(other, board(), { matchByNameOnly: true }).process;
      expect(fresh.id).toBe('hw-board');
      expect(fresh.stages.map((s) => s.id).filter((id) => id.startsWith('hw-'))).toEqual([]);
      const same = PROCESS_TEMPLATES.find((t) => t.id === 'board')?.text ?? '';
      const kept = parseProcessText(same, board(), { matchByNameOnly: true }).process.stages.map((s) => s.id);
      expect(kept).toEqual(['hw-schematic', 'hw-review', 'hw-fab', 'hw-bringup']);
    });
  });

  describe('errors', () => {
    const errorsOf = (text: string) => parseProcessText(text, board()).errors;
    const cases: [string, string, number, number, RegExp][] = [
      ['no brackets', 'process P\n  layout work electrical', 2, 10, /Put the stage name in brackets after "layout"/],
      ['no key and no brackets', 'process P\n  ??', 2, 3, /A stage line starts with a short key/],
      ['bracket not closed', 'a[Name work', 1, 2, /missing its closing "\]"/],
      ['empty name', 'a[  ] work', 1, 2, /needs a name/],
      ['unknown kind', 'a[A] wrok electrical', 1, 6, /"wrok" is not a kind of stage\. Use work, review, test, gate or wait/],
      ['unknown field', 'a[A] work electrical speed 3', 1, 22, /"speed" is not something a stage can have/],
      ['skill on a gate', 'a{A} gate electrical', 1, 11, /A gate has no skill/],
      ['bad effort', 'a[A] work electrical effort lots', 1, 29, /"lots" is not an effort/],
      ['two-point effort', 'a[A] work electrical effort 3/5', 1, 29, /low\/likely\/high/],
      ['bad lead time', 'a(A) wait soon', 1, 11, /"soon" is not a lead time/],
      ['missing value', 'a[A] work electrical effort', 1, 22, /"effort" needs a value/],
      ['value is a field', 'a[A] work electrical effort defect 20%', 1, 22, /"effort" needs a value/],
      ['chance above 100%', 'a[A] work electrical defect 120%', 1, 29, /outside 0% to 100%/],
      ['chance without percent sign', 'a[A] work electrical defect 20', 1, 29, /Did you mean 20%\?/],
      ['chance not a number', 'a[A] work electrical defect often', 1, 29, /not a share/],
      ['rework factor too large', 'a[A] work electrical rework 250%', 1, 29, /outside 0% to 200%/],
      ['cost not a number', 'a(A) wait 5d cost lots', 1, 19, /"lots" is not a number/],
      ['limit not whole', 'a[A] work electrical limit 1.5', 1, 28, /whole number of 1 or more/],
      ['field twice', 'a[A] work electrical effort 1 effort 2', 1, 31, /"effort" is given twice/],
      ['two arrows', 'a[A]\nb{B} gate -> a -> a', 2, 16, /one stage only/],
      ['arrow without target', 'a[A]\nb{B} gate ->', 2, 11, /after "->"/],
      ['unknown arrow target', 'a[A]\nb{B} gate -> layuot', 2, 14, /no stage "layuot".*keys in this text are: a\./],
      ['duplicate key', 'a[A]\n  a[B]', 2, 3, /key "a" is already used on line 1/],
      ['quote not closed', 'a["Name] work', 1, 3, /double quote is never closed/],
      ['second process line', 'process A\nprocess B\na[A]', 2, 1, /only one line may start with "process"/],
      ['process line after stages', 'a[A]\nprocess B', 2, 1, /comes first/],
      ['process line without a name', 'process\na[A]', 1, 1, /Give the process a name/],
      ['no stages', 'process A\n%% nothing yet\n', 3, 1, /has no stages/],
      ['empty text', '', 1, 1, /has no stages/],
    ];
    for (const [title, text, line, column, message] of cases) {
      it(title, () => {
        const errors = errorsOf(text);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ line, column });
        expect(errors[0]?.message).toMatch(message);
      });
    }

    it('reports every bad line, in order, and still returns the good stages', () => {
      const res = parseProcessText('process P (digital)\n a[A] work x\n b[B] wrok\n c[C] review x catch 2\n d[D] gate -> a', board());
      expect(res.errors.map((e) => e.line)).toEqual([3, 4]);
      expect(res.process.stages.map((s) => s.name)).toEqual(['A', 'D']);
      expect(res.stageLines).toEqual([2, 5]);
      expect(res.process.id).toBe('hw-board');
    });

    it('never throws, whatever it is given', () => {
      const junk = ['[', ']', '"', 'a[', 'a["', 'a[x] ->', '->', '-.->', '%', 'process (', 'a[x] work "', '\u0000', 'a[x]'.repeat(500), '🙂[🙂] work 🙂'];
      for (const text of junk) {
        expect(() => parseProcessText(text)).not.toThrow();
        expect(() => parseProcessText(text, board())).not.toThrow();
      }
      expect(() => parseProcessText(undefined as unknown as string)).not.toThrow();
      expect(() => parseProcessText(null as unknown as string, {} as ProcessFlow)).not.toThrow();
      expect(parseProcessText(null as unknown as string, {} as ProcessFlow).errors.length).toBeGreaterThan(0);
    });
  });
});

describe('PROCESS_TEMPLATES', () => {
  it('all read without errors and run in the sample organization', () => {
    expect(PROCESS_TEMPLATES.length).toBeGreaterThanOrEqual(3);
    for (const t of PROCESS_TEMPLATES) {
      const res = parseProcessText(t.text);
      expect(res.errors, t.id).toEqual([]);
      expect(res.process.stages.length, t.id).toBeGreaterThanOrEqual(3);
      // Written out and read back, it is the same process.
      expect(parseProcessText(processToText(res.process), res.process).process, t.id).toEqual(res.process);
      const base = sampleScenario();
      const s: Scenario = { ...base, processes: [...base.processes, res.process] };
      expect(validateScenario(s).filter((i) => i.level === 'error'), t.id).toEqual([]);
    }
  });
});

describe('scenarioToMermaid', () => {
  const text = scenarioToMermaid(sampleScenario());
  const lines = text.split('\n');

  it('is a left-to-right flowchart with one subgraph per process', () => {
    expect(lines[1]).toBe('flowchart LR');
    const s = sampleScenario();
    expect(lines.filter((l) => l.trim().startsWith('subgraph '))).toHaveLength(s.processes.length);
    expect(lines.filter((l) => l.trim() === 'end')).toHaveLength(s.processes.length);
    expect(text).toContain('subgraph p1["Board process · hardware"]');
  });

  it('shapes nodes by kind and draws order, rework and dependencies', () => {
    expect(text).toContain('p1s1["Schematic #38; layout<br/>work · electrical"]');
    expect(text).toContain('p1s2{"Design review<br/>gate"}');
    expect(text).toContain('p1s3(["Fab #38; assembly<br/>wait"])');
    expect(text).toContain('p1s4{{"Bring-up test<br/>test · test"}}');
    expect(text).toContain('    p1s1 --> p1s2 --> p1s3 --> p1s4');
    expect(text).toContain('    p1s2 -.->|rework| p1s1');
    expect(text).toContain('    p1s4 -.->|rework| p1s1');
    // Power board starts once the main board has passed its review: one process, two stages.
    expect(text).toContain('  p1s2 ==>|"Main board → Power board"| p1s1\n');
    const s = sampleScenario();
    const deps = s.project.deliverables.flatMap((d) => d.dependsOn.map((dep) => `${s.project.deliverables.find((u) => u.id === dep.deliverableId)?.name} → ${d.name}`));
    expect(deps.length).toBeGreaterThan(5);
    for (const dep of deps) expect(text, dep).toContain(dep.replace(/&/g, '#38;'));
  });

  it('uses only simple ids and escapes labels', () => {
    const s = sampleScenario();
    const first = s.processes[0] as ProcessFlow;
    first.name = 'A "quoted" [name] | <b>x</b> end';
    (first.stages[0] as Stage).name = 'say "hi"; `x` {y} (z) #1\nnext';
    s.name = 'x\nflowchart TD';
    const out = scenarioToMermaid(s);
    expect(out.split('\n')[0]?.startsWith('%% x flowchart TD')).toBe(true);
    expect(out.split('\n').filter((l) => l.startsWith('flowchart'))).toEqual(['flowchart LR']);
    for (const line of out.split('\n').slice(2)) {
      if (line.trim() === '' || line.trim() === 'end' || line.trim() === 'direction LR') continue;
      // Outside the quoted labels only ids, arrows and brackets remain.
      const bare = line.replace(/"[^"]*"/g, '""');
      expect(bare, line).toMatch(/^\s*(subgraph p\d+\[""\]|p\d+s\d+[[({]+""[\])}]+|p\d+s\d+( --> p\d+s\d+)+|p\d+s\d+ -\.->\|rework\| p\d+s\d+|p\d+s\d+ ==>\|""\| p\d+s\d+)$/);
      // And every label has an even number of quotes: none inside.
      expect((line.match(/"/g) ?? []).length % 2, line).toBe(0);
    }
    expect(out).toContain('say #34;hi#34;#59; #96;x#96; #123;y#125; #40;z#41; #35;1 next');
  });

  it('skips dependencies it cannot place and never throws on an empty scenario', () => {
    const s = sampleScenario();
    s.project.deliverables[1]?.dependsOn.push({ deliverableId: 'nobody' }, { deliverableId: 'req-spec', upstreamStageId: 'gone' });
    expect(() => scenarioToMermaid(s)).not.toThrow();
    const empty = { ...s, processes: [], project: { ...s.project, deliverables: [] } };
    expect(scenarioToMermaid(empty).trim().split('\n')).toHaveLength(2);
  });
});
