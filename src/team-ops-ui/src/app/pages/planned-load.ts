import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../api';
import { PlannedLoad, ResourcePlannedLoad } from '../models';
import { ContextBar } from '../shared/context-bar';
import { Context, fmtHours, longDate, shortDate } from '../state';

/**
 * Planned vs Assigned: for the selected sprint, what is REALLY assigned to each person (tasks) next to what the saved
 * Feature Planner plans would ADD. Read-only: it does not change the Sprint Monitor, capacity data or Azure DevOps.
 */
@Component({
  selector: 'app-planned-load',
  imports: [ContextBar, RouterLink],
  template: `
    <div class="page">
      <div class="page-head"><div class="grow">
        <h1>Planned vs Assigned</h1>
        <div class="sub">How loaded is each person in a sprint: what is really assigned today, and what the Feature Planner plans would still add.</div>
      </div></div>

      <app-context-bar />

      @if (loading() && !data()) {
        <div class="card empty"><span class="spinner"></span> Calculating…</div>
      } @else if (data(); as d) {
        <div class="tiles">
          <div class="tile"><div class="k">Sprint</div><div class="v" style="font-size:18px">{{ d.sprint.name }}</div>
            <div class="s">{{ date(d.sprint.start) }} – {{ date(d.sprint.finish) }} · {{ d.sprint.workingDays }} working days</div></div>
          <div class="tile"><div class="k">Capacity</div><div class="v">{{ hours(total('capacityHours')) }}</div><div class="s">after holidays and adhoc leave</div></div>
          <div class="tile"><div class="k">Assigned (real)</div><div class="v">{{ hours(total('assignedHours')) }}</div><div class="s">done + remaining of tasks in the sprint</div></div>
          <div class="tile"><div class="k">Planned, still to come</div><div class="v">{{ hours(total('plannedExtraHours')) }}</div><div class="s">from Feature Planner plans, not yet assigned</div></div>
          <div class="tile" [class.hot]="overCapacity() > 0"><div class="k">Over capacity</div><div class="v">{{ overCapacity() }}</div><div class="s">people whose assigned + planned exceeds capacity</div></div>
          <div class="tile" [class.warm]="overBooked() > 0"><div class="k">Over-booked days</div><div class="v">{{ overBooked() }}</div><div class="s">people whose plans ask for more than 100% of a day</div></div>
        </div>

        <div class="card table-wrap" style="padding:0">
          <table>
            <thead><tr>
              <th></th><th>Resource</th><th class="num" title="Available days x hours per day, minus adhoc leave">Capacity</th>
              <th class="num" title="Hours done + remaining of the person's tasks that belong to this sprint">Assigned</th>
              <th class="num" title="Allocation % x capacity on the sprint days inside each plan window">Planned</th>
              <th class="num" title="Planned hours not already covered by tasks assigned under the same item">To come</th>
              <th class="num">Assigned + to come</th><th class="num">Free</th><th style="min-width:200px">Load</th>
              <th class="num" title="Most of a single day that the plans together ask for">Peak day</th>
            </tr></thead>
            <tbody>
              @for (r of d.resources; track r.name) {
                <tr [class.row-risk]="isOver(r)" [class.row-warn]="!isOver(r) && r.peakAllocationPct > 100">
                  <td><button class="link" (click)="toggle(r)" [attr.aria-expanded]="isOpen(r)" [attr.aria-label]="(isOpen(r) ? 'Hide' : 'Show') + ' details of ' + r.name">{{ isOpen(r) ? '▾' : '▸' }}</button></td>
                  <td>{{ r.name }}@if (r.resourceId === null) { <span class="badge b-grey" title="Not registered on Resources & Capacity">not registered</span> }
                    <div class="small muted">{{ r.assignedTasks }} task(s) · {{ r.plans.length }} plan(s)</div></td>
                  <td class="num">{{ hours(r.capacityHours) }}@if (r.leaveHours) { <div class="small muted">leave {{ hours(r.leaveHours) }}</div> }</td>
                  <td class="num">{{ hours(r.assignedHours) }}<div class="small muted">{{ hours(r.assignedRemainingHours) }} left</div></td>
                  <td class="num">{{ hours(r.plannedHours) }}</td>
                  <td class="num"><b>{{ hours(r.plannedExtraHours) }}</b></td>
                  <td class="num"><b>{{ hours(r.combinedHours) }}</b></td>
                  <td class="num" [style.color]="r.freeHours < 0 ? 'var(--bad)' : ''">{{ hours(r.freeHours) }}</td>
                  <td>
                    <div class="stack-bar" [attr.aria-label]="r.name + ' load'">
                      <span class="seg a" [style.width.%]="seg(r, r.assignedHours)"></span><span class="seg p" [style.width.%]="seg(r, r.plannedExtraHours)"></span>
                      <span class="cap" [style.left.%]="capPos(r)"></span>
                    </div>
                    <div class="small" [style.color]="isOver(r) ? 'var(--bad)' : 'var(--muted)'">
                      @if (r.capacityHours <= 0 && r.combinedHours > 0) { no capacity in this sprint }
                      @else { assigned {{ r.assignedPercent }}% · with planned {{ r.combinedPercent }}% }
                    </div>
                  </td>
                  <td class="num" [style.color]="r.peakAllocationPct > 100 ? 'var(--bad)' : ''">{{ r.plans.length ? r.peakAllocationPct + '%' : '–' }}</td>
                </tr>
                @if (isOpen(r)) {
                  <tr class="detail"><td colspan="10">
                    <div class="stack">
                      <div>
                        <h3>Really assigned in {{ d.sprint.name }}</h3>
                        @if (r.stories.length === 0) { <div class="muted small">No tasks or stories assigned in this sprint.</div> }
                        @else {
                          <table>
                            <thead><tr><th>Story</th><th>State</th><th class="num">SP</th><th class="num">My tasks</th><th class="num">Done</th><th class="num">Left</th></tr></thead>
                            <tbody>
                              @for (s of r.stories; track s.storyId) {
                                <tr>
                                  <td style="min-width:260px">@if (s.storyId) { @if (link(s.storyId); as l) { <a [href]="l" target="_blank" rel="noopener">{{ s.storyId }}</a> } @else { {{ s.storyId }} } }
                                    {{ s.title }}</td>
                                  <td><span class="badge b-grey">{{ s.state }}</span></td>
                                  <td class="num">{{ s.storyPoints ?? '–' }}</td>
                                  <td class="num">{{ s.myTasks || 'none yet' }}</td>
                                  <td class="num">{{ hours(s.myDoneHours) }}</td><td class="num">{{ hours(s.myRemainingHours) }}</td>
                                </tr>
                              }
                            </tbody>
                          </table>
                        }
                      </div>
                      <div>
                        <h3>Planned in Feature Planner</h3>
                        @if (r.plans.length === 0) { <div class="muted small">No plan puts this person on work inside this sprint.</div> }
                        @else {
                          <table>
                            <thead><tr><th>Item</th><th>Plan window</th><th class="num">%</th><th class="num">Days</th><th class="num">Planned</th><th class="num">Already assigned</th><th class="num">To come</th></tr></thead>
                            <tbody>
                              @for (p of r.plans; track p.workItemId) {
                                <tr>
                                  <td style="min-width:260px"><span class="badge b-info">{{ p.workItemType }}</span>
                                    <a routerLink="/plan" [queryParams]="{ id: p.workItemId }" title="Open in Feature Planner">{{ p.workItemId }}</a> {{ p.title }}</td>
                                  <td class="nowrap">{{ long(p.windowStart) }} – {{ long(p.windowEnd) }}
                                    <div class="small muted">target from {{ p.targetSource }}</div></td>
                                  <td class="num">{{ p.allocationPct }}%</td><td class="num">{{ p.workingDays }}</td>
                                  <td class="num">{{ hours(p.plannedHours) }}</td><td class="num">{{ hours(p.alreadyAssignedHours) }}</td>
                                  <td class="num"><b>{{ hours(p.extraHours) }}</b></td>
                                </tr>
                              }
                            </tbody>
                          </table>
                        }
                      </div>
                    </div>
                  </td></tr>
                }
              } @empty {
                <tr><td colspan="10" class="muted">No people to show for this sprint.</td></tr>
              }
            </tbody>
          </table>
        </div>

        <div class="legend small muted">
          <span class="key a"></span> assigned (real) <span class="key p"></span> planned, still to come <span class="key c"></span> capacity
        </div>

        <div class="card">
          <h3>How to read this</h3>
          <ul style="margin:0; padding-left:18px">@for (n of d.notes; track n) { <li>{{ n }}</li> }</ul>
        </div>
      } @else if (!ctx.sprintId()) {
        <div class="card empty">Select a team and sprint.</div>
      }
    </div>
  `,
  styles: `
    .stack-bar { position: relative; display: flex; height: 10px; background: #e6eaf2; border-radius: 5px; overflow: visible; }
    .seg { display: block; height: 100%; }
    .seg:first-child { border-radius: 5px 0 0 5px; }
    .seg.a, .key.a { background: var(--brand); }
    .seg.p, .key.p { background: repeating-linear-gradient(45deg, #9b7fd6, #9b7fd6 4px, #c9b8ec 4px, #c9b8ec 8px); }
    .cap { position: absolute; top: -3px; bottom: -3px; width: 2px; background: #1d2433; }
    .key { display: inline-block; width: 12px; height: 10px; border-radius: 2px; margin: 0 4px 0 12px; vertical-align: middle; }
    .key.c { background: #1d2433; width: 2px; height: 14px; }
    .legend { margin: -4px 0 14px 4px; }
    .detail h3 { margin: 0 0 6px; }
  `,
})
export class PlannedLoadPage {
  private readonly api = inject(Api);
  protected readonly ctx = inject(Context);
  protected readonly hours = fmtHours;
  protected readonly date = shortDate;
  protected readonly long = longDate;

  protected readonly data = signal<PlannedLoad | null>(null);
  protected readonly loading = signal(false);
  protected readonly open = signal<ReadonlySet<string>>(new Set());
  private seq = 0;

  protected readonly overCapacity = computed(() => this.data()?.resources.filter((r) => this.isOver(r)).length ?? 0);
  protected readonly overBooked = computed(() => this.data()?.resources.filter((r) => r.peakAllocationPct > 100).length ?? 0);

  constructor() {
    effect(() => {
      const id = this.ctx.sprintId();
      this.data.set(null);
      this.open.set(new Set());
      if (id === null) return;
      const seq = ++this.seq;
      this.loading.set(true);
      this.api.plannedLoad(id).subscribe({
        next: (d) => { if (seq === this.seq) { this.data.set(d); this.loading.set(false); } },
        error: () => { if (seq === this.seq) this.loading.set(false); },
      });
    });
  }

  protected total(key: 'capacityHours' | 'assignedHours' | 'plannedExtraHours') {
    return (this.data()?.resources ?? []).reduce((a, r) => a + r[key], 0);
  }
  protected link(id: number) { return this.ctx.adoLink(id); }
  protected isOver(r: ResourcePlannedLoad) { return r.combinedHours > r.capacityHours + 0.05; }
  protected isOpen(r: ResourcePlannedLoad) { return this.open().has(r.name); }
  protected toggle(r: ResourcePlannedLoad) {
    this.open.update((s) => { const n = new Set(s); if (n.has(r.name)) n.delete(r.name); else n.add(r.name); return n; });
  }

  /** Bars are drawn against the larger of capacity and load, so overload is visible. */
  private scale(r: ResourcePlannedLoad) { return Math.max(r.capacityHours, r.combinedHours, 1); }
  protected seg(r: ResourcePlannedLoad, hours: number) { return Math.min(100, (hours / this.scale(r)) * 100); }
  protected capPos(r: ResourcePlannedLoad) { return Math.min(100, (r.capacityHours / this.scale(r)) * 100); }
}
