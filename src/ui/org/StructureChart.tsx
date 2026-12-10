import { useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { hasTwoLeads } from '../../engine/org';
import type { Group, Organization, Person } from '../../engine/types';
import { ImpactGlyph, STALE_IMPACT_TEXT, highImpactText, useEntityImpact } from '../components';
import type { OrgSelection } from '../focusTarget';

export type Selection = OrgSelection;

export interface ChartProps {
  org: Organization;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  /** Person being dragged, if any. */
  dragId: string | null;
  onDragChange: (id: string | null) => void;
  /** `secondLead` undefined = keep the person's second lead. */
  onMove: (personId: string, groupId: string, secondLead?: string | null) => void;
}

const DRAG_TYPE = 'text/plain';

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

function PersonPill({ person, props }: { person: Person; props: ChartProps }) {
  const two = hasTwoLeads(person);
  const selected = props.selection?.kind === 'person' && props.selection.id === person.id;
  const notes = [two ? 'two leads' : null, person.shared ? 'shared' : null].filter(Boolean).join(', ');
  const impact = useEntityImpact(`org.people.${person.id}`);
  return (
    <button
      type="button"
      draggable
      data-person={person.id}
      className={`pill${two ? ' pill-two' : ''}${props.dragId === person.id ? ' pill-dragging' : ''}`}
      aria-pressed={selected}
      aria-label={`${person.name}, ${pct(person.allocation)} allocation${notes ? `, ${notes}` : ''}${
        impact.high > 0 ? `, ${highImpactText(impact.high)}${impact.stale ? ` (${STALE_IMPACT_TEXT})` : ''}` : ''
      }`}
      title={`${person.name}: ${pct(person.allocation)} of their time${two ? ', two leads (dashed outline)' : ''}${person.shared ? ', shared specialist' : ''}. Drag to move, or select and use “Move to…”.`}
      onClick={() => props.onSelect({ kind: 'person', id: person.id })}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, person.id);
        e.dataTransfer.effectAllowed = 'move';
        props.onDragChange(person.id);
      }}
      onDragEnd={() => props.onDragChange(null)}
    >
      <span className="pill-line">
        <span className="pill-name">{person.name}</span> <b>{pct(person.allocation)}</b>
        <ImpactGlyph summary={impact} className="pill-impact" />
      </span>
      {person.shared ? <small>shared</small> : null}
    </button>
  );
}

interface DropZoneProps {
  className: string;
  style?: CSSProperties;
  label: string;
  props: ChartProps;
  onDropPerson: (personId: string) => void;
  children: ReactNode;
}

function DropZone({ className, style, label, props, onDropPerson, children }: DropZoneProps) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={`${className}${over && props.dragId ? ' drop-over' : ''}`}
      style={style}
      data-drop={label}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!over) setOver(true);
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const id = e.dataTransfer.getData(DRAG_TYPE) || props.dragId;
        props.onDragChange(null);
        if (id) onDropPerson(id);
      }}
    >
      {children}
    </div>
  );
}

function GroupButton({
  group,
  sub,
  variant,
  props,
}: {
  group: Group;
  sub: string;
  variant: '' | 'gbox-root' | 'gbox-dark';
  props: ChartProps;
}) {
  const selected = props.selection?.kind === 'group' && props.selection.id === group.id;
  return (
    <button
      type="button"
      className={`gbox ${variant}`}
      aria-pressed={selected}
      data-group={group.id}
      onClick={() => props.onSelect({ kind: 'group', id: group.id })}
    >
      <span className="gbox-name">{group.name}</span>
      <small>{sub}</small>
    </button>
  );
}

function peopleCount(n: number): string {
  return n === 1 ? '1 person' : `${n} people`;
}

// ---------------------------------------------------------------------------
// Matrix: function groups across, project groups down
// ---------------------------------------------------------------------------

export function MatrixChart(props: ChartProps) {
  const { org } = props;
  const root = org.groups.find((g) => g.parentId === null);
  const projects = org.groups.filter((g) => g.kind === 'project');
  const projectIds = new Set(projects.map((g) => g.id));
  const columns = org.groups.filter((g) => g.parentId !== null && g.kind !== 'project');
  const columnIds = new Set(columns.map((g) => g.id));
  // People whose primary group is the top group or a project have no column of their own.
  const strays = org.people.filter((p) => !columnIds.has(p.groupId));
  const colCount = columns.length + (strays.length > 0 ? 1 : 0);
  const rowOf = (p: Person): string | null => {
    if (projectIds.has(p.groupId)) return p.groupId;
    return p.secondLeadGroupId && projectIds.has(p.secondLeadGroupId) ? p.secondLeadGroupId : null;
  };

  // The "one lead only" band is shown when somebody is in it, and while
  // dragging so a person can be dropped out of every project. It is the last
  // band, so nothing above it moves when it appears.
  const anyUnassigned = org.people.some((p) => rowOf(p) === null);
  const rows: (Group | null)[] = anyUnassigned || props.dragId !== null ? [...projects, null] : projects;

  const style: CSSProperties = {
    gridTemplateColumns: `var(--mx-head, 108px) repeat(${Math.max(1, colCount)}, minmax(var(--mx-col, 112px), 1fr))`,
  };

  return (
    <div className="matrix" style={style}>
      {root ? (
        <div className="mx-root" style={{ gridColumn: '2 / -1' }}>
          <div>
            <GroupButton group={root} sub="approves gates" variant="gbox-root" props={props} />
          </div>
        </div>
      ) : null}
      {colCount > 0 ? <div style={{ gridColumn: 1 }} aria-hidden="true" /> : null}
      {Array.from({ length: colCount }, (_, i) => (
        <div
          key={i}
          aria-hidden="true"
          className={`mx-conn${colCount === 1 ? ' mx-conn-only' : i === 0 ? ' mx-conn-first' : i === colCount - 1 ? ' mx-conn-last' : ''}`}
        />
      ))}
      <div style={{ gridColumn: 1 }} />
      {columns.map((g) => (
        <div key={g.id}>
          <GroupButton
            group={g}
            sub={`${peopleCount(org.people.filter((p) => p.groupId === g.id).length)}${g.canApproveGates ? ' · approves' : ''}`}
            variant=""
            props={props}
          />
        </div>
      ))}
      {strays.length > 0 ? (
        <div>
          <div className="gbox gbox-plain">
            <span>No function group</span>
            <small>{peopleCount(strays.length)}</small>
          </div>
        </div>
      ) : null}

      {rows.map((project) => {
        const rowId = project ? project.id : null;
        const rowName = project ? project.name : 'no project lead';
        return (
          <div className="mx-band" key={rowId ?? 'none'} role="group" aria-label={project ? `Project ${project.name}` : 'No project lead'}>
            <div className="mx-rowhead">
              {project ? (
                <GroupButton group={project} sub={project.leadTitle.toLowerCase() || 'project lead'} variant="gbox-dark" props={props} />
              ) : (
                <div className="gbox gbox-plain" style={{ minHeight: 64 }}>
                  <span>One lead only</span>
                  <small>no project lead</small>
                </div>
              )}
            </div>
            {columns.map((g) => {
              const here = org.people.filter((p) => p.groupId === g.id && rowOf(p) === rowId);
              return (
                <DropZone
                  key={g.id}
                  className={`mx-cell${props.dragId ? ' mx-cell-target' : ''}`}
                  label={`${g.name} / ${rowName}`}
                  props={props}
                  onDropPerson={(id) => props.onMove(id, g.id, rowId)}
                >
                  {here.map((p) => (
                    <PersonPill key={p.id} person={p} props={props} />
                  ))}
                  {/* Only in empty cells, where it fits in the cell's reserved height: nothing moves when a drag starts. */}
                  {props.dragId && here.length === 0 ? <div className="drop-hint">Drop a person here</div> : null}
                </DropZone>
              );
            })}
            {strays.length > 0 ? (
              <div className="mx-cell">
                {strays
                  .filter((p) => rowOf(p) === rowId)
                  .map((p) => (
                    <PersonPill key={p.id} person={p} props={props} />
                  ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reporting tree
// ---------------------------------------------------------------------------

const MAX_PILL_ROWS = 6;

function TreeNode({
  group,
  props,
  seen,
  siblings,
}: {
  group: Group;
  props: ChartProps;
  seen: ReadonlySet<string>;
  /** Groups side by side at this level, this one included. */
  siblings: number;
}) {
  const { org } = props;
  const isRoot = group.parentId === null;
  const members = org.people.filter((p) => p.groupId === group.id);
  const children = org.groups.filter((g) => g.parentId === group.id && !seen.has(g.id));
  const nextSeen = new Set([...seen, group.id]);
  // Fewer pill columns per group when more groups share the row, so the usual structures fit without scrolling.
  const maxCols = siblings >= 4 ? 1 : siblings === 3 ? 2 : 3;
  // A big group gets more columns so it is never more than about six rows tall.
  const cols = Math.max(Math.min(maxCols, Math.max(1, members.length)), Math.ceil(members.length / MAX_PILL_ROWS));
  const seconds = org.people.filter((p) => p.secondLeadGroupId === group.id).length;
  const sub = isRoot
    ? 'approves gates'
    : group.kind === 'project' && members.length === 0
      ? `second lead for ${peopleCount(seconds)}`
      : `${peopleCount(members.length)}${group.canApproveGates ? ' · approves gates' : ''}`;
  const style: CSSProperties & Record<'--cols', number> = { '--cols': cols };

  return (
    <div className="tree-node">
      <DropZone
        className={`tgroup${isRoot && members.length === 0 ? ' tgroup-root' : ''}`}
        label={group.name}
        props={props}
        onDropPerson={(id) => props.onMove(id, group.id)}
      >
        <GroupButton group={group} sub={sub} variant={isRoot ? 'gbox-root' : ''} props={props} />
        {members.length > 0 ? (
          <div className="tgroup-people" style={style}>
            {members.map((p) => (
              <PersonPill key={p.id} person={p} props={props} />
            ))}
          </div>
        ) : isRoot ? null : (
          <div className="tgroup-empty">
            {props.dragId ? 'Drop a person here' : group.kind === 'project' ? 'No one full-time' : 'Nobody yet'}
          </div>
        )}
      </DropZone>
      {children.length > 0 ? (
        <div className="tree-children">
          {children.map((c) => (
            <div className="tree-branch" key={c.id}>
              <TreeNode group={c} props={props} seen={nextSeen} siblings={children.length} />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function TreeChart(props: ChartProps) {
  const { org } = props;
  const ids = new Set(org.groups.map((g) => g.id));
  // The top group, plus any group whose parent is missing (shown so it can be fixed).
  const tops = org.groups.filter((g) => g.parentId === null || !ids.has(g.parentId));
  return (
    <div className="tree">
      {tops.map((g) => (
        <div key={g.id} style={{ padding: '0 8px' }}>
          <TreeNode group={g} props={props} seen={new Set()} siblings={tops.length} />
        </div>
      ))}
    </div>
  );
}
