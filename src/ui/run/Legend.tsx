import type { Overlay } from './runStore';

function Tok({ kind, state, rework }: { kind: 'hw' | 'sw'; state: string; rework?: boolean }) {
  return <span aria-hidden="true" className={`rv-tok rv-token-${kind} rv-token-${state}${rework ? ' rv-token-rework' : ''}`} />;
}

function Bar({ state, rework }: { state: string; rework?: boolean }) {
  return <span aria-hidden="true" className={`rv-seg rv-seg-legend rv-token-sw rv-token-${state}${rework ? ' rv-seg-rework' : ''}`} />;
}

/** Key to the token (map) or bar (timeline) encodings. Shape is the item kind; fill is the state. */
export function Legend({ overlay }: { overlay: Overlay }) {
  if (overlay === 'timeline') {
    return (
      <ul className="rv-legend" aria-label="Legend">
        <li><span aria-hidden="true" className="rv-seg rv-seg-legend rv-token-hw rv-token-active" />Hardware, worked on</li>
        <li><Bar state="active" />Digital, worked on</li>
        <li><Bar state="queued" />In queue</li>
        <li><Bar state="blocked" />Blocked by a dependency</li>
        <li><Bar state="waiting" />Lead time or approval</li>
        <li><Bar state="handoff" />Hand-off</li>
        <li><Bar state="active" rework />Rework pass</li>
        <li><span aria-hidden="true" className="rv-plan rv-plan-legend" />Plan</li>
        <li><span aria-hidden="true" className="rv-legend-line rv-legend-target" />Target</li>
        <li><span aria-hidden="true" className="rv-legend-diamond" />Milestone</li>
      </ul>
    );
  }
  return (
    <ul className="rv-legend" aria-label="Legend">
      <li><Tok kind="hw" state="active" />Hardware</li>
      <li><Tok kind="sw" state="active" />Digital</li>
      <li><Tok kind="sw" state="queued" />In queue</li>
      <li><Tok kind="sw" state="blocked" />Blocked</li>
      <li><Tok kind="hw" state="waiting" />Lead time or approval</li>
      <li><Tok kind="sw" state="handoff" />In hand-off</li>
      <li><Tok kind="hw" state="active" rework />Rework</li>
      <li><Tok kind="sw" state="not-started" />Not started</li>
      <li><Tok kind="sw" state="done" />Done</li>
      <li>
        <svg aria-hidden="true" width="18" height="8" viewBox="0 0 18 8">
          <path d="M1 4H11" className="rv-legend-stub" />
          <path d="M11 1 17 4 11 7Z" className="rv-head" />
        </svg>
        Needs another item (select one for the route)
      </li>
    </ul>
  );
}
