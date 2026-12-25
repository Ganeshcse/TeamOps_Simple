import { Component, computed, effect, inject, signal } from '@angular/core';
import { Api } from '../api';
import { CapacityImportResult, CapacityView, Holiday, NameCheck, Person, Resource, ResourceVerification, UnregisteredAssignee } from '../models';
import { ContextBar } from '../shared/context-bar';
import { Context, Toasts, ago, shortDate } from '../state';

@Component({
  selector: 'app-resources',
  imports: [ContextBar],
  template: `
    <div class="page">
      <div class="page-head"><div class="grow">
        <h1>Resources &amp; Capacity</h1>
        <div class="sub">Team members, their hours per day, public holidays and the available days per sprint.</div>
      </div></div>

      <app-context-bar />

      @if (!ctx.team()) {
        <div class="card empty">Select a team. If the list is empty, fetch teams on <b>Sync &amp; Settings</b>.</div>
      } @else {
      <div class="grid2">
        <!-- ============================ team members ============================ -->
        <div class="card">
          <h2>Team members – {{ ctx.team()?.name }}</h2>
          <form class="row" (submit)="$event.preventDefault(); add()">
            <input [value]="newName()" (input)="newName.set(val($event)); pending.set(null)" placeholder="Name as shown in Azure DevOps" aria-label="New resource name" style="flex:1; min-width:200px">
            <button class="primary" type="submit" [disabled]="!newName().trim() || checking()">
              @if (checking()) { <span class="spinner"></span> Checking… } @else { + Add }
            </button>
          </form>
          <div class="muted small" style="margin-top:4px">The name is checked against Azure DevOps before it is saved.</div>

          @if (pending(); as p) {
            <div class="note" [class.warn]="p.status === 'NotFound'" style="margin-top:10px">
              <b>{{ p.status === 'Suggested' ? 'Not the exact name used in Azure DevOps.' : 'Not found in Azure DevOps.' }}</b>
              {{ p.message }}
              @if (p.suggestions.length) {
                <div style="margin-top:6px">Did you mean:</div>
                @for (s of p.suggestions; track s.displayName) {
                  <div class="row" style="margin-top:4px">
                    <button class="primary" (click)="addNamed(s.displayName, s.uniqueName)">Use "{{ s.displayName }}"</button>
                    <span class="muted small">{{ s.uniqueName }} · {{ s.source }}</span>
                  </div>
                }
              }
              <div class="row" style="margin-top:8px">
                <button (click)="addNamed(p.typed, null)">Keep "{{ p.typed }}" anyway</button>
                <button (click)="pending.set(null)">Cancel</button>
              </div>
            </div>
          }

          @if (unregistered().length) {
            <div class="note" style="margin-top:10px">
              {{ unregistered().length }} assignee(s) of the selected sprint are not in this team:
              <b>{{ names(unregistered()) }}</b>
              <button style="margin-left:8px" (click)="addUnregistered()">Add them</button>
            </div>
          }

          <div class="table-wrap" style="margin-top:10px">
            <table>
              <thead><tr><th>Name</th><th>Azure DevOps</th><th class="num" title="Productive hours per available day. Empty = default ({{ view()?.defaultHoursPerDay ?? 6.5 }} h)">Hours / day</th><th>Active</th><th></th></tr></thead>
              <tbody>
                @for (r of resources(); track r.resourceId) {
                  <tr [class.row-closed]="!r.isActive">
                    <td><input [value]="r.displayName" (change)="rename(r, val($event))" [attr.aria-label]="'Name of ' + r.displayName" style="width:100%; min-width:200px"></td>
                    <td>
                      @if (verification()[r.resourceId]; as v) {
                        @if (v.status === 'Verified') { <span class="badge b-ok" title="Exact name found in Azure DevOps">✔ verified</span> }
                        @else if (v.status === 'Suggested' && v.suggestion) {
                          <span class="badge b-warn" title="Not an exact match">ADO name: {{ v.suggestion.displayName }}</span>
                          <button class="link" (click)="useSuggestion(r, v.suggestion)">Use</button>
                        } @else { <span class="badge b-grey" title="Not seen among the team members or work items fetched so far">not found</span> }
                      } @else { <span class="muted small">…</span> }
                    </td>
                    <td class="num"><input type="number" min="0.5" max="24" step="0.1" style="width:80px; text-align:right"
                          [value]="r.hoursPerDay ?? ''" [placeholder]="'' + (view()?.defaultHoursPerDay ?? 6.5)" (change)="setHours(r, val($event))" [attr.aria-label]="'Hours per day of ' + r.displayName"></td>
                    <td><input type="checkbox" [checked]="r.isActive" (change)="setActive(r, chk($event))" [attr.aria-label]="'Active: ' + r.displayName"></td>
                    <td class="right"><button class="danger" (click)="removeFromTeam(r)" [attr.aria-label]="'Remove ' + r.displayName + ' from team'">Remove</button></td>
                  </tr>
                } @empty { <tr><td colspan="5" class="empty">No members in this team yet.</td></tr> }
              </tbody>
            </table>
          </div>
          <div class="row" style="margin-top:8px">
            <button (click)="verifyAll()" [disabled]="verifying()">@if (verifying()) { <span class="spinner"></span> } Verify with all teams</button>
            <span class="muted small">Looks at the members of every team – slow the first time.</span>
          </div>

          @if (unassigned().length) {
            <h3 style="margin-top:16px">Resources not in any team</h3>
            <table>
              <tbody>
                @for (r of unassigned(); track r.resourceId) {
                  <tr><td>{{ r.displayName }}</td>
                    <td class="right nowrap"><button (click)="addExisting(r)">Add to {{ ctx.team()?.name }}</button>
                      <button class="danger" (click)="deletePermanently(r)">Delete</button></td></tr>
                }
              </tbody>
            </table>
          }
        </div>

        <!-- ============================ holidays ============================ -->
        <div class="card">
          <h2>Public holidays</h2>
          <p class="muted small" style="margin-top:0">Holidays are removed from <b>everybody's</b> available days in the sprint they fall in, so effort estimates stay accurate. Weekend dates have no effect.</p>
          <form class="row" style="align-items:flex-end" (submit)="$event.preventDefault(); addHoliday()">
            <label class="field">Date <input type="date" [value]="hDate()" (input)="hDate.set(val($event))" aria-label="Holiday date" required></label>
            <label class="field grow">Name <input [value]="hName()" (input)="hName.set(val($event))" maxlength="200" placeholder="e.g. Christmas Day" aria-label="Holiday name" required></label>
            <button class="primary" type="submit" [disabled]="!hDate() || !hName().trim()">+ Add</button>
          </form>
          <div class="table-wrap" style="margin-top:10px; max-height:380px; overflow:auto">
            <table>
              <thead><tr><th>Date</th><th>Name</th><th></th></tr></thead>
              <tbody>
                @for (h of holidays(); track h.date) {
                  <tr [class.row-warn]="inSprint(h)">
                    <td class="nowrap">{{ h.date }} <span class="muted small">{{ weekday(h.date) }}</span></td>
                    <td>{{ h.name }} @if (inSprint(h)) { <span class="badge b-warn">in selected sprint</span> }</td>
                    <td class="right"><button class="danger" (click)="deleteHoliday(h)" [attr.aria-label]="'Delete holiday ' + h.name">✕</button></td>
                  </tr>
                } @empty { <tr><td colspan="3" class="empty">No public holidays entered.</td></tr> }
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- ============================ capacity ============================ -->
      <div class="card">
        <h2>Available days – {{ ctx.sprint()?.name ?? 'select a sprint' }}</h2>
        @if (!ctx.sprint() || !view()) {
          <div class="empty">Select a sprint.</div>
        } @else {
          @let v = view()!;
          <p class="muted small" style="margin-top:0">
            Sprint has <b>{{ v.weekdayCount }}</b> weekday(s)
            @if (v.holidays.length) { – <b>{{ v.holidays.length }}</b> public holiday(s) ({{ holidayNames(v) }}) = <b>{{ v.workingDays }}</b> working day(s) }
            @else { and no public holiday. }
            Enter the days a person is available <i>before</i> public holidays; the holidays are deducted automatically. Leave a field empty to assume every working day.
            Unplanned absence goes into <b>Adhoc Leaves</b>.
          </p>

          <div class="table-wrap">
            <table>
              <thead><tr><th>Resource</th><th class="num">Hours / day</th><th class="num" style="width:150px">Days entered</th><th class="num">Holidays</th>
                <th class="num">Available days</th><th class="num">Total hours</th><th>Source</th><th></th></tr></thead>
              <tbody>
                @for (c of v.rows; track c.resourceId) {
                  <tr>
                    <td>{{ c.displayName }}</td>
                    <td class="num">{{ c.hoursPerDay ?? v.defaultHoursPerDay }}</td>
                    <td class="num"><input type="number" min="0" max="60" step="0.5" style="width:90px; text-align:right"
                          [value]="c.enteredDays ?? ''" [placeholder]="'' + v.weekdayCount" (change)="save(c.resourceId, c.displayName, val($event))" [attr.aria-label]="'Days entered for ' + c.displayName"></td>
                    <td class="num">{{ c.holidayDays ? '− ' + c.holidayDays : '–' }}</td>
                    <td class="num"><b>{{ c.effectiveDays }}</b></td>
                    <td class="num">{{ c.totalHours }} h</td>
                    <td class="small muted">@if (c.source) { {{ c.source }} · {{ ago(c.updatedOn) }} } @else { default (all working days) }</td>
                    <td>@if (c.enteredDays !== null) { <button class="link" (click)="clear(c.resourceId)" title="Back to default">✕</button> }</td>
                  </tr>
                } @empty { <tr><td colspan="8" class="empty">Add team members first.</td></tr> }
              </tbody>
            </table>
          </div>

          <h3 style="margin-top:16px">Upload from Excel</h3>
          <div class="row">
            <input type="file" accept=".xlsx" (change)="file.set(files($event))" aria-label="Excel file">
            <button class="primary" (click)="upload()" [disabled]="!file() || uploading()">@if (uploading()) { <span class="spinner"></span> } Upload</button>
            <a class="btn" [href]="api.capacityTemplateUrl" download>⬇ Template</a>
          </div>
          <div class="muted small">One sheet with a header row: <code>Resource Name</code>, <code>Available Days</code> (before public holidays). Names not yet in the team are added to it.</div>

          @if (importResult(); as ir) {
            <div class="note" style="margin-top:10px">
              {{ ir.rowsRead }} row(s) read · {{ ir.rowsUpserted }} saved · {{ ir.resourcesCreated }} new resource(s).
              @if (ir.warnings.length) { <ul style="margin:6px 0 0 18px; padding:0">@for (w of ir.warnings; track w) { <li>{{ w }}</li> }</ul> }
            </div>
          }
        }
      </div>
      }
    </div>
  `,
})
export class Resources {
  protected readonly api = inject(Api);
  protected readonly ctx = inject(Context);
  private readonly toasts = inject(Toasts);
  protected readonly ago = ago;

  protected readonly resources = signal<Resource[]>([]);
  protected readonly unassigned = signal<Resource[]>([]);
  protected readonly view = signal<CapacityView | null>(null);
  protected readonly unregistered = signal<UnregisteredAssignee[]>([]);
  protected readonly holidays = signal<Holiday[]>([]);
  protected readonly verification = signal<Record<number, ResourceVerification>>({});

  protected readonly newName = signal('');
  protected readonly checking = signal(false);
  protected readonly pending = signal<NameCheck | null>(null);
  protected readonly verifying = signal(false);
  protected readonly hDate = signal('');
  protected readonly hName = signal('');
  protected readonly file = signal<File | null>(null);
  protected readonly uploading = signal(false);
  protected readonly importResult = signal<CapacityImportResult | null>(null);

  private readonly holidaySet = computed(() => new Set((this.view()?.holidays ?? []).map((h) => h.date)));

  constructor() {
    this.loadHolidays();
    // team change: members, unassigned, verification
    effect(() => { const t = this.ctx.teamId(); this.pending.set(null); this.verification.set({}); if (t === null) { this.resources.set([]); } else this.loadTeam(t); });
    // sprint change: capacity + assignees
    effect(() => { const id = this.ctx.sprintId(); this.importResult.set(null); if (id !== null) this.loadSprint(id); else { this.view.set(null); this.unregistered.set([]); } });
  }

  // ------------------------------------------------------------ helpers
  protected val(e: Event) { return (e.target as HTMLInputElement).value; }
  protected chk(e: Event) { return (e.target as HTMLInputElement).checked; }
  protected files(e: Event) { return (e.target as HTMLInputElement).files?.[0] ?? null; }
  protected names(l: UnregisteredAssignee[]) { return l.map((x) => x.displayName).join(', '); }
  protected holidayNames(v: CapacityView) { return v.holidays.map((h) => `${shortDate(h.date)} ${h.name}`).join(', '); }
  protected inSprint(h: Holiday) { return this.holidaySet().has(h.date); }
  protected weekday(iso: string) { return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short' }); }

  // ------------------------------------------------------------ loading
  private loadHolidays() { this.api.holidays().subscribe((h) => this.holidays.set(h)); }
  private loadTeam(teamId: number) {
    this.api.resources(teamId).subscribe((r) => { this.resources.set(r); this.verify(teamId, false); });
    this.api.unassignedResources().subscribe((r) => this.unassigned.set(r));
  }
  private loadSprint(id: number) {
    this.api.capacity(id).subscribe((c) => this.view.set(c));
    this.api.unregistered(id).subscribe((u) => this.unregistered.set(u));
  }
  private reload() {
    const t = this.ctx.teamId();
    if (t !== null) this.loadTeam(t);
    const s = this.ctx.sprintId();
    if (s !== null) this.loadSprint(s);
  }

  private verify(teamId: number, allTeams: boolean) {
    this.api.verifyTeam(teamId, allTeams).subscribe({
      next: (list) => { if (teamId === this.ctx.teamId()) this.verification.set(Object.fromEntries(list.map((v) => [v.resourceId, v]))); this.verifying.set(false); },
      error: () => this.verifying.set(false),
    });
  }
  protected verifyAll() { const t = this.ctx.teamId(); if (t !== null) { this.verifying.set(true); this.verify(t, true); } }

  // ------------------------------------------------------------ members
  protected add() {
    const name = this.newName().trim();
    if (!name) return;
    this.checking.set(true);
    this.pending.set(null);
    this.api.lookupName(name, this.ctx.teamId()).subscribe({
      next: (check) => {
        this.checking.set(false);
        if (check.status === 'Verified' && check.match) this.addNamed(check.match.displayName, check.match.uniqueName, true);
        else this.pending.set(check);
      },
      error: () => this.checking.set(false),
    });
  }

  protected addNamed(displayName: string, uniqueName: string | null, verified = false) {
    this.api.addResource({ displayName, uniqueName, teamId: this.ctx.teamId() }).subscribe(() => {
      this.toasts.ok(verified ? `${displayName} added (verified in Azure DevOps).` : `${displayName} added.`);
      this.newName.set(''); this.pending.set(null);
      this.reload();
    });
  }

  protected addUnregistered() {
    const list = this.unregistered();
    let left = list.length;
    list.forEach((u) => this.api.addResource({ displayName: u.displayName, uniqueName: u.uniqueName, teamId: this.ctx.teamId() })
      .subscribe(() => { if (--left === 0) { this.toasts.ok(`${list.length} resource(s) added.`); this.reload(); } }));
  }

  protected rename(r: Resource, name: string) {
    const n = name.trim();
    if (!n || n === r.displayName) return;
    this.api.updateResource({ ...r, displayName: n }).subscribe({ next: () => { this.toasts.ok('Renamed.'); this.reload(); }, error: () => this.reload() });
  }

  protected useSuggestion(r: Resource, p: Person) {
    if (this.resources().some((x) => x.resourceId !== r.resourceId && x.displayName.toLowerCase() === p.displayName.toLowerCase())) {
      this.toasts.err(`"${p.displayName}" is already in the list – remove the duplicate first.`);
      return;
    }
    this.api.updateResource({ ...r, displayName: p.displayName, uniqueName: p.uniqueName }).subscribe({
      next: () => { this.toasts.ok(`Renamed to "${p.displayName}".`); this.reload(); }, error: () => this.reload(),
    });
  }

  protected setHours(r: Resource, text: string) {
    const t = text.trim();
    const v = t === '' ? null : Number(t);
    if (v !== null && (!Number.isFinite(v) || v <= 0 || v > 24)) { this.toasts.err('Hours per day must be between 0 and 24.'); this.reload(); return; }
    this.api.updateResource({ ...r, hoursPerDay: v }).subscribe({
      next: () => { this.toasts.ok(v === null ? `${r.displayName}: default hours per day.` : `${r.displayName}: ${v} h per day.`); this.reload(); },
      error: () => this.reload(),
    });
  }

  protected setActive(r: Resource, active: boolean) { this.api.updateResource({ ...r, isActive: active }).subscribe(() => this.reload()); }

  protected removeFromTeam(r: Resource) {
    const t = this.ctx.teamId();
    if (t === null) return;
    this.api.removeFromTeam(t, r.resourceId).subscribe(() => { this.toasts.info(`${r.displayName} removed from the team.`); this.reload(); });
  }
  protected addExisting(r: Resource) {
    const t = this.ctx.teamId();
    if (t !== null) this.api.addToTeam(t, r.resourceId).subscribe(() => this.reload());
  }
  protected deletePermanently(r: Resource) {
    if (!confirm(`Delete ${r.displayName} permanently? Their capacity entries and adhoc leaves are deleted too.`)) return;
    this.api.deleteResource(r.resourceId).subscribe(() => { this.toasts.info(`${r.displayName} deleted.`); this.reload(); });
  }

  // ------------------------------------------------------------ holidays
  protected addHoliday() {
    this.api.addHoliday(this.hDate(), this.hName().trim()).subscribe(() => {
      this.toasts.ok('Public holiday saved.'); this.hDate.set(''); this.hName.set(''); this.loadHolidays(); this.reload();
    });
  }
  protected deleteHoliday(h: Holiday) {
    this.api.deleteHoliday(h.date).subscribe(() => { this.toasts.info('Public holiday removed.'); this.loadHolidays(); this.reload(); });
  }

  // ------------------------------------------------------------ capacity
  protected save(resourceId: number, name: string, text: string) {
    const sprintId = this.ctx.sprintId();
    if (sprintId === null) return;
    if (text.trim() === '') { this.clear(resourceId); return; }
    const v = Number(text);
    if (!Number.isFinite(v) || v < 0 || v > 60) { this.toasts.err('Days must be a number between 0 and 60.'); this.reload(); return; }
    this.api.setCapacity(sprintId, resourceId, v).subscribe({ next: () => { this.toasts.ok(`${name}: ${v} day(s) saved.`); this.reload(); }, error: () => this.reload() });
  }

  protected clear(resourceId: number) {
    const sprintId = this.ctx.sprintId();
    if (sprintId !== null) this.api.deleteCapacity(sprintId, resourceId).subscribe(() => this.reload());
  }

  protected upload() {
    const sprintId = this.ctx.sprintId();
    const f = this.file();
    if (sprintId === null || !f) return;
    this.uploading.set(true);
    this.api.importCapacity(sprintId, f).subscribe({
      next: (r) => { this.uploading.set(false); this.importResult.set(r); this.toasts.ok(`${r.rowsUpserted} capacity row(s) imported.`); this.reload(); },
      error: () => this.uploading.set(false),
    });
  }
}
