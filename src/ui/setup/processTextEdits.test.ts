import { describe, expect, it } from 'vitest';
import type { ProcessFlow, Scenario } from '../../engine/types';
import { inputSource, parseProcessText, processToText, validateScenario } from '../../model';
import { lineColumn, offsetOf } from './ProcessTextEditor';
import { fixtureScenario } from './fixture';
import { replaceProcess } from './setupEdits';

const hw = (s: Scenario): ProcessFlow => s.processes.find((p) => p.id === 'hw') as ProcessFlow;
/** The scenario after the text of the hw process was changed by `edit`. */
function retype(s: Scenario, edit: (text: string) => string): Scenario {
  const res = parseProcessText(edit(processToText(hw(s))), hw(s));
  expect(res.errors).toEqual([]);
  return replaceProcess(s, res.process);
}

describe('replaceProcess (edits from the text editor)', () => {
  it('changes nothing, and records no undo step, when the text says the same', () => {
    const s = fixtureScenario();
    expect(retype(s, (t) => t)).toBe(s);
    expect(retype(s, (t) => `%% a comment\n${t.replace('design[', 'd[').replace(/-> design/g, '-> d')}`)).toBe(s);
    expect(replaceProcess(s, { ...hw(s), id: 'nope' })).toBe(s);
  });

  it('changes numbers and keeps every reference to the stages', () => {
    const s = fixtureScenario();
    const next = retype(s, (t) => t.replace('effort 3', 'effort 2/4/9').replace('catch 80%', 'catch 90%'));
    expect(hw(next).stages[0]?.effort).toEqual({ kind: 'triangular', min: 2, mode: 4, max: 9 });
    expect(hw(next).stages[3]?.catchProb).toBe(0.9);
    expect(next.project).toBe(s.project);
    expect(validateScenario(next).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('keeps dependencies and milestones on a stage that is renamed or moved', () => {
    const s = fixtureScenario();
    const renamed = retype(s, (t) => t.replace('(Fab)', '(Vendor build)'));
    expect(hw(renamed).stages[2]).toMatchObject({ id: 'fab', name: 'Vendor build' });
    expect(renamed.project).toBe(s.project);
    const moved = retype(s, (t) => {
      const l = t.split('\n');
      return [l[0], l[1], l[3], l[2], l[4]].join('\n');
    });
    expect(hw(moved).stages.map((st) => st.id)).toEqual(['design', 'fab', 'review', 'test']);
    expect(moved.project).toBe(s.project);
  });

  it('drops references to a stage whose line is deleted, as removing it in the form does', () => {
    const s = fixtureScenario();
    const next = retype(s, (t) => t.split('\n').filter((l) => !l.includes('(Fab)')).join('\n'));
    expect(hw(next).stages.map((st) => st.id)).toEqual(['design', 'review', 'test']);
    const manual = next.project.deliverables.find((d) => d.id === 'manual');
    expect(manual?.dependsOn.some((dep) => dep.upstreamStageId === 'fab')).toBe(false);
    expect(manual?.dependsOn.length).toBe(s.project.deliverables.find((d) => d.id === 'manual')?.dependsOn.length);
    expect(next.project.milestones[0]?.conditions[0]).toEqual({ deliverableId: 'board' });
    expect(validateScenario(next).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('renames the process and changes the kind of its deliverables with it', () => {
    const s = fixtureScenario();
    const next = retype(s, (t) => t.replace(/^process .*$/m, 'process Boards v2 (digital)'));
    expect(hw(next)).toMatchObject({ name: 'Boards v2', kind: 'digital' });
    expect(next.project.deliverables.find((d) => d.id === 'board')?.kind).toBe('digital');
  });

  it('marks changed inputs of existing stages as entered by a user', () => {
    const s: Scenario = { ...fixtureScenario(), sources: { '*': { source: 'template' } } };
    const next = retype(s, (t) => t.replace('catch 80%', 'catch 85%'));
    expect(inputSource(next, 'processes.hw.stages.test.catchProb')?.source).toBe('manual');
    expect(inputSource(next, 'processes.hw.stages.test.effort')?.source).toBe('template');
    expect(inputSource(next, 'processes.hw.stages.design.effort')?.source).toBe('template');
  });
});

describe('caret positions in the code pane', () => {
  const text = 'ab\ncde\n\nf';
  it('turns an offset into a line and column and back', () => {
    expect(lineColumn(text, 0)).toEqual({ line: 1, column: 1 });
    expect(lineColumn(text, 2)).toEqual({ line: 1, column: 3 });
    expect(lineColumn(text, 3)).toEqual({ line: 2, column: 1 });
    expect(lineColumn(text, 7)).toEqual({ line: 3, column: 1 });
    expect(lineColumn(text, 9)).toEqual({ line: 4, column: 2 });
    for (let i = 0; i <= text.length; i += 1) {
      const at = lineColumn(text, i);
      expect(offsetOf(text, at.line, at.column)).toBe(i);
    }
  });
  it('clamps positions outside the text', () => {
    expect(offsetOf(text, 2, 99)).toBe(6);
    expect(offsetOf(text, 99, 1)).toBe(8);
    expect(offsetOf(text, 0, 0)).toBe(0);
  });
});
