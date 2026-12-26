import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Api } from '../api';
import { ChangeFeed, ChangeItem, ChangeStatus } from '../models';
import { Context, Toasts, ago } from '../state';

interface DayGroup { label: string; items: ChangeItem[]; }

const TYPE_LABEL: Record<string, string> = {
  State: 'State', AssignedTo: 'Assignee', StoryPoints: 'Story points', RemainingWork: 'Remaining hours',
  TargetDate: 'Target date', Sprint: 'Sprint', Title: 'Title', Parent: 'Moved', Created: 'New item', Comment: 'Comment', Updated: 'Update',
};

@Component({
  selector: 'app-changes',
  template: `
    <div class="page">
      <div class="page-head">
        <div class="grow"><h1>Changes</h1>
          <div class="sub">What changed in your monitored items (and everything below them) since the last refresh. Changes are detected when data is fetched from Azure DevOps – press <b>Refresh</b> or let the automatic refresh do it.</div></div>
        <button class="primary" (click)="refresh()" [disabled]="busy()">
          @if (busy()) { <span class="spinner"></span> Refreshing… } @else { ⟳ Refresh from Azure DevOps }
        </button>
      </div>

      @if (status(); as s) {
        <div class="small muted" style="margin-bottom:10px">
          @if (s.autoRefreshMinutes > 0) {
            Automatic refresh every {{ s.autoRefreshMinutes }} min.
            @if (s.lastRunOn) { Last run {{ ago(s.lastRunOn) }} –
              <span [style.color]="s.lastRunSucceeded ? 'var(--ok)' : 'var(--bad)'">{{ s.lastRunMessage }}</span> }
            @else { Not run yet. }
          } @else {
            Automatic refresh is off. Set <code>Monitor:AutoRefreshMinutes</code> (e.g. 60) in the API settings to check Azure DevOps by itself.
          }
        </div>
      }

      <div class="card filters">
        <div class="row" style="align-items:flex-end">
          <label class="field">Show
            <select (change)="unreadOnly.set(val($event) === 'unread')" aria-label="Unread or all changes">
              <option value="unread" [selected]="unreadOnly()">Unread only</option>
              <option value="all" [selected]="!unreadOnly()">All changes</option>
            </select>
          </label>
          <label class="field">Monitored item
            <select (change)="setRoot(val($event))" aria-label="Filter by monitored item" style="max-width:280px">
              <option value="">All monitored items</option>
              @for (r of roots(); track r.id) { <option [value]="r.id" [selected]="r.id === rootId()">{{ r.type }} {{ r.id }} – {{ r.title }}</option> }
            </select>
          </label>
          <label class="field">Kind of change
            <select (change)="fType.set(val($event))" aria-label="Filter by kind of change">
              <option value="">All kinds</option>
              @for (t of types; track t.key) { <option [value]="t.key" [selected]="t.key === fType()">{{ t.label }}</option> }
            </select>
          </label>
          <div class="grow"></div>
          <button (click)="markAll(true)" [disabled]="unreadShown() === 0" title="Marks every change listed below as read">✓ Mark all shown as read ({{ unreadShown() }})</button>
          <button (click)="markAll(false)" [disabled]="readShown() === 0" title="Marks every change listed below as unread">↺ Mark all shown as unread ({{ readShown() }})</button>
          <span class="muted small">{{ shown().length }} shown · {{ ctx.unreadChanges() }} unread in total</span>
        </div>
      </div>

      @if (loading()) {
        <div class="card"><span class="spinner"></span> Loading…</div>
      } @else if (shown().length === 0) {
        <div class="card empty">
          @if (feed()?.changes?.length === 0 && unreadOnly()) { You are up to date – no unread changes. Choose “All changes” to see the history. }
          @else if (feed()?.changes?.length === 0) { No changes recorded yet. Changes appear after a refresh finds something different from what was stored before. }
          @else { Nothing matches the filters. }
        </div>
      } @else {
        @for (g of groups(); track g.label) {
          <div class="card" style="padding:0">
            <div class="day">{{ g.label }}</div>
            <ul class="feed">
              @for (c of g.items; track c.changeId) {
                <li [class.unread]="!c.isRead" [class.read]="c.isRead">
                  <button class="rd" (click)="toggle(c)" [disabled]="pending().has(c.changeId)"
                          [title]="c.isRead ? 'Read – click to mark as unread' : 'Unread – click to mark as read'"
                          [attr.aria-label]="c.isRead ? 'Mark as unread' : 'Mark as read'">
                    <span class="dot"></span><span class="lbl">{{ c.isRead ? 'Mark unread' : 'Mark read' }}</span>
                  </button>
                  <div class="body">
                    <div>
                      <span class="badge" [class]="badge(c.changeType)">{{ label(c.changeType) }}</span>&nbsp;
                      <b>{{ describe(c) }}</b>
                    </div>
                    <div class="small">
                      <span class="badge b-grey">{{ c.workItemType }}</span>
                      @if (link(c.workItemId); as l) { <a [href]="l" target="_blank" rel="noopener">{{ c.workItemId }}</a> } @else { {{ c.workItemId }} }
                      {{ c.title }}
                    </div>
                    <div class="small muted">
                      @if (c.changedBy) { by {{ c.changedBy }} · }
                      @if (c.changedDate) { changed {{ ago(c.changedDate) }} · }
                      detected {{ ago(c.detectedOn) }}
                      @if (c.rootId !== c.workItemId) { · under {{ c.rootType }} {{ c.rootId }} – {{ c.rootTitle }} }
                    </div>
                  </div>
                </li>
              }
            </ul>
          </div>
        }
        @if (feed()!.changes.length >= 300) { <div class="small muted">Showing the 300 most recent changes.</div> }
      }
    </div>
  `,
  styles: `
    .day { padding: 8px 14px; font-weight: 600; background: #f3f5f9; border-bottom: 1px solid var(--line, #e3e7ee); border-radius: 8px 8px 0 0; }
    .feed { list-style: none; margin: 0; padding: 0; }
    .feed li { display: flex; gap: 10px; padding: 9px 14px; border-bottom: 1px solid var(--line, #e3e7ee); }
    .feed li:last-child { border-bottom: 0; }
    .feed li.unread { background: #f4f8ff; }
    .rd { display: flex; flex-direction: column; align-items: center; gap: 3px; flex: none; width: 74px; padding: 4px 2px; font-size: 11px; background: #fff; }
    .dot { width: 10px; height: 10px; border-radius: 50%; border: 2px solid #9aa6bd; background: transparent; }
    .unread .dot { background: #2a6df4; border-color: #2a6df4; }
    .feed li.read { opacity: .72; }
    .feed li.read .rd { opacity: 1; }
    .body { min-width: 0; }
  `,
})
export class Changes {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  protected readonly ctx = inject(Context);
  protected readonly ago = ago;

  /** `?root=<work item id>` opens the page filtered to one monitored item (used by the badge on Monitored Items). */
  readonly root = input<string | undefined>();

  protected readonly feed = signal<ChangeFeed | null>(null);
  protected readonly status = signal<ChangeStatus | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly unreadOnly = signal(true);
  protected readonly rootId = signal<number | null>(null);
  protected readonly fType = signal('');
  protected readonly types = Object.entries(TYPE_LABEL).map(([key, label]) => ({ key, label }));

  /** Distinct monitored roots present in the loaded changes (for the filter). */
  protected readonly roots = computed(() => {
    const m = new Map<number, { id: number; type: string; title: string }>();
    for (const c of this.feed()?.changes ?? []) if (!m.has(c.rootId)) m.set(c.rootId, { id: c.rootId, type: c.rootType, title: c.rootTitle });
    const sel = this.rootId();
    return [...m.values()].sort((a, b) => a.id - b.id).concat(sel && !m.has(sel) ? [{ id: sel, type: 'Item', title: '' }] : []);
  });

  protected readonly shown = computed(() => {
    const t = this.fType();
    return (this.feed()?.changes ?? []).filter((c) => !t || c.changeType === t);
  });
  protected readonly unreadShown = computed(() => this.shown().filter((c) => !c.isRead).length);
  protected readonly readShown = computed(() => this.shown().filter((c) => c.isRead).length);
  protected readonly pending = signal<ReadonlySet<number>>(new Set());

  protected readonly groups = computed<DayGroup[]>(() => {
    const out: DayGroup[] = [];
    for (const c of this.shown()) {
      const label = this.dayLabel(c.detectedOn);
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(c); else out.push({ label, items: [c] });
    }
    return out;
  });

  constructor() {
    effect(() => {
      const r = Number(this.root());
      untracked(() => { if (r > 0) { this.rootId.set(r); this.unreadOnly.set(false); } });
    });
    // reload whenever the unread / monitored-item selection changes
    effect(() => { this.unreadOnly(); this.rootId(); untracked(() => this.load()); });
    this.api.changeStatus().subscribe({ next: (s) => this.status.set(s) });
  }

  private load() {
    this.loading.set(true);
    this.api.changes(this.unreadOnly(), this.rootId()).subscribe({
      next: (f) => { this.feed.set(f); this.ctx.unreadChanges.set(f.unreadCount); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  protected setRoot(v: string) { this.rootId.set(v ? Number(v) : null); }

  protected refresh() {
    this.busy.set(true);
    this.api.refreshMonitored().subscribe({
      next: (r) => {
        this.busy.set(false);
        this.toasts.ok(r.newChanges ? `${r.newChanges} new change(s) found.` : 'Refreshed – no new changes.');
        if (r.failed) this.toasts.err(`${r.failed} monitored item(s) could not be refreshed – see the Logs.`);
        this.load();
        this.api.changeStatus().subscribe({ next: (s) => this.status.set(s) });
      },
      error: () => this.busy.set(false),
    });
  }

  /** Changes the read state in the list without reloading it, so a row you just marked stays visible and can be undone. */
  private apply(ids: number[], isRead: boolean) {
    const set = new Set(ids);
    this.feed.update((f) => f && { ...f, changes: f.changes.map((c) => (set.has(c.changeId) ? { ...c, isRead } : c)) });
    this.ctx.refreshUnread();
  }

  protected toggle(c: ChangeItem) {
    const isRead = !c.isRead;
    this.pending.update((s) => new Set(s).add(c.changeId));
    this.api.setChangesRead([c.changeId], isRead).subscribe({
      next: () => { this.apply([c.changeId], isRead); this.release([c.changeId]); },
      error: () => this.release([c.changeId]),
    });
  }

  /** Marks every row currently listed (so the filters count) as read or unread. */
  protected markAll(isRead: boolean) {
    const ids = this.shown().filter((c) => c.isRead !== isRead).map((c) => c.changeId);
    if (ids.length === 0) return;
    this.api.setChangesRead(ids, isRead).subscribe({
      next: (r) => { this.apply(ids, isRead); this.toasts.ok(`${r.changed} change(s) marked as ${isRead ? 'read' : 'unread'}.`); },
    });
  }

  private release(ids: number[]) {
    this.pending.update((s) => { const n = new Set(s); ids.forEach((i) => n.delete(i)); return n; });
  }

  // ---- presentation ----
  protected val(e: Event) { return (e.target as HTMLSelectElement).value; }
  protected link(id: number) { return this.ctx.adoLink(id); }
  protected label(t: string) { return TYPE_LABEL[t] ?? t; }
  protected badge(t: string) {
    return t === 'State' ? 'badge b-info' : t === 'Created' || t === 'Comment' || t === 'Updated' ? 'badge b-violet'
      : t === 'RemainingWork' || t === 'StoryPoints' || t === 'TargetDate' ? 'badge b-warn' : 'badge b-grey';
  }

  protected describe(c: ChangeItem): string {
    const o = c.oldValue, n = c.newValue;
    const sprint = (p: string | null) => (p ? p.split('\\').pop() : 'none');
    switch (c.changeType) {
      case 'State': return `${o ?? '–'} → ${n ?? '–'}`;
      case 'AssignedTo': return `${o ?? 'unassigned'} → ${n ?? 'unassigned'}`;
      case 'StoryPoints': return `${o ?? 'none'} → ${n ?? 'none'} SP`;
      case 'RemainingWork': return `${o ?? 'none'} → ${n ?? 'none'} h remaining`;
      case 'TargetDate': return `${o ?? 'none'} → ${n ?? 'none'}`;
      case 'Sprint': return `${sprint(o)} → ${sprint(n)}`;
      case 'Title': return `“${o}” → “${n}”`;
      case 'Parent': return `now under ${n ? '#' + n : 'nothing'} (was ${o ? '#' + o : 'nothing'})`;
      case 'Created': return `new ${n ?? 'item'} added`;
      case 'Comment': return n ? `“${n}”` : 'comment added';
      case 'Updated':
        if (n === null) return 'changed – details are loaded at the next Refresh (check the Logs if this stays)';
        return n === '' ? 'another field changed (no discussion comment; the field is not tracked)' : n;
      default: return `${o ?? '–'} → ${n ?? '–'}`;
    }
  }

  private dayLabel(iso: string): string {
    const d = new Date(iso);
    const key = (x: Date) => x.getFullYear() * 400 + x.getMonth() * 32 + x.getDate();
    const now = new Date();
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (key(d) === key(now)) return 'Today';
    if (key(d) === key(y)) return 'Yesterday';
    return d.toLocaleDateString(undefined, { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' });
  }
}
