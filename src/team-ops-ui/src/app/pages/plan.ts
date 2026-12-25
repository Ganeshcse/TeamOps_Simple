import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../api';
import { MonitoredItem, PlanInput, PlanMember, PlanResult, PlanWhatIf, Resource } from '../models';
import { ATTENTION_FLAG, Context, PLAN_STATUS, Toasts, fmtHours, longDate, shortDate } from '../state';

/**
 * Feature Planner: when can an Epic / Feature / Story be completed, with which people and how much of their time?
 * The plan is stored in TeamOps only - nothing is ever written to Azure DevOps.
 */
@Component({
  selector: 'app-plan',
  imports: [RouterLink],
  template: `
    <div class="page">
      <div class="page-head"><div class="grow">
        <h1>Feature Planner</h1>
        <div class="sub">Set a target date, choose who works on an Epic, Feature or Story and how much of their sprint goes to it, and see when it can finish.</div>
      </div></div>

      <div class="note" style="margin-bottom:14px">
        🔒 This is only a plan. It is saved in TeamOps and <b>never written to Azure DevOps</b>.
      </div>

      <div class="card">
        <div class="row">
          <label class="field">Work item id
            <input type="number" min="1" inputmode="numeric" [value]="idText()" (input)="idText.set(val($event))" (keydown.enter)="open()"
                   style="width:150px" placeholder="e.g. 118620" aria-label="Work item id">
          </label>
          <button class="primary" (click)="open()" [disabled]="!validId() || loading()" style="align-self:flex-end">
            @if (loading()) { <span class="spinner"></span> } Plan this item
          </button>
          @if (monitoredList().length) {
            <label class="field">or pick a monitored item
              <select (change)="pick($event)" aria-label="Monitored items" style="min-width:300px">
                <option value="">Select…</option>
                @for (m of monitoredList(); track m.item.workItemId) {
                  <option [value]="m.item.workItemId" [selected]="m.item.workItemId === currentId()">{{ m.item.workItemType }} {{ m.item.workItemId }} – {{ m.item.title }}</option>
                }
              </select>
            </label>
          }
        </div>
        <div class="muted small" style="margin-top:6px">The item and its children must have been fetched (Work Items page).</div>
      </div>

      @if (result(); as r) {
        <div class="card">
          <div class="row">
            <div class="grow">
              <h2 style="margin:0"><span class="badge b-info">{{ r.workItemType }}</span>
                @if (link(r.workItemId); as l) { <a [href]="l" target="_blank" rel="noopener">{{ r.workItemId }}</a> } @else { {{ r.workItemId }} }
                – {{ r.title }}</h2>
              <div class="muted small">State {{ r.state }} · {{ r.effort.percentComplete }}% complete · {{ r.effort.openStories }} of {{ r.effort.totalStories }} stories open</div>
            </div>
            <a class="btn" routerLink="/work-items" [queryParams]="{ id: r.workItemId }">⌥ Work items</a>
          </div>

          <div class="row" style="margin-top:12px; align-items:flex-end">
            <label class="field">Team (sprints &amp; people)
              <select (change)="setTeam($event)" aria-label="Team" style="min-width:200px">
                <option value="">None</option>
                @for (t of ctx.teams(); track t.teamId) { <option [value]="t.teamId" [selected]="t.teamId === teamId()">{{ t.name }}</option> }
              </select>
            </label>
            <label class="field">Target date
              <input type="date" [value]="targetDate() ?? ''" (change)="setTarget($event)" aria-label="Target date">
            </label>
            <label class="field">Start date <span class="small">(blank = today)</span>
              <input type="date" [value]="startDate() ?? ''" (change)="setStart($event)" aria-label="Start date">
            </label>
            <label class="field" title="Share of a person's sprint capacity assumed for people you add. The rest goes to tech debt, production support and unplanned work.">Default allocation %
              <input type="number" min="1" max="100" step="5" [value]="defaultPct()" (input)="setDefaultPct($event)" style="width:90px" aria-label="Default allocation percent">
            </label>
            <span class="grow"></span>
            @if (dirty()) { <span class="badge b-warn">unsaved changes</span> }
            <button class="primary" (click)="save()" [disabled]="saving() || !dirty()">💾 Save plan</button>
            <button (click)="reload()" [disabled]="!dirty()" title="Discard changes and go back to the saved plan">Discard</button>
            @if (exists()) { <button class="danger" (click)="remove()" title="Delete the saved plan (nothing changes in Azure DevOps)">Delete plan</button> }
          </div>
          @if (!targetDate() && r.adoTargetDate) {
            <div class="muted small" style="margin-top:6px">No plan target set: using the item's target date from Azure DevOps ({{ long(r.adoTargetDate) }}).</div>
          }
        </div>

        <div class="tiles">
          <div class="tile"><div class="k">Remaining effort</div><div class="v">{{ hours(r.effort.remainingHours) }}</div>
            <div class="s">{{ hours(r.effort.completedHours) }} done · {{ r.effort.openTasks }} open task(s)</div></div>
          <div class="tile"><div class="k">Capacity until target</div><div class="v">{{ r.targetDate ? hours(r.capacityUntilTarget) : '–' }}</div>
            <div class="s">{{ r.targetDate ? 'by ' + long(r.targetDate) + (r.targetSource === 'Azure DevOps' ? ' (ADO)' : '') : 'no target date' }}
              @if (r.targetDate && r.effort.remainingHours > 0) { <br>wants ≥ {{ hours(r.capacityNeededWithBuffer) }} incl. {{ r.bufferPercent }}% buffer }</div></div>
          <div class="tile" [class.hot]="r.status === 'Late' || r.status === 'NoCapacity'" [class.warm]="r.status === 'AtRisk'">
            <div class="k">Projected completion</div><div class="v" style="font-size:20px">{{ r.projectedCompletion ? long(r.projectedCompletion) : '–' }}</div>
            <div class="s"><span class="badge" [class]="status(r.status).cls">{{ status(r.status).label }}</span>
              @if (r.daysVsTarget !== null) { {{ r.daysVsTarget > 0 ? r.daysVsTarget + ' day(s) after target' : r.daysVsTarget < 0 ? -r.daysVsTarget + ' day(s) before target' : 'on the target day' }} }</div></div>
          <div class="tile" [class.warm]="(r.additionalResourcesNeeded ?? 0) > 0"><div class="k">Resources to add</div>
            <div class="v">{{ r.additionalResourcesNeeded ?? '–' }}</div>
            <div class="s">@if (r.hoursPerExtraResource !== null) { one more person ≈ {{ hours(r.hoursPerExtraResource) }} until target at {{ r.defaultAllocationPct }}% } @else { needs a target date }</div></div>
          <div class="tile" [class.hot]="r.attention.needingAttention > 0"><div class="k">Stories needing attention</div>
            <div class="v">{{ r.attention.needingAttention }} <span class="muted" style="font-size:14px">/ {{ r.effort.openStories }}</span></div>
            <div class="s">{{ r.attention.notAssigned }} not assigned · {{ r.attention.effortOvershoot }} overshoot SP</div></div>
        </div>

        <div class="note" [class.bad]="r.status === 'Late' || r.status === 'NoCapacity'" [class.warn]="r.status === 'AtRisk'" style="margin-bottom:14px">
          {{ r.recommendation }}
        </div>

        <div class="card">
          <h2>Who works on it, and how much of their time</h2>
          <p class="muted small" style="margin-top:-6px">
            Not all of a person's sprint goes to feature work – some is tech debt, production support or unplanned items. Enter the <b>allocation %</b> per person;
            the table shows the <b>hours that person can give to this work in each sprint</b> (hours per day × allocation × available days, minus public holidays and adhoc leave).
          </p>

          <div class="table-wrap">
            <table>
              <thead><tr>
                <th>Resource</th><th class="num">h/day</th><th class="num" style="width:120px">Allocation %</th>
                @for (c of r.columns; track c.sprintId + c.name) {
                  <th class="num" [title]="long(c.from) + ' – ' + long(c.to)">{{ c.name }}<div class="small muted" style="text-transform:none">{{ date(c.from) }}–{{ date(c.to) }} · {{ c.workingDays }}d</div></th>
                }
                <th class="num">Total</th><th class="num">Until target</th><th></th>
              </tr></thead>
              <tbody>
                @for (m of members(); track m.resourceId) {
                  @let row = memberRow(m.resourceId);
                  <tr [style.opacity]="calculating() ? .6 : 1">
                    <td>{{ nameOf(m.resourceId) }}</td>
                    <td class="num">{{ row?.hoursPerDay ?? '–' }}</td>
                    <td class="num"><input type="number" min="1" max="100" step="5" [value]="m.allocationPct" (input)="setPct(m.resourceId, $event)"
                                           style="width:80px; text-align:right" [attr.aria-label]="'Allocation percent of ' + nameOf(m.resourceId)"></td>
                    @for (c of r.columns; track c.sprintId + c.name; let i = $index) { <td class="num">{{ row ? hours(row.hoursBySprint[i]) : '–' }}</td> }
                    <td class="num"><b>{{ row ? hours(row.totalHours) : '–' }}</b></td>
                    <td class="num">{{ row ? hours(row.hoursUntilTarget) : '–' }}</td>
                    <td><button class="danger" (click)="removeMember(m.resourceId)" [attr.aria-label]="'Remove ' + nameOf(m.resourceId)" title="Remove from the plan">✕</button></td>
                  </tr>
                } @empty {
                  <tr><td [attr.colspan]="r.columns.length + 6" class="muted">Nobody is planned yet. Add people below, or use the suggestions in “What if”.</td></tr>
                }
              </tbody>
              @if (members().length) {
                <tfoot><tr>
                  <th colspan="3">Total hours for this work</th>
                  @for (t of r.columnTotals; track $index) { <th class="num">{{ hours(t) }}</th> }
                  <th class="num">{{ hours(r.totalCapacityHours) }}</th><th class="num">{{ r.targetDate ? hours(r.capacityUntilTarget) : '–' }}</th><th></th>
                </tr></tfoot>
              }
            </table>
          </div>

          <div class="row" style="margin-top:10px">
            <label class="field">Add a person
              <select #adder aria-label="Add a person" style="min-width:260px">
                <option value="">Select a team member…</option>
                @for (p of addable(); track p.resourceId) { <option [value]="p.resourceId">{{ p.displayName }}</option> }
              </select>
            </label>
            <button (click)="addMember(+adder.value); adder.value = ''" style="align-self:flex-end" [disabled]="!adder.value">＋ Add at {{ defaultPct() }}%</button>
            @if (!teamId()) { <span class="muted small" style="align-self:flex-end">Select a team to list its members.</span> }
          </div>
        </div>

        <div class="card">
          <h2>What if…</h2>
          <p class="muted small" style="margin-top:-6px">
            Each row is a separate experiment on the plan above (rows are not combined).
            <b>− Remove</b>: what happens if that person is taken off the plan. <b>＋ Add</b>: what happens if that team member joins at {{ defaultPct() }}%.
            “Change” compares the new completion date with the current one. If removing a person leaves <b>nobody</b> on the plan, there is no date, no change and 0 h of capacity.
          </p>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Change</th><th>Person</th><th class="num">Allocation</th><th>Projected completion</th><th class="num">Change</th><th>Result</th><th class="num">Capacity until target</th><th></th></tr></thead>
              <tbody>
                @for (w of r.whatIf; track w.action + w.resourceId) {
                  <tr>
                    <td><span class="badge" [class]="w.action === 'Add' ? 'b-ok' : 'b-warn'">{{ w.action === 'Add' ? '＋ Add' : '− Remove' }}</span></td>
                    <td>{{ w.name }}</td>
                    <td class="num">{{ w.action === 'Add' ? 'adds ' + w.allocationPct + '%' : 'frees ' + w.allocationPct + '%' }}</td>
                    <td>{{ w.projectedCompletion ? long(w.projectedCompletion) : w.status === 'NoCapacity' ? 'nobody left to do the work' : 'not within a year' }}</td>
                    <td class="num" [style.color]="(w.daysChange ?? 0) < 0 ? 'var(--ok)' : (w.daysChange ?? 0) > 0 ? 'var(--bad)' : ''">
                      {{ w.daysChange === null ? 'n/a' : w.daysChange === 0 ? 'no change' : (w.daysChange > 0 ? '+' : '') + w.daysChange + ' day(s)' }}</td>
                    <td><span class="badge" [class]="status(w.status).cls">{{ w.status === 'NoCapacity' ? 'Nobody left on the plan' : status(w.status).label }}</span></td>
                    <td class="num">{{ r.targetDate ? hours(w.capacityUntilTarget) : '–' }}</td>
                    <td><button (click)="apply(w)">{{ w.action === 'Add' ? 'Add to plan' : 'Remove from plan' }}</button></td>
                  </tr>
                } @empty {
                  <tr><td colspan="8" class="muted">{{ teamId() ? 'No other team members to try.' : 'Select a team to see what-if options.' }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <h2>Stories needing attention</h2>
          <div class="row" style="margin-bottom:10px">
            <span class="badge b-bad">{{ r.attention.notAssigned }} not assigned</span>
            <span class="badge b-warn">{{ r.attention.notClosedAsPerSp }} not closed as per SP</span>
            <span class="badge b-warn">{{ r.attention.notStarted }} not started</span>
            <span class="badge b-warn">{{ r.attention.notProgressing }} not progressing</span>
            <span class="badge b-bad">{{ r.attention.effortOvershoot }} tasks overshoot SP</span>
            <span class="badge b-violet">{{ r.attention.carriedOver }} carried over</span>
            <span class="badge b-grey">{{ r.attention.noStoryPoints }} without SP</span>
            <span class="badge b-grey">{{ r.attention.noTasks }} without tasks</span>
          </div>
          @if (r.attentionStories.length === 0) {
            <div class="muted">All open stories look healthy.</div>
          } @else {
            <div class="table-wrap">
              <table>
                <thead><tr><th>Story</th><th>State</th><th>Assigned to</th><th class="num">SP</th><th class="num">Hours left</th><th>Sprint</th><th>Why</th></tr></thead>
                <tbody>
                  @for (s of r.attentionStories; track s.id) {
                    <tr>
                      <td>@if (link(s.id); as l) { <a [href]="l" target="_blank" rel="noopener">{{ s.id }}</a> } @else { {{ s.id }} } {{ s.title }}</td>
                      <td><span class="badge b-grey">{{ s.state }}</span></td>
                      <td>{{ s.assignedTo ?? '–' }}</td>
                      <td class="num">{{ s.storyPoints ?? '–' }}</td>
                      <td class="num">{{ hours(s.remainingHours) }}</td>
                      <td>{{ s.sprint ?? '–' }}</td>
                      <td>
                        @for (f of s.flags; track f) { <span class="badge" [class]="flag(f).cls">{{ flag(f).label }}</span> }
                        @for (d of s.details; track d) { <div class="small muted">{{ d }}</div> }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>

        @if (r.notes.length) {
          <div class="card">
            <h3>Assumptions &amp; notes</h3>
            <ul style="margin:0; padding-left:18px">@for (n of r.notes; track n) { <li>{{ n }}</li> }</ul>
          </div>
        }
      } @else if (loading()) {
        <div class="card empty"><span class="spinner"></span> Loading…</div>
      } @else {
        <div class="card empty">Enter a work item id (or pick a monitored item) to plan it.</div>
      }
    </div>
  `,
})
export class Plan {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  protected readonly ctx = inject(Context);

  /** Optional ?id=123 query parameter (component input binding). */
  readonly id = input<string>();

  protected readonly hours = fmtHours;
  protected readonly date = shortDate;
  protected readonly long = longDate;
  protected readonly status = (s: string) => PLAN_STATUS[s] ?? { label: s, cls: 'b-grey' };
  protected readonly flag = (f: string) => ATTENTION_FLAG[f] ?? { label: f, cls: 'b-grey' };

  protected readonly idText = signal('');
  protected readonly currentId = signal<number | null>(null);
  protected readonly loading = signal(false);
  protected readonly calculating = signal(false);
  protected readonly saving = signal(false);
  protected readonly dirty = signal(false);
  protected readonly exists = signal(false);
  protected readonly result = signal<PlanResult | null>(null);
  protected readonly monitoredList = signal<MonitoredItem[]>([]);
  protected readonly teamResources = signal<Resource[]>([]);

  // the plan being edited
  protected readonly teamId = signal<number | null>(null);
  protected readonly targetDate = signal<string | null>(null);
  protected readonly startDate = signal<string | null>(null);
  protected readonly defaultPct = signal(60);
  protected readonly members = signal<PlanMember[]>([]);

  protected readonly validId = computed(() => /^\d+$/.test(this.idText().trim()) && Number(this.idText()) > 0);
  protected readonly addable = computed(() => {
    const inPlan = new Set(this.members().map((m) => m.resourceId));
    return this.teamResources().filter((r) => r.isActive && !inPlan.has(r.resourceId));
  });

  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;

  constructor() {
    this.api.monitored().subscribe((l) => this.monitoredList.set(l));
    effect(() => {
      const q = this.id();
      if (q && /^\d+$/.test(q) && Number(q) !== untracked(this.currentId)) { this.idText.set(q); this.open(); }
    });
  }

  protected val(e: Event) { return (e.target as HTMLInputElement).value; }
  protected link(id: number) { return this.ctx.adoLink(id); }
  protected pick(e: Event) {
    const v = (e.target as HTMLSelectElement).value;
    if (v) { this.idText.set(v); this.open(); }
  }

  protected memberRow(id: number) { return this.result()?.members.find((m) => m.resourceId === id) ?? null; }
  protected nameOf(id: number) {
    return this.memberRow(id)?.name ?? this.teamResources().find((r) => r.resourceId === id)?.displayName ?? `#${id}`;
  }

  // ------------------------------------------------------------ load / save
  protected open() {
    if (!this.validId()) return;
    this.currentId.set(Number(this.idText().trim()));
    this.reload();
  }

  protected reload() {
    const id = this.currentId();
    if (id === null) return;
    this.loading.set(true);
    this.result.set(null);
    this.api.plan(id).subscribe({
      next: (stored) => {
        this.exists.set(stored.exists);
        const i = stored.input;
        this.teamId.set(i.teamId ?? this.ctx.teamId());
        this.targetDate.set(i.targetDate);
        this.startDate.set(i.startDate);
        this.defaultPct.set(i.defaultAllocationPct);
        this.members.set(i.resources);
        this.dirty.set(false);
        this.loadTeamResources();
        this.calculate();
      },
      error: () => this.loading.set(false),
    });
  }

  private loadTeamResources() {
    const t = this.teamId();
    if (t === null) { this.teamResources.set([]); return; }
    this.api.resources(t).subscribe((r) => this.teamResources.set(r));
  }

  private input(): PlanInput {
    return { teamId: this.teamId(), targetDate: this.targetDate(), startDate: this.startDate(), defaultAllocationPct: this.defaultPct(), resources: this.members() };
  }

  private calculate() {
    const id = this.currentId();
    if (id === null) return;
    const seq = ++this.seq;
    this.calculating.set(true);
    this.api.calculatePlan(id, this.input()).subscribe({
      next: (r) => {
        if (seq !== this.seq) return;   // a newer calculation is on its way
        this.result.set(r);
        this.calculating.set(false);
        this.loading.set(false);
      },
      error: () => { if (seq === this.seq) { this.calculating.set(false); this.loading.set(false); } },
    });
  }

  /** Re-calculates shortly after the last edit, so typing a percentage does not fire a request per key. */
  private changed() {
    this.dirty.set(true);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.calculate(), 350);
  }

  protected save() {
    const id = this.currentId();
    if (id === null) return;
    this.saving.set(true);
    this.api.savePlan(id, this.input()).subscribe({
      next: () => { this.saving.set(false); this.dirty.set(false); this.exists.set(true); this.toasts.ok('Plan saved (TeamOps only – Azure DevOps was not changed).'); },
      error: () => this.saving.set(false),
    });
  }

  protected remove() {
    const id = this.currentId();
    if (id === null || !confirm('Delete the saved plan for this item? Nothing changes in Azure DevOps.')) return;
    this.api.deletePlan(id).subscribe(() => { this.toasts.info('Plan deleted.'); this.reload(); });
  }

  // ------------------------------------------------------------ edits
  protected setTeam(e: Event) {
    const v = (e.target as HTMLSelectElement).value;
    this.teamId.set(v === '' ? null : Number(v));
    this.loadTeamResources();
    this.changed();
  }
  protected setTarget(e: Event) { this.targetDate.set(this.val(e) || null); this.changed(); }
  protected setStart(e: Event) { this.startDate.set(this.val(e) || null); this.changed(); }
  protected setDefaultPct(e: Event) {
    const n = Number(this.val(e));
    if (n >= 1 && n <= 100) { this.defaultPct.set(n); this.changed(); }
  }
  protected setPct(id: number, e: Event) {
    const n = Number(this.val(e));
    if (!(n >= 1 && n <= 100)) return;
    this.members.update((l) => l.map((m) => (m.resourceId === id ? { ...m, allocationPct: n } : m)));
    this.changed();
  }
  protected addMember(id: number) {
    if (!id || this.members().some((m) => m.resourceId === id)) return;
    this.members.update((l) => [...l, { resourceId: id, allocationPct: this.defaultPct() }]);
    this.changed();
  }
  protected removeMember(id: number) {
    this.members.update((l) => l.filter((m) => m.resourceId !== id));
    this.changed();
  }
  protected apply(w: PlanWhatIf) {
    if (w.action === 'Add') this.addMember(w.resourceId); else this.removeMember(w.resourceId);
  }
}
