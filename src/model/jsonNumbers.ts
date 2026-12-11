/**
 * JSON has no Infinity or NaN (a milestone never reached is Infinity), so
 * they are written as tagged objects: `{ "$n": "∞" }`. Used wherever results
 * are written as text: the browser copy of the batch results and project files.
 */
const NON_FINITE: Record<string, number> = { '∞': Infinity, '-∞': -Infinity, nan: NaN };

/** `JSON.stringify` replacer: a number that is not finite becomes a tagged object. */
export function nonFiniteReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return { $n: Number.isNaN(value) ? 'nan' : value > 0 ? '∞' : '-∞' };
  }
  return value;
}

/** `JSON.parse` reviver: the reverse of `nonFiniteReplacer`. */
export function nonFiniteReviver(_key: string, value: unknown): unknown {
  if (typeof value === 'object' && value !== null && '$n' in value) {
    const tag = (value as { $n: unknown }).$n;
    if (typeof tag === 'string' && tag in NON_FINITE) return NON_FINITE[tag];
  }
  return value;
}
