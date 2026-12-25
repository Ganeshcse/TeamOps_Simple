import { Component, computed, effect, inject, signal } from '@angular/core';
import { Api } from '../api';
import { Leave, Resource } from '../models';
import { ContextBar } from '../shared/context-bar';
import { Context, Toasts, shortDate } from '../state';

interface Day { iso: string; label: string; dow: string; weekend: boolean; }

@Component({
  selector: 'app-leaves',
  imports: [ContextBar],
  template: `
    <div class="page">
      <div class="page-head"><div class="grow">
        <h1>Adhoc Leaves</h1>
        <div class="sub">Unplanned absence reduces a person's remaining capacity and puts their tasks at risk on the Sprint Monitor.</div>
      </div></div>

      <app-context-bar />

      @if (!ctx.sprint()) {
        <div class="card empty">Select a team and sprint.</div>
      } @else {
        <div class="card">
          <h2>Add adhoc leave</h2>
          <form class="row" style="align-items:flex-end" (submit)="$event.preventDefault(); add()">
            <label class="field">Resource
              <select [value]="form().resourceId" (change)="patch({ resourceId: val($event) })" aria-label="Resource" required>
                <option value="">Choose…</option>
                @for (r of activeResources(); track r.resourceId) { <option [value]="r.resourceId" [selected]="'' + r.resourceId === form().resourceId">{{ r.displayName }}</option> }
              </select>
            </label>
            <label class="field">Date
              <input type="date" [value]="form().date" [min]="ctx.sprint()?.startDate ?? ''" [max]="ctx.sprint()?.finishDate ?? ''" (input)="patch({ date: val($event) })" aria-label="Leave date" required>
            </label>
            <label class="field">Duration
              <select [value]="form().days" (change)="patch({ days: val($event) })" aria-label="Duration">
                <option value="1">Full day</option><option value="0.5">Half day</option>
              </select>
            </label>
            <label class="field grow">Reason (optional)
              <input [value]="form().reason" (input)="patch({ reason: val($event) })" maxlength="500" aria-label="Reason">
            </label>
            <button class="primary" type="submit" [disabled]="!form().resourceId || !form().date">+ Add leave</button>
          </form>
          @if (resources().length === 0) { <div class="note warn" style="margin-top:10px">No resources registered yet – add them under Resources &amp; Capacity.</div> }
        </div>

        <div class="card">
          <h2>Leave calendar – {{ ctx.sprint()?.name }}</h2>
          @if (leaves().length === 0) {
            <div class="empty">No adhoc leave recorded for this sprint.</div>
          } @else {
            <div class="table-wrap">
              <table class="cal">
                <thead><tr>
                  <th>Person</th>
                  @for (d of days(); track d.iso) { <th class="num cal-day" [class.we]="d.weekend" [class.today]="d.iso === today">{{ d.dow }}<br>{{ d.label }}</th> }
                  <th class="num">Total</th>
                </tr></thead>
                <tbody>
                  @for (p of people(); track p.name) {
                    <tr>
                      <td class="nowrap"><button class="link" (click)="viewPerson(p.id)" title="All leaves of this person">{{ p.name }}</button></td>
                      @for (d of days(); track d.iso) {
                        <td class="num cal-cell" [class.we]="d.weekend">
                          @if (p.byDate.get(d.iso); as l) { <span class="badge" [class]="l.days < 1 ? 'b-warn' : 'b-bad'" [title]="l.reason ?? ''">{{ l.days }}</span> }
                        </td>
                      }
                      <td class="num"><b>{{ p.total }}</b></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>

        <div class="grid2">
          <div class="card">
            <h2>Leave entries in this sprint</h2>
            <table>
              <thead><tr><th>Person</th><th>Date</th><th class="num">Days</th><th>Reason</th><th></th></tr></thead>
              <tbody>
                @for (l of leaves(); track l.leaveId) {
                  <tr><td>{{ l.resourceName }}</td><td>{{ l.leaveDate }}</td><td class="num">{{ l.days }}</td><td>{{ l.reason }}</td>
                    <td class="right"><button class="danger" (click)="remove(l)" aria-label="Delete leave">✕</button></td></tr>
                } @empty { <tr><td colspan="5" class="empty">None.</td></tr> }
              </tbody>
            </table>
          </div>

          <div class="card">
            <h2>One person – all sprints</h2>
            <select [value]="personId()" (change)="viewPerson(val($event))" aria-label="Person" style="margin-bottom:10px">
              <option value="">Choose a person…</option>
              @for (r of resources(); track r.resourceId) { <option [value]="r.resourceId" [selected]="'' + r.resourceId === personId()">{{ r.displayName }}</option> }
            </select>
            @if (personLeaves(); as pl) {
              <table>
                <thead><tr><th>Sprint</th><th>Date</th><th class="num">Days</th><th>Reason</th></tr></thead>
                <tbody>
                  @for (l of pl; track l.leaveId) { <tr><td>{{ l.sprintName }}</td><td>{{ l.leaveDate }}</td><td class="num">{{ l.days }}</td><td>{{ l.reason }}</td></tr> }
                  @empty { <tr><td colspan="4" class="empty">No leave recorded.</td></tr> }
                </tbody>
              </table>
              <div class="muted small" style="margin-top:6px">Total: <b>{{ total(pl) }}</b> day(s)</div>
            }
          </div>
        </div>
      }
    </div>
  `,
  styles: `
    .cal th.cal-day { padding: 4px 6px; font-size: 11px; text-align: center; line-height: 1.2; }
    .cal td.cal-cell { text-align: center; padding: 5px 4px; min-width: 38px; }
    .we { background: #f3f4f8; }
    .today { color: var(--brand); box-shadow: inset 0 -2px 0 var(--brand); }
  `,
})
export class Leaves {
  private readonly api = inject(Api);
  protected readonly ctx = inject(Context);
  private readonly toasts = inject(Toasts);

  protected readonly resources = signal<Resource[]>([]);
  protected readonly leaves = signal<Leave[]>([]);
  protected readonly personId = signal('');
  protected readonly personLeaves = signal<Leave[] | null>(null);
  protected readonly form = signal({ resourceId: '', date: '', days: '1', reason: '' });
  protected readonly today = new Date().toLocaleDateString('sv-SE');   // local YYYY-MM-DD

  protected readonly activeResources = computed(() => this.resources().filter((r) => r.isActive));

  /** Every calendar day of the sprint, so weekend leave is visible too. */
  protected readonly days = computed<Day[]>(() => {
    const s = this.ctx.sprint();
    if (!s?.startDate || !s.finishDate) return [];
    const out: Day[] = [];
    for (let d = new Date(s.startDate + 'T00:00:00'); d <= new Date(s.finishDate + 'T00:00:00'); d.setDate(d.getDate() + 1)) {
      out.push({
        iso: d.toLocaleDateString('sv-SE'), label: shortDate(d.toLocaleDateString('sv-SE')),
        dow: d.toLocaleDateString(undefined, { weekday: 'short' }), weekend: d.getDay() === 0 || d.getDay() === 6,
      });
    }
    return out;
  });

  protected readonly people = computed(() => {
    const map = new Map<number, { id: string; name: string; total: number; byDate: Map<string, Leave> }>();
    for (const l of this.leaves()) {
      const p = map.get(l.resourceId) ?? { id: String(l.resourceId), name: l.resourceName, total: 0, byDate: new Map<string, Leave>() };
      p.total += l.days;
      p.byDate.set(l.leaveDate, l);
      map.set(l.resourceId, p);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  });

  constructor() {
    // team members only (follows the selected team)
    effect(() => {
      const t = this.ctx.teamId();
      this.personId.set(''); this.personLeaves.set(null); this.patch({ resourceId: '' });
      if (t === null) this.resources.set([]); else this.api.resources(t).subscribe((r) => this.resources.set(r));
    });
    effect(() => {
      const id = this.ctx.sprintId();
      if (id === null) { this.leaves.set([]); return; }
      this.loadLeaves(id);
    });
  }

  protected val(e: Event) { return (e.target as HTMLInputElement | HTMLSelectElement).value; }
  protected patch(p: Partial<ReturnType<typeof this.form>>) { this.form.update((f) => ({ ...f, ...p })); }
  protected total(l: Leave[]) { return l.reduce((a, x) => a + x.days, 0); }

  private loadLeaves(sprintId: number) { this.api.leaves(sprintId).subscribe((l) => this.leaves.set(l)); }

  protected add() {
    const f = this.form();
    const sprintId = this.ctx.sprintId();
    if (sprintId === null || !f.resourceId || !f.date) return;
    this.api.addLeave({ resourceId: Number(f.resourceId), sprintId, leaveDate: f.date, days: Number(f.days), reason: f.reason.trim() || null }).subscribe(() => {
      this.toasts.ok('Leave added.');
      this.patch({ date: '', reason: '' });
      this.loadLeaves(sprintId);
      if (this.personId() === f.resourceId) this.viewPerson(f.resourceId);
    });
  }

  protected remove(l: Leave) {
    this.api.deleteLeave(l.leaveId).subscribe(() => {
      this.toasts.info('Leave removed.');
      const id = this.ctx.sprintId();
      if (id !== null) this.loadLeaves(id);
      if (this.personId() === String(l.resourceId)) this.viewPerson(String(l.resourceId));
    });
  }

  protected viewPerson(id: string) {
    this.personId.set(id);
    if (!id) { this.personLeaves.set(null); return; }
    this.api.leavesOfResource(Number(id)).subscribe((l) => this.personLeaves.set(l));
  }
}
