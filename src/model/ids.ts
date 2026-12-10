let counter = 0;

/** A short id that is unique within this browser session and very unlikely to collide across sessions. */
export function newId(prefix = 'id'): string {
  counter += 1;
  const random = Math.random().toString(36).slice(2, 8);
  const time = Date.now().toString(36).slice(-4);
  return `${prefix}-${time}${random}${counter.toString(36)}`;
}

/** Lower-case, dash-separated form of a label, for deterministic ids. */
export function slug(text: string): string {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s === '' ? 'x' : s;
}
