import { Component, computed, effect, inject, signal } from '@angular/core';
import { Api } from '../api';
import { StoryFlag, StoryMonitor, SprintMonitor, TaskMonitor } from '../models';
import { ContextBar } from '../shared/context-bar';
import { Context, Toasts, ago, fmtHours, shortDate } from '../state';

interface FlagInfo { key: StoryFlag; code: string; label: string; cls: string; hint: string; }

const FLAGS: FlagInfo[] = [
  { key: 'NotClosedAsPerSP', code: 'a', label: 'Not closed as per SP', cls: 'b-warn',
    hint: 'Story is still open although the effort logged has reached its story-point budget, or all of its tasks are done.' },
  { key: 'TasksExceedSP', code: 'a', label: 'Tasks > SP', cls: 'b-warn',
    hint: 'The story has more tasks than story points.' },
  { key: 'TaskEffortOvershoot', code: 'b', label: 'Effort over SP', cls: 'b-bad',
    hint: 'Logged + remaining task hours exceed the story-point budget (SP x hours per SP).' },
  { key: 'AtRisk', code: 'c', label: 'At risk', cls: 'b-bad',
    hint: 'Likely not to finish by sprint end – see the reasons in the expanded row.' },
  { key: 'TasksAddedMidSprint', code: 'd', label: 'Tasks added', cls: 'b-violet',
    hint: 'Tasks were added to the story after the planning days (day 1 and 2 are excluded).' },
  { key: 'AdhocPulledIn', code: 'e', label: 'Adhoc story', cls: 'b-violet',
    hint: 'Story was pulled into the sprint after the planning days.' },
];
const FLAG_BY_KEY = Object.fromEntries(FLAGS.map((f) => [f.key, f])) as Record<StoryFlag, FlagInfo>;

@Component({
  selector: 'app-dashboard',
  imports: [ContextBar],
  template: `
    <div class="page">
      <div class="page-head">
        <div class="grow">
          <h1>Sprint Monitor</h1>
          <div class="sub">Stories, tasks and capacity of a team sprint, with the risk highlights.</div>
        </div>
        <button class="primary" (click)="sync()" [disabled]="!ctx.sprintId() || syncing()">
          @if (syncing()) { <span class="spinner"></span> Fetching… } @else { ⟳ Fetch from Azure DevOps }
        </button>
      </div>

      <div class="row" style="align-items:flex-end; gap:16px">
        <app-context-bar />
        <label class="field" style="margin-bottom:14px">Resource
          <select [value]="resource()" (change)="resource.set(val($event))" aria-label="Resource filter">
            <option value="">All resources</option>
            @for (n of resourceNames(); track n) { <option [value]="n" [selected]="n === resource()">{{ n }}</option> }
          </select>
        </label>
      </div>

      @if (!ctx.sprintId()) {
        <div class="card empty">Select a team and sprint. If the lists are empty, open <b>Sync &amp; Settings</b> to fetch teams and sprints.</div>
      } @else if (loading() && !data()) {
        <div class="card empty"><span class="spinner"></span> Loading…</div>
      } @else if (data(); as d) {

        <div class="card">
          <div class="row">
            <div>
              <b>{{ d.sprint.name }}</b> <span class="muted">· {{ d.sprint.teamName }}</span><br>
              <span class="muted small">{{ date(d.sprint.start) }} – {{ date(d.sprint.finish) }}
                · working day {{ d.sprint.elapsedWorkingDays }} of {{ d.sprint.workingDays }}
                · <b>{{ d.sprint.remainingWorkingDays }}</b> working day(s) left including today
                @if (d.sprint.day2Cutoff) { · planning window ends {{ date(d.sprint.day2Cutoff) }} }
                @if (d.sprint.holidays.length) { · public holiday(s) excluded: {{ holidayText(d) }} }</span>
            </div>
            <div class="grow" style="max-width:340px; margin-left:auto">
              <div class="bar" [class.warn]="d.sprint.remainingWorkingDays <= 2"><span [style.width.%]="timePct(d)"></span></div>
              <div class="muted small right">Last fetched: {{ lastSynced(d) }}</div>
            </div>
          </div>
          @if (d.summary.storyCount === 0 && d.summary.taskCount === 0) {
            <div class="note warn" style="margin-top:10px">No work items stored for this sprint yet. Press <b>Fetch from Azure DevOps</b>.</div>
          }
        </div>

        <div class="tiles">
          <div class="tile"><div class="k">Stories closed</div><div class="v">{{ d.summary.closedStories }} / {{ d.summary.storyCount }}</div>
            <div class="s">{{ d.summary.closedStoryPoints }} / {{ d.summary.totalStoryPoints }} story points</div></div>
          <div class="tile"><div class="k">Tasks closed</div><div class="v">{{ d.summary.closedTasks }} / {{ d.summary.taskCount }}</div>
            <div class="s">{{ hours(d.summary.completedHours) }} done · {{ hours(d.summary.remainingHours) }} left</div></div>
          <button class="tile" [class.on]="taskView() === 'risk' && tab() === 'tasks'" [class.hot]="d.summary.tasksAtRisk > 0" (click)="showTasks('risk')">
            <div class="k">Tasks at risk</div><div class="v">{{ d.summary.tasksAtRisk }}</div><div class="s">will not fit the assignee's capacity</div></button>
          <button class="tile" [class.on]="taskView() === 'new' && tab() === 'tasks'" (click)="showTasks('new')">
            <div class="k">Newly assigned tasks</div><div class="v">{{ d.summary.tasksNewlyAssigned }}</div><div class="s">last few days</div></button>
          <button class="tile" [class.on]="taskView() === 'stale' && tab() === 'tasks'" [class.warm]="d.summary.tasksStale > 0" (click)="showTasks('stale')">
            <div class="k">Stale tasks</div><div class="v">{{ d.summary.tasksStale }}</div><div class="s">in progress, not updated</div></button>
        </div>

        <h3>Highlights <span class="muted small">– click a tile to filter the stories</span></h3>
        <div class="tiles">
          @for (f of flags; track f.key) {
            <button class="tile" [class.on]="flag() === f.key && tab() === 'stories'" [class.hot]="count(d, f.key) > 0 && (f.key === 'AtRisk' || f.key === 'TaskEffortOvershoot')"
                    [class.warm]="count(d, f.key) > 0 && f.cls === 'b-warn'" [title]="f.hint" (click)="toggleFlag(f.key)">
              <div class="k">({{ f.code }}) {{ f.label }}</div>
              <div class="v">{{ f.key === 'TasksAddedMidSprint' ? d.summary.tasksAddedMidSprint : count(d, f.key) }}</div>
              <div class="s">{{ f.key === 'TasksAddedMidSprint' ? 'tasks in ' + count(d, f.key) + ' stories' : 'stories' }}</div>
            </button>
          }
        </div>

        @if (resource() && d.resources.length > 0) {
          @for (r of d.resources; track r.name) {
            <div class="card">
              <h3 style="margin-bottom:2px">Capacity of {{ r.name }} – {{ d.sprint.name }}</h3>
              <div class="muted small" style="margin-bottom:10px">
                {{ r.enteredDays }} day(s) entered{{ r.isDefaultCapacity ? ' (default: all weekdays)' : '' }}
                @if (r.holidayDays) { − {{ r.holidayDays }} public holiday(s) }
                = <b>{{ r.effectiveDays }}</b> available day(s) × {{ r.hoursPerDay }} h per day
              </div>
              <div class="tiles" style="margin-bottom:0">
                <div class="tile" title="Available days x hours per day"><div class="k">Total available hours</div><div class="v">{{ hours(r.totalHours) }}</div><div class="s">for the whole sprint</div></div>
                <div class="tile" title="Adhoc leave days x hours per day"><div class="k">Adhoc leave</div><div class="v">− {{ hours(r.adhocLeaveHours) }}</div><div class="s">{{ r.adhocLeaveDays }} day(s){{ r.upcomingLeaveDays ? ', ' + r.upcomingLeaveDays + ' still ahead' : '' }}</div></div>
                <div class="tile" title="Total available hours - adhoc leave"><div class="k">Net capacity</div><div class="v">{{ hours(r.netCapacityHours) }}</div><div class="s">after adhoc leave</div></div>
                <div class="tile" [class.hot]="r.capacityLeftOriginal < 0" title="Net capacity - planned work (sum of the original estimates of the person's tasks)">
                  <div class="k">Capacity left (original)</div><div class="v">{{ hours(r.capacityLeftOriginal) }}</div><div class="s">net − planned {{ hours(r.plannedHours) }} (original estimates)</div></div>
                <div class="tile" [class.hot]="r.capacityLeftRecalculated < 0" title="Net capacity - current work (hours done + hours remaining)">
                  <div class="k">Capacity left (re-calculated)</div><div class="v">{{ hours(r.capacityLeftRecalculated) }}</div><div class="s">net − current {{ hours(r.currentLoadHours) }} (done + remaining)</div></div>
                <div class="tile" [class.hot]="r.atRisk" title="Available days x (working days left / working days in sprint) - upcoming leave, compared with open work"><div class="k">Time-left capacity</div><div class="v">{{ hours(r.remainingCapacityHours) }}</div><div class="s">vs {{ hours(r.remainingWorkHours) }} open work · {{ d.sprint.remainingWorkingDays }} day(s) left</div></div>
              </div>
            </div>
          }
        }

        <div class="tabs" role="tablist">
          <button role="tab" [class.on]="tab() === 'stories'" (click)="tab.set('stories')">Stories ({{ shownStories().length }})</button>
          <button role="tab" [class.on]="tab() === 'tasks'" (click)="tab.set('tasks')">Tasks ({{ shownTasks().length }})</button>
          <button role="tab" [class.on]="tab() === 'resources'" (click)="tab.set('resources')">Capacity by resource ({{ d.resources.length }})</button>
        </div>

        @if (tab() !== 'resources') {
          <div class="row" style="margin-bottom:10px">
            <input type="search" placeholder="Search id, title, person…" [value]="search()" (input)="search.set(val($event))" aria-label="Search" style="min-width:260px">
            @if (tab() === 'stories') {
              @if (flag(); as f) { <span class="badge b-info">Filter: {{ flagInfo(f).label }} <button class="link" (click)="flag.set(null)" aria-label="Clear filter">✕</button></span> }
              <label class="check"><input type="checkbox" [checked]="openOnly()" (change)="openOnly.set(chk($event))"> Open only</label>
            } @else {
              <select [value]="taskView()" (change)="taskView.set(val($event))" aria-label="Task view">
                <option value="all">All tasks</option><option value="open">Open tasks</option><option value="risk">At risk</option>
                <option value="new">Newly assigned</option><option value="stale">Stale</option><option value="added">Added mid-sprint</option>
              </select>
            }
          </div>
        }

        @switch (tab()) {
          @case ('stories') {
            <div class="card table-wrap" style="padding:0">
              <table>
                <thead><tr>
                  <th>ID</th><th>Story</th><th>State</th><th>Assignee</th><th class="num">SP</th><th class="num">Tasks</th>
                  <th>Effort vs SP budget</th><th>Last changed</th><th>Highlights</th>
                </tr></thead>
                <tbody>
                  @for (s of shownStories(); track s.id) {
                    <tr class="clickable" [class.row-risk]="s.flags.includes('AtRisk') || s.flags.includes('TaskEffortOvershoot')"
                        [class.row-warn]="!s.flags.includes('AtRisk') && !s.flags.includes('TaskEffortOvershoot') && s.flags.length > 0"
                        [class.row-closed]="s.isClosed" (click)="toggle(s.id)">
                      <td class="nowrap">{{ expanded().has(s.id) ? '▾' : '▸' }} @if (link(s.id); as l) { <a [href]="l" target="_blank" rel="noopener" (click)="$event.stopPropagation()">{{ s.id }}</a> } @else { {{ s.id }} }</td>
                      <td>{{ s.title }}@if (s.featureTitle) { <div class="muted small">↳ {{ s.featureTitle }}</div> }</td>
                      <td><span class="badge" [class]="stateCls(s.state, s.isClosed)">{{ s.state }}</span></td>
                      <td>{{ s.assignedTo ?? '–' }}</td>
                      <td class="num">{{ s.storyPoints ?? '–' }}</td>
                      <td class="num">{{ s.openTaskCount }} / {{ s.taskCount }}</td>
                      <td style="min-width:170px">
                        @if (s.budgetHours) {
                          <div class="bar" [class.over]="s.forecastHours > s.budgetHours"><span [style.width.%]="Math.min(100, s.forecastHours / s.budgetHours * 100)"></span></div>
                          <div class="small muted">{{ hours(s.completedHours) }} done + {{ hours(s.remainingHours) }} left = {{ hours(s.forecastHours) }} of {{ hours(s.budgetHours) }}</div>
                        } @else { <span class="small muted">{{ hours(s.forecastHours) }} (no SP)</span> }
                      </td>
                      <td class="nowrap" [title]="s.changedDate">{{ ago(s.changedDate) }}<div class="small muted">{{ s.changedBy }}</div></td>
                      <td>@for (f of s.flags; track f) { <span class="badge" [class]="flagInfo(f).cls" [title]="flagInfo(f).hint">{{ flagInfo(f).label }}@if (f === 'TasksAddedMidSprint') { ({{ s.tasksAddedMidSprint }}) }</span> }</td>
                    </tr>
                    @if (expanded().has(s.id)) {
                      <tr class="detail"><td colspan="9">
                        @if (s.riskReasons.length) { <div><b>Why at risk:</b><ul style="margin:4px 0 8px 18px; padding:0">@for (r of s.riskReasons; track r) { <li>{{ r }}</li> }</ul></div> }
                        @if (s.overshootHours) { <div class="small">Task effort overshoots the SP budget by <b>{{ hours(s.overshootHours) }}</b>.</div> }
                        @if (s.adhocPulledIn) { <div class="small">Pulled into the sprint on <b>{{ date(s.sprintEntryDate) }}</b> – after the planning window.</div> }
                        <table style="margin-top:8px"><thead><tr><th>Task</th><th>Title</th><th>State</th><th>Assignee</th><th class="num">Remaining</th><th class="num">Done</th><th>Notes</th></tr></thead><tbody>
                          @for (t of tasksOf(s.id); track t.id) {
                            <tr [class.row-closed]="t.isClosed"><td>{{ t.id }}</td><td>{{ t.title }}</td><td>{{ t.state }}</td><td>{{ t.assignedTo ?? '–' }}</td>
                              <td class="num">{{ hours(t.remainingHours) }}</td><td class="num">{{ hours(t.completedHours) }}</td>
                              <td>@if (t.atRisk) { <span class="badge b-bad" [title]="t.riskReason ?? ''">At risk</span> } @if (t.addedMidSprint) { <span class="badge b-violet">Added mid-sprint</span> } @if (t.isNewlyAssigned) { <span class="badge b-info">New</span> }</td></tr>
                          } @empty { <tr><td colspan="7" class="muted">No tasks under this story.</td></tr> }
                        </tbody></table>
                      </td></tr>
                    }
                  } @empty { <tr><td colspan="9" class="empty">No stories match.</td></tr> }
                </tbody>
              </table>
            </div>
          }
          @case ('tasks') {
            <div class="card table-wrap" style="padding:0">
              <table>
                <thead><tr><th>ID</th><th>Task</th><th>Story</th><th>State</th><th>Assignee</th><th class="num">Remaining</th><th class="num">Done</th><th>Last changed</th><th>Insights</th></tr></thead>
                <tbody>
                  @for (t of shownTasks(); track t.id) {
                    <tr [class.row-risk]="t.atRisk" [class.row-closed]="t.isClosed">
                      <td>@if (link(t.id); as l) { <a [href]="l" target="_blank" rel="noopener">{{ t.id }}</a> } @else { {{ t.id }} }</td>
                      <td>{{ t.title }}</td>
                      <td class="small">{{ t.parentTitle ?? '–' }}</td>
                      <td><span class="badge" [class]="stateCls(t.state, t.isClosed)">{{ t.state }}</span></td>
                      <td>{{ t.assignedTo ?? '–' }}</td>
                      <td class="num">{{ hours(t.remainingHours) }}</td>
                      <td class="num">{{ hours(t.completedHours) }}</td>
                      <td class="nowrap" [title]="t.changedDate">{{ ago(t.changedDate) }}<div class="small muted">{{ t.changedBy }}</div></td>
                      <td>
                        @if (t.atRisk) { <span class="badge b-bad" [title]="t.riskReason ?? ''">At risk</span><div class="small muted">{{ t.riskReason }}</div> }
                        @if (t.isNewlyAssigned) { <span class="badge b-info">Newly assigned {{ ago(t.assignedDate ?? t.createdDate) }}</span> }
                        @if (t.isStale) { <span class="badge b-warn">Stale</span> }
                        @if (t.addedMidSprint) { <span class="badge b-violet">Added mid-sprint</span> }
                      </td>
                    </tr>
                  } @empty { <tr><td colspan="9" class="empty">No tasks match.</td></tr> }
                </tbody>
              </table>
            </div>
          }
          @case ('resources') {
            <div class="card table-wrap" style="padding:0">
              <table>
                <thead><tr>
                  <th>Resource</th><th class="num">Hours / day</th><th class="num" title="Days entered − public holidays">Available days</th><th class="num">Total hours</th>
                  <th class="num">Adhoc leave</th><th class="num">Net capacity</th><th class="num" title="Sum of the original estimates of the person's tasks">Planned (original)</th>
                  <th class="num" title="Hours done + hours remaining">Current (done + left)</th>
                  <th class="num" title="Net capacity − planned">Capacity left (original)</th><th class="num" title="Net capacity − current">Capacity left (re-calculated)</th>
                  <th class="num" title="For the working days still ahead">Time-left capacity</th><th class="num">Open work</th><th style="min-width:130px">Load</th><th class="num">At risk</th></tr></thead>
                <tbody>
                  @for (r of d.resources; track r.name) {
                    <tr [class.row-risk]="r.atRisk">
                      <td>{{ r.name }}</td>
                      <td class="num">{{ r.hoursPerDay }}</td>
                      <td class="num">{{ r.effectiveDays }}@if (r.holidayDays) { <div class="small muted">{{ r.enteredDays }} − {{ r.holidayDays }} hol.</div> }
                        @if (r.isDefaultCapacity) { <span class="badge b-grey" title="No days entered – assumed available every working day">default</span> }</td>
                      <td class="num">{{ hours(r.totalHours) }}</td>
                      <td class="num">{{ r.adhocLeaveDays ? '− ' + hours(r.adhocLeaveHours) : '–' }}<div class="small muted">{{ r.adhocLeaveDays ? r.adhocLeaveDays + ' d' : '' }}</div></td>
                      <td class="num">{{ hours(r.netCapacityHours) }}</td>
                      <td class="num">{{ hours(r.plannedHours) }}</td>
                      <td class="num">{{ hours(r.currentLoadHours) }}</td>
                      <td class="num" [style.color]="r.capacityLeftOriginal < 0 ? 'var(--bad)' : ''"><b>{{ hours(r.capacityLeftOriginal) }}</b></td>
                      <td class="num" [style.color]="r.capacityLeftRecalculated < 0 ? 'var(--bad)' : ''"><b>{{ hours(r.capacityLeftRecalculated) }}</b></td>
                      <td class="num">{{ hours(r.remainingCapacityHours) }}</td>
                      <td class="num">{{ hours(r.remainingWorkHours) }}</td>
                      <td><div class="bar" [class.over]="r.atRisk" [class.good]="!r.atRisk"><span [style.width.%]="Math.min(100, r.loadPercent)"></span></div>
                        <span class="small" [class.muted]="!r.atRisk">{{ r.loadPercent >= 999 ? 'no capacity' : r.loadPercent + '%' }}</span></td>
                      <td class="num">@if (r.atRiskTasks) { <span class="badge b-bad">{{ r.atRiskTasks }}</span> } @else { 0 }</td>
                    </tr>
                  } @empty { <tr><td colspan="14" class="empty">No team members yet – add them under Resources &amp; Capacity.</td></tr> }
                </tbody>
              </table>
            </div>
            <p class="muted small">Total hours = available days × hours per day. Net capacity = total − adhoc leave.
              Capacity left (original) = net − planned work (original estimates); capacity left (re-calculated) = net − current work (done + remaining).
              Time-left capacity covers only the working days still ahead and is compared with open work to flag tasks at risk (in-progress first, then priority).</p>
          }
        }

        <details class="card">
          <summary><b>How the numbers are calculated</b></summary>
          <ul>@for (a of assumptionList(d); track a[0]) { <li><b>{{ a[0] }}:</b> {{ a[1] }}</li> }</ul>
          <div class="muted small">Change the defaults in <code>appsettings.json → Monitor</code>.</div>
        </details>
      }
    </div>
  `,
})
export class Dashboard {
  protected readonly ctx = inject(Context);
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);

  protected readonly Math = Math;
  protected readonly flags = FLAGS;
  protected readonly hours = fmtHours;
  protected readonly ago = ago;
  protected readonly date = shortDate;

  protected readonly data = signal<SprintMonitor | null>(null);
  protected readonly loading = signal(false);
  protected readonly syncing = signal(false);
  protected readonly resource = signal('');
  protected readonly resourceNames = computed(() => this.data()?.allResourceNames ?? []);
  protected readonly tab = signal<'stories' | 'tasks' | 'resources'>('stories');
  protected readonly flag = signal<StoryFlag | null>(null);
  protected readonly taskView = signal('all');
  protected readonly search = signal('');
  protected readonly openOnly = signal(false);
  protected readonly expanded = signal<Set<number>>(new Set());

  constructor() {
    effect(() => {
      const id = this.ctx.sprintId();
      const res = this.resource();
      if (id === null) { this.data.set(null); return; }
      this.load(id, res);
    });
    effect(() => { this.ctx.sprintId(); this.resource.set(''); this.flag.set(null); this.expanded.set(new Set()); this.data.set(null); });
  }

  private seq = 0;

  private load(sprintId: number, resource: string) {
    const mine = ++this.seq;   // ignore responses of superseded requests
    this.loading.set(true);
    this.api.monitor(sprintId, resource || null).subscribe({
      next: (d) => {
        if (mine !== this.seq) return;
        this.data.set(d);
        this.loading.set(false);
      },
      error: () => { if (mine === this.seq) { this.data.set(null); this.loading.set(false); } },
    });
  }

  protected sync() {
    const id = this.ctx.sprintId();
    if (id === null) return;
    this.syncing.set(true);
    this.api.syncSprint(id).subscribe({
      next: (r) => { this.toasts.ok(r.message); this.syncing.set(false); this.load(id, this.resource()); },
      error: () => this.syncing.set(false),
    });
  }

  protected val(e: Event) { return (e.target as HTMLInputElement | HTMLSelectElement).value; }
  protected chk(e: Event) { return (e.target as HTMLInputElement).checked; }
  protected link(id: number) { return this.ctx.adoLink(id); }
  protected flagInfo(k: StoryFlag) { return FLAG_BY_KEY[k]; }
  protected count(d: SprintMonitor, k: StoryFlag): number {
    const s = d.summary;
    switch (k) {
      case 'NotClosedAsPerSP': return s.storiesNotClosedAsPerSp;
      case 'TasksExceedSP': return s.storiesTasksExceedSp;
      case 'TaskEffortOvershoot': return s.storiesTaskEffortOvershoot;
      case 'AtRisk': return s.storiesAtRisk;
      case 'TasksAddedMidSprint': return d.stories.filter((x) => x.flags.includes(k)).length;
      case 'AdhocPulledIn': return s.storiesAdhocPulledIn;
    }
  }
  protected timePct(d: SprintMonitor) { return d.sprint.workingDays ? Math.min(100, d.sprint.elapsedWorkingDays / d.sprint.workingDays * 100) : 0; }
  protected holidayText(d: SprintMonitor) { return d.sprint.holidays.map((h) => shortDate(h.date) + ' ' + h.name).join(', '); }
  protected lastSynced(d: SprintMonitor) { return d.lastSyncedOn ? ago(d.lastSyncedOn) : 'never'; }
  protected assumptionList(d: SprintMonitor) { return Object.entries(d.assumptions); }
  protected stateCls(state: string, closed: boolean) {
    if (closed) return 'b-ok';
    return /active|progress|doing|committed/i.test(state) ? 'b-info' : 'b-grey';
  }

  protected toggleFlag(k: StoryFlag) { this.tab.set('stories'); this.flag.update((c) => (c === k ? null : k)); }
  protected showTasks(view: string) { this.tab.set('tasks'); this.taskView.set(view); }
  protected toggle(id: number) {
    this.expanded.update((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  protected tasksOf(storyId: number): TaskMonitor[] { return (this.data()?.tasks ?? []).filter((t) => t.parentId === storyId); }

  private matches(q: string, ...parts: (string | number | null | undefined)[]) {
    return !q || parts.some((p) => String(p ?? '').toLowerCase().includes(q));
  }

  protected readonly shownStories = computed<StoryMonitor[]>(() => {
    const d = this.data();
    if (!d) return [];
    const q = this.search().trim().toLowerCase();
    const f = this.flag();
    return d.stories.filter((s) =>
      (!f || s.flags.includes(f)) && (!this.openOnly() || !s.isClosed) && this.matches(q, s.id, s.title, s.assignedTo, s.featureTitle, s.state));
  });

  protected readonly shownTasks = computed<TaskMonitor[]>(() => {
    const d = this.data();
    if (!d) return [];
    const q = this.search().trim().toLowerCase();
    const v = this.taskView();
    return d.tasks.filter((t) => {
      const ok = v === 'all' ? true : v === 'open' ? !t.isClosed : v === 'risk' ? t.atRisk && !t.isClosed
        : v === 'new' ? t.isNewlyAssigned : v === 'stale' ? t.isStale : v === 'added' ? t.addedMidSprint : true;
      return ok && this.matches(q, t.id, t.title, t.assignedTo, t.parentTitle, t.state);
    });
  });
}
