/**
 * A text form of a process flow, and a Mermaid drawing of a whole scenario.
 * Pure: no browser APIs, nothing here throws.
 *
 * GRAMMAR (one process per text)
 *
 *   process <name> (hardware|digital)
 *     <key>[<name>] <kind> <skill> <field> <value> ... -> <key>
 *
 *   %% anything after two percent signs is a comment
 *
 * - The first line names the process. The kind in round brackets may be left
 *   out (it then stays as it was; a new process is digital).
 * - Every other line is one stage. Stages run in the order they are written.
 *   Indentation does not matter.
 * - <key> is a short handle used as the target of rework arrows: a letter,
 *   then letters, digits, "-" or "_". It may be left out.
 * - The stage name goes in brackets. Any of [ ], ( ) and { } is accepted. When
 *   the kind word is left out the brackets choose it: [ ] work, { } gate,
 *   ( ) wait. A name that itself contains the closing bracket is written in
 *   double quotes: key["Name [x]"] (inside the quotes \" and \\ are escapes).
 * - <kind> is work, review, test, gate or wait.
 * - For work, review and test the next word is the skill. For wait the next
 *   word is the lead time. Both can also be written as fields.
 * - Fields, in any order, each at most once:
 *     skill <name>      skill needed (quote it if it has spaces: "rf design")
 *     effort <amount>   person-days per unit of size
 *     lead <amount>     lead time in working days
 *     cost <number>     material cost per pass
 *     defect <chance>   chance one pass adds a hidden defect
 *     catch <chance>    chance each hidden defect is caught here
 *     rework <chance>   effort of repeat passes, as a share of the first pass
 *     limit <whole>     most items in the stage at once
 *     -> <key>          where a caught defect sends the item back; the key or
 *                       the name of another stage
 * - <amount> is one number (5), a three-point estimate low/likely/high
 *   (3/5/8) or a median and spread (15~0.25, a lognormal). A "d" may follow
 *   the numbers: 15d, 10d/15d/20d, 15d~0.25.
 * - <chance> is a percentage (20%) or a number from 0 to 1 (0.2). "rework"
 *   may go up to 200%.
 * - Fields left out take the defaults of the form editor: effort 1/2/4,
 *   defect 10% (work), catch 50% (review, test, gate), lead 10d~0.3 (wait)
 *   and the first skill of the organization. "none" as a value leaves such a
 *   field empty (effort none), so every scenario can be written out and read
 *   back unchanged.
 *
 * Not in the text: stage ids. `parseProcessText` keeps the id of an existing
 * stage when its name is unchanged, else when its key is unchanged, else when
 * the number of stages is unchanged and it sits at the same position.
 */
import type {
  DeliverableKind,
  Distribution,
  ProcessFlow,
  Scenario,
  Stage,
  StageKind,
} from '../engine/types';
import { newId, slug } from './ids';

export interface ProcessTextError {
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  message: string;
}

export interface ProcessTextResult {
  /**
   * What the text describes. With errors this is a best effort (lines with
   * errors are left out) and should not be saved.
   */
  process: ProcessFlow;
  errors: ProcessTextError[];
  /** 1-based line of each stage of `process`, in stage order. */
  stageLines: number[];
}

export interface ProcessTextOptions {
  /** Skill given to work, review and test stages that name none. Default: the first skill used in `existing`, else "electrical". */
  defaultSkill?: string;
  /**
   * Keep the id of an existing stage only when the name is the same, not by
   * key or position. For a text that replaces the process with a different
   * one (a template), where a shared key or place means nothing.
   */
  matchByNameOnly?: boolean;
}

const KINDS: readonly StageKind[] = ['work', 'review', 'test', 'gate', 'wait'];
const FIELDS = ['skill', 'effort', 'lead', 'cost', 'defect', 'catch', 'rework', 'limit'] as const;
type FieldName = (typeof FIELDS)[number];
const FIELD_LIST = 'skill, effort, lead, cost, defect, catch, rework, limit, or -> for rework';
const OPEN_TO_CLOSE: Record<string, string> = { '[': ']', '(': ')', '{': '}' };
const KEY_RE = /^[A-Za-z][A-Za-z0-9_-]*/;
const NUM = String.raw`-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`;
const FIXED_RE = new RegExp(`^(${NUM})d?$`);
const TRI_RE = new RegExp(`^(${NUM})d?/(${NUM})d?/(${NUM})d?$`);
const LOGN_RE = new RegExp(`^(${NUM})d?~(${NUM})$`);
const NUM_RE = new RegExp(`^${NUM}$`);
const PCT_RE = new RegExp(`^(${NUM})%$`);

const isPerson = (kind: StageKind) => kind === 'work' || kind === 'review' || kind === 'test';
const isCheck = (kind: StageKind) => kind === 'review' || kind === 'test' || kind === 'gate';

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

function num(n: number): string {
  return typeof n === 'number' && Number.isFinite(n) ? String(n) : '0';
}

function distText(d: Distribution, days: boolean): string {
  const u = days ? 'd' : '';
  switch (d.kind) {
    case 'fixed':
      return `${num(d.value)}${u}`;
    case 'triangular':
      return `${num(d.min)}/${num(d.mode)}/${num(d.max)}${u}`;
    case 'lognormal':
      return `${num(d.median)}${u}~${num(d.sigma)}`;
    default:
      return 'none';
  }
}

/** A share as a percentage when that reads back to exactly the same number, else as a plain number. */
function chanceText(p: number): string {
  if (typeof p !== 'number' || !Number.isFinite(p)) return '0';
  const pct = Number((p * 100).toPrecision(12));
  return pct / 100 === p ? `${pct}%` : String(p);
}

function quoted(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** A word as it must be written to be read back as one value. */
function wordText(text: string): string {
  const plain =
    /^[^\s"%]+$/.test(text) &&
    !text.startsWith('->') &&
    !text.startsWith('-.->') &&
    text !== 'none' &&
    !(FIELDS as readonly string[]).includes(text.toLowerCase());
  return plain ? text : quoted(text);
}

function nameText(name: string, close: string): string {
  const clean = name.replace(/\s+/g, ' ').trim();
  return clean.includes(close) || clean.startsWith('"') || clean.includes('%%') ? quoted(clean) : clean;
}

/**
 * The key of each stage in the text: the first word of its name, more words
 * when that is taken, a number when the whole name is taken.
 */
export function stageKeys(stages: readonly Pick<Stage, 'name'>[]): string[] {
  const used = new Set<string>();
  return stages.map((stage) => {
    const words = slug(typeof stage.name === 'string' ? stage.name : '').split('-');
    if (!/^[a-z]/.test(words[0] ?? '')) words.unshift('stage');
    let key = '';
    for (let n = 1; n <= words.length; n += 1) {
      key = words.slice(0, n).join('-');
      if (key.length >= 2 && !used.has(key) && !RESERVED.has(key)) break;
    }
    const base = key;
    for (let i = 2; used.has(key) || RESERVED.has(key); i += 1) key = `${base}-${i}`;
    used.add(key);
    return key;
  });
}
/** Words a key written by `processToText` avoids, so the line cannot be misread. */
const RESERVED = new Set<string>(['process', 'none']);

/** The process as text (see the grammar at the top of this file). */
export function processToText(process: ProcessFlow): string {
  const stages = Array.isArray(process.stages) ? process.stages : [];
  const keys = stageKeys(stages);
  const keyOf = new Map<string, string>();
  stages.forEach((s, i) => {
    if (!keyOf.has(s.id)) keyOf.set(s.id, keys[i] ?? '');
  });
  const title = String(process.name ?? '').replace(/\s+/g, ' ').trim() || 'Process';
  const lines = [`process ${title} (${process.kind === 'hardware' ? 'hardware' : 'digital'})`];
  stages.forEach((stage, i) => {
    const kind: StageKind = KINDS.includes(stage.kind) ? stage.kind : 'work';
    const open = kind === 'gate' ? '{' : kind === 'wait' ? '(' : '[';
    const close = OPEN_TO_CLOSE[open] ?? ']';
    const parts = [`${keys[i]}${open}${nameText(String(stage.name ?? ''), close)}${close}`, kind];
    if (isPerson(kind)) parts.push(stage.skill ? wordText(stage.skill) : 'none');
    else if (stage.skill) parts.push('skill', wordText(stage.skill));
    if (kind === 'wait') parts.push(stage.leadTime ? distText(stage.leadTime, true) : 'none');
    else if (stage.leadTime) parts.push('lead', distText(stage.leadTime, true));
    if (stage.effort) parts.push('effort', distText(stage.effort, false));
    else if (isPerson(kind)) parts.push('effort', 'none');
    if (stage.materialCost !== undefined) parts.push('cost', num(stage.materialCost));
    if (stage.defectProb !== undefined) parts.push('defect', chanceText(stage.defectProb));
    else if (kind === 'work') parts.push('defect', 'none');
    if (stage.catchProb !== undefined) parts.push('catch', chanceText(stage.catchProb));
    else if (isCheck(kind)) parts.push('catch', 'none');
    if (stage.reworkEffortFactor !== undefined) parts.push('rework', chanceText(stage.reworkEffortFactor));
    if (stage.wipLimit !== undefined) parts.push('limit', num(stage.wipLimit));
    // A rework target that is not a stage of this process cannot be written; it is left out.
    const target = stage.reworkTo !== undefined ? keyOf.get(stage.reworkTo) : undefined;
    if (target) parts.push('->', target);
    lines.push(`  ${parts.join(' ')}`);
  });
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

interface Token {
  text: string;
  /** 0-based index in the line. */
  at: number;
  quoted: boolean;
}

interface Draft {
  line: number;
  key?: string;
  stage: Stage;
  rework?: Token;
}

class LineError extends Error {
  constructor(
    message: string,
    readonly at: number,
  ) {
    super(message);
  }
}

/** Read a double-quoted string that starts at `from`; returns the text and the index after the closing quote. */
function readQuoted(line: string, from: number): { text: string; end: number } {
  let out = '';
  let i = from + 1;
  while (i < line.length) {
    const c = line[i];
    if (c === '\\' && i + 1 < line.length) {
      out += line[i + 1];
      i += 2;
    } else if (c === '"') {
      return { text: out, end: i + 1 };
    } else {
      out += c;
      i += 1;
    }
  }
  throw new LineError('The double quote is never closed. Add a " at the end of the text.', from);
}

function tokenize(line: string, from: number): Token[] {
  const tokens: Token[] = [];
  let i = from;
  while (i < line.length) {
    const c = line[i] ?? '';
    if (/\s/.test(c)) {
      i += 1;
    } else if (line.startsWith('%%', i)) {
      break;
    } else if (c === '"') {
      const q = readQuoted(line, i);
      tokens.push({ text: q.text, at: i, quoted: true });
      i = q.end;
    } else {
      const arrow = line.startsWith('-.->', i) ? '-.->' : line.startsWith('->', i) ? '->' : '';
      if (arrow) {
        tokens.push({ text: '->', at: i, quoted: false });
        i += arrow.length;
      } else {
        let j = i;
        while (j < line.length && !/[\s"]/.test(line[j] ?? '') && !line.startsWith('%%', j)) j += 1;
        tokens.push({ text: line.slice(i, j), at: i, quoted: false });
        i = j;
      }
    }
  }
  return tokens;
}

function parseAmount(token: Token, what: string): Distribution {
  const t = token.text;
  let m = FIXED_RE.exec(t);
  if (!token.quoted && m) return { kind: 'fixed', value: Number(m[1]) };
  m = TRI_RE.exec(t);
  if (!token.quoted && m) return { kind: 'triangular', min: Number(m[1]), mode: Number(m[2]), max: Number(m[3]) };
  m = LOGN_RE.exec(t);
  if (!token.quoted && m) return { kind: 'lognormal', median: Number(m[1]), sigma: Number(m[2]) };
  throw new LineError(
    `"${t}" is not ${what}. Write one number (5), low/likely/high (3/5/8) or a median and spread (15~0.25).`,
    token.at,
  );
}

function parseNumber(token: Token, what: string): number {
  if (!token.quoted && NUM_RE.test(token.text)) return Number(token.text);
  throw new LineError(`"${token.text}" is not a number. ${what}`, token.at);
}

function parseChance(token: Token, field: string, max: number): number {
  const pct = PCT_RE.exec(token.text);
  const value = token.quoted ? NaN : pct ? Number(pct[1]) / 100 : NUM_RE.test(token.text) ? Number(token.text) : NaN;
  const top = max === 1 ? '100%' : `${max * 100}%`;
  if (Number.isNaN(value)) {
    throw new LineError(`"${token.text}" is not a share. After "${field}" write a percentage such as 20%, or a number such as 0.2.`, token.at);
  }
  if (value < 0 || value > max) {
    const hint = !pct && value > max && value <= max * 100 ? ` Did you mean ${token.text}%?` : '';
    throw new LineError(`"${token.text}" is outside 0% to ${top} for "${field}".${hint}`, token.at);
  }
  return value;
}

function parseStageLine(line: string, lineNo: number, defaultSkill: string): Draft {
  let i = line.search(/\S/);
  const start = i;
  const keyMatch = KEY_RE.exec(line.slice(i));
  const key = keyMatch?.[0];
  if (key) i += key.length;
  while (i < line.length && /\s/.test(line[i] ?? '')) i += 1;
  const open = line[i] ?? '';
  const close = OPEN_TO_CLOSE[open];
  if (close === undefined) {
    throw new LineError(
      key
        ? `Put the stage name in brackets after "${key}", for example ${key}[Stage name] work.`
        : 'A stage line starts with a short key and the stage name in brackets, for example design[Design] work electrical.',
      key ? i : start,
    );
  }
  let name: string;
  let j = i + 1;
  while (j < line.length && /\s/.test(line[j] ?? '')) j += 1;
  if (line[j] === '"') {
    const q = readQuoted(line, j);
    name = q.text;
    j = q.end;
    while (j < line.length && /\s/.test(line[j] ?? '')) j += 1;
    if (line[j] !== close) throw new LineError(`The stage name is missing its closing "${close}".`, j);
  } else {
    j = line.indexOf(close, i + 1);
    if (j < 0) throw new LineError(`The stage name is missing its closing "${close}".`, i);
    name = line.slice(i + 1, j);
  }
  name = name.replace(/\s+/g, ' ').trim();
  if (name === '') throw new LineError('The stage needs a name between the brackets.', i);

  const tokens = tokenize(line, j + 1);
  let t = 0;
  const peek = () => tokens[t];
  const isField = (tok: Token | undefined): boolean =>
    tok !== undefined && !tok.quoted && (tok.text === '->' || (FIELDS as readonly string[]).includes(tok.text.toLowerCase()));

  let kind: StageKind = open === '{' ? 'gate' : open === '(' ? 'wait' : 'work';
  const first = peek();
  if (first && !first.quoted && (KINDS as readonly string[]).includes(first.text.toLowerCase())) {
    kind = first.text.toLowerCase() as StageKind;
    t += 1;
  } else if (first && !isField(first)) {
    throw new LineError(`"${first.text}" is not a kind of stage. Use work, review, test, gate or wait.`, first.at);
  }

  const seen = new Set<string>();
  const values: {
    skill?: string | null;
    effort?: Distribution | null;
    lead?: Distribution | null;
    cost?: number;
    defect?: number | null;
    catch?: number | null;
    rework?: number;
    limit?: number;
  } = {};
  let reworkTo: Token | undefined;
  const isNone = (tok: Token) => !tok.quoted && tok.text.toLowerCase() === 'none';
  const skillOf = (tok: Token): string | null => (isNone(tok) ? null : tok.text.trim().toLowerCase() || null);

  // The word after the kind: the skill (work, review, test) or the lead time (wait).
  const next = peek();
  if (next && !isField(next)) {
    if (isPerson(kind)) {
      values.skill = skillOf(next);
      seen.add('skill');
      t += 1;
    } else if (kind === 'wait') {
      values.lead = isNone(next) ? null : parseAmount(next, 'a lead time');
      seen.add('lead');
      t += 1;
    }
  }

  while (t < tokens.length) {
    const tok = tokens[t] as Token;
    const word = tok.quoted ? '' : tok.text.toLowerCase();
    if (word !== '->' && !(FIELDS as readonly string[]).includes(word)) {
      const gate = kind === 'gate' ? ' A gate has no skill: nobody is assigned to it.' : '';
      throw new LineError(`"${tok.text}" is not something a stage can have. Use ${FIELD_LIST}.${gate}`, tok.at);
    }
    const field = word as FieldName | '->';
    if (seen.has(field)) {
      throw new LineError(field === '->' ? 'A stage can send rework back to one stage only.' : `"${field}" is given twice.`, tok.at);
    }
    seen.add(field);
    const value = tokens[t + 1];
    if (value === undefined || (!value.quoted && isField(value) && field !== 'skill')) {
      throw new LineError(
        field === '->' ? 'Write the key of the stage to go back to after "->".' : `"${field}" needs a value after it.`,
        tok.at,
      );
    }
    t += 2;
    switch (field) {
      case '->':
        reworkTo = value;
        break;
      case 'skill':
        values.skill = skillOf(value);
        break;
      case 'effort':
        values.effort = isNone(value) ? null : parseAmount(value, 'an effort');
        break;
      case 'lead':
        values.lead = isNone(value) ? null : parseAmount(value, 'a lead time');
        break;
      case 'cost':
        values.cost = parseNumber(value, 'After "cost" write the material cost per pass, for example cost 4000.');
        break;
      case 'defect':
        values.defect = isNone(value) ? null : parseChance(value, 'defect', 1);
        break;
      case 'catch':
        values.catch = isNone(value) ? null : parseChance(value, 'catch', 1);
        break;
      case 'rework':
        values.rework = parseChance(value, 'rework', 2);
        break;
      case 'limit': {
        const n = parseNumber(value, 'After "limit" write a whole number, for example limit 2.');
        if (!Number.isInteger(n) || n < 1) {
          throw new LineError(`"${value.text}" cannot be a limit. Write a whole number of 1 or more.`, value.at);
        }
        values.limit = n;
        break;
      }
    }
  }

  // Defaults are those of the form editor (setStageKind / insertStage).
  const stage: Stage = { id: '', name, kind };
  const skill = values.skill === undefined ? (isPerson(kind) ? defaultSkill : null) : values.skill;
  if (skill !== null) stage.skill = skill;
  const effort =
    values.effort === undefined ? (isPerson(kind) ? ({ kind: 'triangular', min: 1, mode: 2, max: 4 } as const) : null) : values.effort;
  if (effort !== null) stage.effort = effort;
  const lead = values.lead === undefined ? (kind === 'wait' ? ({ kind: 'lognormal', median: 10, sigma: 0.3 } as const) : null) : values.lead;
  if (lead !== null) stage.leadTime = lead;
  if (values.cost !== undefined) stage.materialCost = values.cost;
  const defect = values.defect === undefined ? (kind === 'work' ? 0.1 : null) : values.defect;
  if (defect !== null) stage.defectProb = defect;
  const caught = values.catch === undefined ? (isCheck(kind) ? 0.5 : null) : values.catch;
  if (caught !== null) stage.catchProb = caught;
  if (values.rework !== undefined) stage.reworkEffortFactor = values.rework;
  if (values.limit !== undefined) stage.wipLimit = values.limit;
  return { line: lineNo, key, stage, rework: reworkTo };
}

function parseHeader(line: string): { name: string; kind?: DeliverableKind; at: number } {
  const at = line.search(/\S/);
  const rest = line.slice(at + 'process'.length);
  const body = rest.split('%%')[0] ?? '';
  const m = /^(.*?)\s*\(\s*(hardware|digital)\s*\)\s*$/i.exec(body);
  const name = (m ? (m[1] ?? '') : body).replace(/\s+/g, ' ').trim();
  if (name === '') throw new LineError('Give the process a name after the word "process", for example: process Board (hardware).', at);
  return { name, kind: m ? ((m[2] ?? '').toLowerCase() as DeliverableKind) : undefined, at };
}

/**
 * Read a process from text (see the grammar at the top of this file).
 * `existing` is the process being edited: its id is kept, and so are the ids
 * of its stages where they can be recognised, so that dependencies and
 * milestones that point at stages survive. Never throws.
 */
export function parseProcessText(text: string, existing?: ProcessFlow, options: ProcessTextOptions = {}): ProcessTextResult {
  const errors: ProcessTextError[] = [];
  const fallback: ProcessFlow = {
    id: existing?.id ?? newId('proc'),
    name: existing?.name ?? 'New process',
    kind: existing?.kind ?? 'digital',
    stages: [],
  };
  try {
    const defaultSkill =
      options.defaultSkill?.trim().toLowerCase() || existing?.stages.find((s) => s.skill)?.skill || 'electrical';
    const lines = String(text ?? '').split(/\r\n|\r|\n/);
    const drafts: Draft[] = [];
    let name = fallback.name;
    let kind = fallback.kind;
    let headers = 0;
    lines.forEach((line, index) => {
      const lineNo = index + 1;
      const trimmed = line.trim();
      if (trimmed === '' || trimmed.startsWith('%%')) return;
      try {
        if (/^process(\s|$)/i.test(trimmed)) {
          const header = parseHeader(line);
          headers += 1;
          if (headers > 1) throw new LineError('A text describes one process: only one line may start with "process".', header.at);
          if (drafts.length > 0) throw new LineError('The "process" line comes first, before the stages.', header.at);
          name = header.name;
          kind = header.kind ?? kind;
          return;
        }
        drafts.push(parseStageLine(line, lineNo, defaultSkill));
      } catch (e) {
        if (!(e instanceof LineError)) throw e;
        errors.push({ line: lineNo, column: Math.max(0, e.at) + 1, message: e.message });
      }
    });

    // Keys must be unique: an arrow could not tell two stages apart.
    const byKey = new Map<string, Draft>();
    for (const d of drafts) {
      if (d.key === undefined) continue;
      const earlier = byKey.get(d.key);
      if (earlier) {
        errors.push({
          line: d.line,
          column: (lines[d.line - 1] ?? '').search(/\S/) + 1,
          message: `The key "${d.key}" is already used on line ${earlier.line}. Give each stage its own key.`,
        });
      } else byKey.set(d.key, d);
    }

    assignIds(drafts, existing, options.matchByNameOnly === true);

    for (const d of drafts) {
      if (!d.rework) continue;
      const wanted = d.rework.text.trim();
      const target =
        (d.rework.quoted ? undefined : byKey.get(wanted)) ??
        drafts.find((o) => o.stage.name === wanted) ??
        drafts.find((o) => o.stage.name.toLowerCase() === wanted.toLowerCase());
      if (target) d.stage.reworkTo = target.stage.id;
      else {
        const keys = drafts.filter((o) => o !== d && o.key !== undefined).map((o) => o.key);
        errors.push({
          line: d.line,
          column: d.rework.at + 1,
          message:
            `There is no stage "${wanted}" to send rework back to.` +
            (keys.length > 0 ? ` The keys in this text are: ${keys.join(', ')}.` : ' Give the earlier stage a key, for example design[Design].'),
        });
      }
    }

    if (drafts.length === 0 && errors.length === 0) {
      errors.push({
        line: Math.max(1, lines.length),
        column: 1,
        message: 'The process has no stages. Add a line for each stage, for example design[Design] work electrical.',
      });
    }
    errors.sort((a, b) => a.line - b.line || a.column - b.column);
    return {
      process: { id: fallback.id, name, kind, stages: drafts.map((d) => d.stage) },
      errors,
      stageLines: drafts.map((d) => d.line),
    };
  } catch {
    return {
      process: fallback,
      errors: [...errors, { line: 1, column: 1, message: 'The text could not be read.' }],
      stageLines: [],
    };
  }
}

function assignIds(drafts: Draft[], existing: ProcessFlow | undefined, byNameOnly: boolean): void {
  const old = existing?.stages ?? [];
  const free = new Set(old.map((_, i) => i));
  const claim = (d: Draft, i: number) => {
    if (i < 0 || !free.has(i) || d.stage.id !== '') return;
    const id = old[i]?.id;
    // Two existing stages with one id (a broken import) are not both reused.
    if (id === undefined || drafts.some((o) => o.stage.id === id)) return;
    free.delete(i);
    d.stage.id = id;
  };
  const find = (test: (s: Stage, i: number) => boolean) => old.findIndex((s, i) => free.has(i) && test(s, i));
  for (const d of drafts) claim(d, find((s) => s.name === d.stage.name));
  for (const d of drafts) claim(d, find((s) => s.name.trim().toLowerCase() === d.stage.name.toLowerCase()));
  if (!byNameOnly) {
    const oldKeys = stageKeys(old);
    for (const d of drafts) if (d.key !== undefined) claim(d, find((s, i) => oldKeys[i] === d.key || s.id === d.key));
    if (drafts.length === old.length) drafts.forEach((d, i) => claim(d, i));
  }
  for (const d of drafts) if (d.stage.id === '') d.stage.id = newId('st');
}

/** Whether two values hold the same data (property order does not matter). */
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => sameData((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether two processes are the same in every field, ids included. */
export function sameProcess(a: ProcessFlow, b: ProcessFlow): boolean {
  return sameData(a, b);
}

// ---------------------------------------------------------------------------
// Starter processes
// ---------------------------------------------------------------------------

export interface ProcessTemplate {
  id: string;
  label: string;
  description: string;
  text: string;
}

export const PROCESS_TEMPLATES: readonly ProcessTemplate[] = [
  {
    id: 'board',
    label: 'Hardware board',
    description: 'Design, a review gate, vendor fabrication, then bring-up test. Test failures go back to design.',
    text: [
      'process Board process (hardware)',
      '  layout[Schematic & layout] work electrical effort 20/30/45 defect 20% rework 40%',
      '  review{Design review} gate catch 50% -> layout',
      '  fab(Fab & assembly) wait 15d~0.25 cost 4000',
      '  bringup[Bring-up test] test test effort 3/5/8 catch 75% -> layout',
      '',
    ].join('\n'),
  },
  {
    id: 'mechanical',
    label: 'Mechanical part',
    description: 'CAD design, a drawing check, machining at a vendor, then a fit check.',
    text: [
      'process Mechanical part (hardware)',
      '  design[CAD design] work mechanical effort 8/12/20 defect 15%',
      '  check[Drawing check] review mechanical effort 1/2/3 catch 60% -> design',
      '  make(Machining) wait 10d~0.3 cost 1500',
      '  fit[Fit check] test test effort 1/2/4 catch 70% -> design',
      '',
    ].join('\n'),
  },
  {
    id: 'firmware',
    label: 'Firmware',
    description: 'Design, implementation, code review and integration test. Nothing is bought or built.',
    text: [
      'process Firmware process (digital)',
      '  design[Design] work firmware effort 3/5/9 defect 10%',
      '  code[Implement] work firmware effort 10/15/25 defect 25%',
      '  review[Code review] review firmware effort 1/2/3 catch 50% -> code',
      '  test[Integration test] test test effort 2/4/7 catch 70% -> code',
      '',
    ].join('\n'),
  },
  {
    id: 'document',
    label: 'Document',
    description: 'Draft, review by a colleague, then an approval gate.',
    text: [
      'process Document process (digital)',
      '  draft[Draft] work systems effort 3/5/8 defect 15%',
      '  review[Review] review systems effort 1/1.5/3 catch 60% -> draft',
      '  approve{Approval} gate catch 20% -> draft',
      '',
    ].join('\n'),
  },
];

// ---------------------------------------------------------------------------
// Mermaid
// ---------------------------------------------------------------------------

/** Text that is safe inside a double-quoted Mermaid label. */
function mermaidLabel(text: string): string {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const escaped = clean.replace(/[#&"<>`\\{}[\]()|;]/g, (c) => `#${c.charCodeAt(0)};`);
  return escaped === '' ? '-' : escaped;
}

function mermaidNode(id: string, stage: Stage): string {
  const detail = [stage.kind, stage.skill].filter((x): x is string => typeof x === 'string' && x !== '').map(mermaidLabel);
  const label = `"${mermaidLabel(stage.name)}<br/>${detail.join(' · ')}"`;
  switch (stage.kind) {
    case 'gate':
      return `${id}{${label}}`;
    case 'wait':
      return `${id}([${label}])`;
    case 'review':
      return `${id}(${label})`;
    case 'test':
      return `${id}{{${label}}}`;
    default:
      return `${id}[${label}]`;
  }
}

/**
 * The whole project as a Mermaid `flowchart LR`: one subgraph per process,
 * one node per stage (rectangle = work, rounded = review, hexagon = test,
 * diamond = gate, pill = wait), solid arrows for the order of the stages,
 * dotted arrows back for rework, and thick labelled arrows for dependencies
 * between deliverables ("upstream → downstream", from the stage that must be
 * done to the stage that waits for it).
 */
export function scenarioToMermaid(scenario: Scenario): string {
  const out: string[] = [`%% ${mermaidLabel(scenario.name)}: process flows and dependencies`, 'flowchart LR'];
  const processes = Array.isArray(scenario.processes) ? scenario.processes : [];
  const nodeOf = new Map<string, string>();
  const key = (processId: string, stageId: string) => `${processId}\u0000${stageId}`;
  processes.forEach((proc, p) => {
    const pid = `p${p + 1}`;
    out.push(`  subgraph ${pid}["${mermaidLabel(proc.name)} · ${proc.kind === 'hardware' ? 'hardware' : 'digital'}"]`);
    out.push('    direction LR');
    const ids = proc.stages.map((stage, s) => {
      const id = `${pid}s${s + 1}`;
      if (!nodeOf.has(key(proc.id, stage.id))) nodeOf.set(key(proc.id, stage.id), id);
      out.push(`    ${mermaidNode(id, stage)}`);
      return id;
    });
    if (ids.length > 1) out.push(`    ${ids.join(' --> ')}`);
    proc.stages.forEach((stage, s) => {
      const target = stage.reworkTo !== undefined ? nodeOf.get(key(proc.id, stage.reworkTo)) : undefined;
      if (target) out.push(`    ${ids[s]} -.->|rework| ${target}`);
    });
    out.push('  end');
  });

  // Dependencies between deliverables, drawn between the stages of their processes.
  const deliverables = Array.isArray(scenario.project?.deliverables) ? scenario.project.deliverables : [];
  const edges = new Map<string, { from: string; to: string; labels: string[] }>();
  for (const d of deliverables) {
    const proc = processes.find((p) => p.id === d.processId);
    for (const dep of d.dependsOn ?? []) {
      const up = deliverables.find((x) => x.id === dep.deliverableId);
      const upProc = up ? processes.find((p) => p.id === up.processId) : undefined;
      if (!proc || !up || !upProc) continue;
      const fromStage = dep.upstreamStageId ?? upProc.stages[upProc.stages.length - 1]?.id;
      const toStage = dep.blockedStageId ?? proc.stages[0]?.id;
      const from = fromStage !== undefined ? nodeOf.get(key(upProc.id, fromStage)) : undefined;
      const to = toStage !== undefined ? nodeOf.get(key(proc.id, toStage)) : undefined;
      if (!from || !to) continue;
      const edge = edges.get(`${from}>${to}`) ?? { from, to, labels: [] };
      const label = `${mermaidLabel(up.name)} → ${mermaidLabel(d.name)}`;
      if (!edge.labels.includes(label)) edge.labels.push(label);
      edges.set(`${from}>${to}`, edge);
    }
  }
  for (const e of edges.values()) out.push(`  ${e.from} ==>|"${e.labels.join('<br/>')}"| ${e.to}`);
  return `${out.join('\n')}\n`;
}
