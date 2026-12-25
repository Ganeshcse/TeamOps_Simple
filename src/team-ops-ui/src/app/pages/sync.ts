import { Component, inject, signal } from '@angular/core';
import { Api } from '../api';
import { SyncLog } from '../models';
import { Context, Toasts, ago } from '../state';

@Component({
  selector: 'app-sync',
  template: `
    <div class="page">
      <div class="page-head"><div class="grow">
        <h1>Sync &amp; Settings</h1>
        <div class="sub">Connection to Azure DevOps and what has been copied to the local database. The application only reads from Azure DevOps.</div>
      </div></div>

      <div class="card">
        <h2>Azure DevOps connection</h2>
        @if (ctx.settings(); as s) {
          @if (s.adoConfigured) {
            <div class="row">
              <span class="badge b-ok">Configured</span>
              <span>{{ s.organizationUrl }} · project <b>{{ s.project }}</b> · PAT set</span>
              <button (click)="test()" [disabled]="testing()">@if (testing()) { <span class="spinner"></span> } Test connection</button>
            </div>
          } @else {
            <div class="note warn">
              Azure DevOps is not configured. The PAT must stay out of source control, so store it in <b>user-secrets</b>
              (run these in <code>src/TeamOps.Api</code>, then restart the API):
              <pre class="cmd">dotnet user-secrets set "Ado:OrganizationUrl" "https://dev.azure.com/&lt;your-org&gt;"
dotnet user-secrets set "Ado:Project" "&lt;your project name&gt;"
dotnet user-secrets set "Ado:Pat" "&lt;personal access token&gt;"</pre>
              The PAT needs the scope <b>Work Items → Read</b> and, to list teams, <b>Project and Team → Read</b>.
            </div>
          }
          <div class="muted small" style="margin-top:8px">Log files: <code>{{ s.logDirectory }}</code></div>
        } @else { <span class="spinner"></span> }
      </div>

      <div class="card">
        <h2>Teams &amp; sprints</h2>
        <div class="row">
          <button class="primary" (click)="syncTeams()" [disabled]="busy() !== ''">@if (busy() === 'teams') { <span class="spinner"></span> } ⟳ Fetch teams</button>
          <span class="muted small">Then fetch the sprints (iterations) and area paths of each team you work with.</span>
        </div>
        <table style="margin-top:10px">
          <thead><tr><th>Team</th><th class="num">Sprints stored</th><th></th></tr></thead>
          <tbody>
            @for (t of ctx.teams(); track t.teamId) {
              <tr><td>{{ t.name }}</td><td class="num">{{ t.sprintCount }}</td>
                <td class="right"><button (click)="syncSprints(t.teamId, t.name)" [disabled]="busy() !== ''">
                  @if (busy() === 'sprints' + t.teamId) { <span class="spinner"></span> } ⟳ Fetch sprints</button></td></tr>
            } @empty { <tr><td colspan="3" class="empty">No teams stored yet.</td></tr> }
          </tbody>
        </table>
      </div>

      <div class="card">
        <h2>Sync history</h2>
        <div class="table-wrap">
          <table>
            <thead><tr><th>When</th><th>What</th><th>Target</th><th>Status</th><th class="num">Items</th><th>Message</th></tr></thead>
            <tbody>
              @for (h of history(); track h.syncLogId) {
                <tr><td class="nowrap" [title]="h.startedOn">{{ ago(h.startedOn) }}</td><td>{{ h.kind }}</td><td>{{ h.target }}</td>
                  <td><span class="badge" [class]="h.status === 'Succeeded' ? 'b-ok' : h.status === 'Failed' ? 'b-bad' : 'b-info'">{{ h.status }}</span></td>
                  <td class="num">{{ h.itemCount ?? '–' }}</td><td class="small">{{ h.message }}</td></tr>
              } @empty { <tr><td colspan="6" class="empty">Nothing synchronised yet.</td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `,
})
export class SyncPage {
  private readonly api = inject(Api);
  protected readonly ctx = inject(Context);
  private readonly toasts = inject(Toasts);
  protected readonly ago = ago;

  protected readonly history = signal<SyncLog[]>([]);
  protected readonly busy = signal('');
  protected readonly testing = signal(false);

  constructor() { this.loadHistory(); }

  private loadHistory() { this.api.syncHistory().subscribe((h) => this.history.set(h)); }

  protected test() {
    this.testing.set(true);
    this.api.testConnection().subscribe({ next: (r) => { this.testing.set(false); this.toasts.ok(r.message); }, error: () => this.testing.set(false) });
  }

  protected syncTeams() {
    this.busy.set('teams');
    this.api.syncTeams().subscribe({
      next: (r) => { this.busy.set(''); this.toasts.ok(r.message); this.ctx.loadTeams(); this.loadHistory(); },
      error: () => { this.busy.set(''); this.loadHistory(); },
    });
  }

  protected syncSprints(teamId: number, name: string) {
    this.busy.set('sprints' + teamId);
    this.api.syncSprints(teamId).subscribe({
      next: (r) => {
        this.busy.set('');
        this.toasts.ok(r.message);
        this.ctx.loadTeams(this.ctx.teamId() === teamId);   // refresh counts; reload sprints if this is the active team
        this.loadHistory();
      },
      error: () => { this.busy.set(''); this.loadHistory(); },
    });
  }
}
