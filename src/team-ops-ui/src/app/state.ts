import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { Api } from './api';
import { Settings, Sprint, Team } from './models';

// ---------------------------------------------------------------- toasts
export interface Toast { id: number; kind: 'ok' | 'err' | 'info'; text: string; }

@Injectable({ providedIn: 'root' })
export class Toasts {
  readonly items = signal<Toast[]>([]);
  private seq = 0;

  show(kind: Toast['kind'], text: string, ms = 5000) {
    const id = ++this.seq;
    this.items.update((l) => [...l, { id, kind, text }]);
    setTimeout(() => this.dismiss(id), kind === 'err' ? Math.max(ms, 9000) : ms);
  }
  ok(text: string) { this.show('ok', text); }
  info(text: string) { this.show('info', text); }
  err(text: string) { this.show('err', text); }
  dismiss(id: number) { this.items.update((l) => l.filter((t) => t.id !== id)); }
}

/** Shows API errors (ProblemDetails.title) as toasts; components still receive the error. */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const toasts = inject(Toasts);
  return next(req).pipe(
    catchError((e: HttpErrorResponse) => {
      if (req.url.endsWith('/changes/unread-count')) return throwError(() => e);   // background poll: stay quiet
      const msg =
        e.status === 0 ? 'Cannot reach the TeamOps API. Is it running on http://localhost:5011 ?'
        : (e.error?.title as string | undefined) ?? e.message;
      toasts.err(msg);
      return throwError(() => e);
    }),
  );
};

// ---------------------------------------------------------------- shared selection (team / sprint)
@Injectable({ providedIn: 'root' })
export class Context {
  private readonly api = inject(Api);

  readonly teams = signal<Team[]>([]);
  readonly sprints = signal<Sprint[]>([]);
  readonly settings = signal<Settings | null>(null);
  /** Unread changes in the monitored items (sidebar badge). */
  readonly unreadChanges = signal(0);
  readonly teamId = signal<number | null>(this.stored('teamId'));
  readonly sprintId = signal<number | null>(this.stored('sprintId'));

  readonly team = computed(() => this.teams().find((t) => t.teamId === this.teamId()) ?? null);
  readonly sprint = computed(() => this.sprints().find((s) => s.sprintId === this.sprintId()) ?? null);

  private stored(key: string): number | null {
    const v = localStorage.getItem('teamops.' + key);
    return v ? Number(v) : null;
  }
  private store(key: string, v: number | null) {
    if (v === null) localStorage.removeItem('teamops.' + key);
    else localStorage.setItem('teamops.' + key, String(v));
  }

  init() {
    this.api.settings().subscribe({ next: (s) => this.settings.set(s) });
    this.refreshUnread();
    setInterval(() => this.refreshUnread(), 60_000);
    this.loadTeams();
  }

  /** Reloads the number of unread changes (quietly; the badge simply keeps its old value on error). */
  refreshUnread() {
    this.api.unreadChanges().subscribe({ next: (r) => this.unreadChanges.set(r.unread), error: () => undefined });
  }

  loadTeams(thenSprints = true) {
    this.api.teams().subscribe((teams) => {
      this.teams.set(teams);
      if (!teams.some((t) => t.teamId === this.teamId())) this.teamId.set(teams[0]?.teamId ?? null);
      this.store('teamId', this.teamId());
      if (thenSprints) this.loadSprints();
    });
  }

  loadSprints() {
    const teamId = this.teamId();
    if (teamId === null) { this.sprints.set([]); this.sprintId.set(null); return; }
    this.api.sprints(teamId).subscribe((sprints) => {
      this.sprints.set(sprints);
      if (!sprints.some((s) => s.sprintId === this.sprintId())) {
        // prefer the running sprint, then the most recent one (list is newest first)
        this.sprintId.set((sprints.find((s) => s.timeFrame === 'current') ?? sprints[0])?.sprintId ?? null);
      }
      this.store('sprintId', this.sprintId());
    });
  }

  selectTeam(id: number | null) {
    this.teamId.set(id);
    this.store('teamId', id);
    this.sprintId.set(null);
    this.loadSprints();
  }

  selectSprint(id: number | null) {
    this.sprintId.set(id);
    this.store('sprintId', id);
  }

  /** Link to a work item in Azure DevOps (when the organization is configured). */
  adoLink(id: number): string | null {
    const s = this.settings();
    if (!s?.organizationUrl || !s.project) return null;
    // the project may arrive already percent-encoded (e.g. "ECG%20Solutions"); decode first so it is encoded exactly once
    let project = s.project;
    try { project = decodeURIComponent(project); } catch { /* not encoded */ }
    return `${s.organizationUrl.replace(/\/+$/, '')}/${encodeURIComponent(project)}/_workitems/edit/${id}`;
  }
}

// ---------------------------------------------------------------- formatting helpers
export function fmtHours(v: number | null | undefined): string {
  if (v === null || v === undefined) return '–';
  return Number.isInteger(v) ? `${v}h` : `${v.toFixed(1)}h`;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return '–';
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return d < 60 ? `${d}d ago` : new Date(iso).toLocaleDateString();
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '–';
  const d = iso.length === 10 ? new Date(iso + 'T00:00:00') : new Date(iso);
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
}

// ---------------------------------------------------------------- plan helpers
export const PLAN_STATUS: Record<string, { label: string; cls: string }> = {
  Complete: { label: 'Complete', cls: 'b-ok' },
  OnTrack: { label: 'On track', cls: 'b-ok' },
  AtRisk: { label: 'At risk', cls: 'b-warn' },
  Late: { label: 'Late', cls: 'b-bad' },
  NoCapacity: { label: 'No resources planned', cls: 'b-bad' },
  NoTarget: { label: 'No target date', cls: 'b-grey' },
  NoEstimate: { label: 'No estimate', cls: 'b-grey' },
};

export const ATTENTION_FLAG: Record<string, { label: string; cls: string }> = {
  NotAssigned: { label: 'Not assigned', cls: 'b-bad' },
  NotClosedAsPerSP: { label: 'Not closed as per SP', cls: 'b-warn' },
  NotStarted: { label: 'Not started', cls: 'b-warn' },
  NotProgressing: { label: 'Not progressing', cls: 'b-warn' },
  CarriedOver: { label: 'Carried over', cls: 'b-violet' },
  EffortOvershoot: { label: 'Tasks overshoot SP', cls: 'b-bad' },
  NoStoryPoints: { label: 'No story points', cls: 'b-grey' },
  NoTasks: { label: 'No tasks', cls: 'b-grey' },
};

/** 'YYYY-MM-DD' with the year, for dates that can be far away (targets, projections). */
export function longDate(iso: string | null | undefined): string {
  if (!iso) return '–';
  const d = iso.length === 10 ? new Date(iso + 'T00:00:00') : new Date(iso);
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}
