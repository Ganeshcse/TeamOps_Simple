import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../api';
import { MonitoredItem, TreeNode, TreeResult } from '../models';
import { TreeTable } from '../shared/tree-table';
import { Context, PLAN_STATUS, Toasts, ago, fmtHours, longDate, shortDate } from '../state';

@Component({
  selector: 'app-monitored',
  imports: [RouterLink, TreeTable],
  template: `
    <div class="page">
      <div class="page-head">
        <div class="grow"><h1>Monitored Items</h1>
          <div class="sub">The Epics, Features and Stories you selected. Everything below an item is monitored with it – insights are taken across the whole subtree.</div></div>
        <button class="primary" (click)="refresh()" [disabled]="busy() || items().length === 0">
          @if (busy()) { <span class="spinner"></span> Refreshing… } @else { ⟳ Refresh all from Azure DevOps }
        </button>
      </div>

      @if (items().length === 0) {
        <div class="card empty">Nothing monitored yet. Fetch an item in <a routerLink="/work-items">Work Items</a> and press <b>☆ Add to monitoring</b>.</div>
      } @else {
        <div class="card filters">
          <div class="row" style="align-items:flex-end">
            <label class="field">Work item type
              <select (change)="fType.set(val($event))" aria-label="Filter by work item type">
                <option value="">All types</option>
                @for (t of types(); track t) { <option [value]="t" [selected]="t === fType()">{{ t }}</option> }
              </select>
            </label>
            <label class="field">Work item number
              <input type="search" inputmode="numeric" [value]="fId()" (input)="fId.set(val($event))" placeholder="e.g. 11862" style="width:150px" aria-label="Filter by work item number">
            </label>
            <label class="field">Plan
              <select (change)="fPlanned.set(val($event))" aria-label="Filter by planned or not planned">
                <option value="" [selected]="fPlanned() === ''">All</option>
                <option value="planned" [selected]="fPlanned() === 'planned'">Planned (people assigned)</option>
                <option value="unplanned" [selected]="fPlanned() === 'unplanned'">Not planned</option>
              </select>
            </label>
            <label class="field">Plan result
              <select (change)="fStatus.set(val($event))" aria-label="Filter by plan result">
                <option value="">All results</option>
                @for (s of statusOptions; track s.key) { <option [value]="s.key" [selected]="s.key === fStatus()">{{ s.label }}</option> }
              </select>
            </label>
            <label class="field">Target date from <input type="date" [value]="fFrom()" (change)="fFrom.set(val($event))" aria-label="Target date from"></label>
            <label class="field">Target date to <input type="date" [value]="fTo()" (change)="fTo.set(val($event))" aria-label="Target date to"></label>
            <button (click)="clearFilters()" [disabled]="!filtering()">✕ Clear filters</button>
            <span class="muted small">{{ shown().length }} of {{ items().length }} shown</span>
          </div>
        </div>
        <div class="card table-wrap" style="padding:0">
          <table>
            <thead><tr><th>Item</th><th>State</th><th>Owner</th><th style="min-width:140px">Progress</th><th class="num" title="Story points of the item itself, and the total of the stories below">Story points</th><th class="num">Tasks</th>
              <th>Target date</th><th>Plan</th><th>Insights</th><th>Last activity</th><th></th></tr></thead>
            <tbody>
              @for (m of shown(); track m.item.workItemId) {
                <tr [class.row-closed]="m.isClosed" [class.row-risk]="isOverdue(m)">
                  <td>
                    <button class="link" (click)="toggle(m)" [attr.aria-expanded]="isOpen(m)" [attr.aria-label]="(isOpen(m) ? 'Hide' : 'Show') + ' child items of ' + m.item.workItemId">{{ isOpen(m) ? '▾' : '▸' }}</button>
                    <span class="badge b-info">{{ m.item.workItemType }}</span>
                    @if (link(m.item.workItemId); as l) { <a [href]="l" target="_blank" rel="noopener">{{ m.item.workItemId }}</a> } @else { {{ m.item.workItemId }} }
                    {{ m.item.title }}
                    @if (m.note) { <div class="small muted">{{ m.note }}</div> }
                  </td>
                  <td><span class="badge" [class]="m.isClosed ? 'b-ok' : 'b-grey'">{{ m.item.state }}</span></td>
                  <td>{{ m.item.assignedToName ?? '–' }}</td>
                  <td><div class="bar" [class.good]="m.rollup.percentComplete >= 100"><span [style.width.%]="m.rollup.percentComplete"></span></div><span class="small muted">{{ m.rollup.percentComplete }}%</span></td>
                  <td class="num"><b>{{ m.item.storyPoints ?? '–' }}</b><div class="small muted">Σ stories {{ m.rollup.closedStoryPoints }} / {{ m.rollup.storyPoints }}</div></td>
                  <td class="num">{{ m.rollup.closedTaskCount }} / {{ m.rollup.taskCount }}<div class="small muted">{{ hours(m.rollup.remainingHours) }} left</div></td>
                  <td class="nowrap">
                    <input type="date" [value]="targetOf(m) ?? ''" (change)="setTarget(m, $event)" style="width:140px"
                           [attr.aria-label]="'Target date of ' + m.item.workItemId" title="Target date for completing this item (kept in TeamOps only, never written to Azure DevOps)">
                    @if (m.plan?.targetSource === 'Azure DevOps') { <div class="small muted">from Azure DevOps</div> }
                    @if (m.daysToTarget !== null && !m.isClosed && !m.plan?.targetDate) { <div class="small" [style.color]="m.daysToTarget < 0 ? 'var(--bad)' : 'var(--muted)'">{{ m.daysToTarget < 0 ? -m.daysToTarget + ' d overdue' : m.daysToTarget + ' d left' }}</div> }
                  </td>
                  <td style="min-width:200px">
                    @if (m.plan; as p) {
                      <span class="badge" [class]="status(p.status).cls">{{ status(p.status).label }}</span>
                      @if (p.projectedCompletion) {
                        <div class="small">finishes {{ long(p.projectedCompletion) }}
                          @if (p.daysVsTarget !== null) { <span [style.color]="p.daysVsTarget > 0 ? 'var(--bad)' : 'var(--ok)'">({{ p.daysVsTarget > 0 ? '+' : '' }}{{ p.daysVsTarget }}d)</span> }</div>
                      }
                      @if (p.openStories > 0) {
                        <div class="small" [style.color]="p.needingAttention ? 'var(--warn)' : 'var(--muted)'">{{ p.needingAttention }} of {{ p.openStories }} stories need attention@if (p.notAssigned) { · {{ p.notAssigned }} unassigned }</div>
                      }
                      @if ((p.additionalResourcesNeeded ?? 0) > 0) { <div class="small" style="color:var(--bad)">add ≈ {{ p.additionalResourcesNeeded }} resource(s)</div> }
                    }
                    <a routerLink="/plan" [queryParams]="{ id: m.item.workItemId }">{{ m.plan?.hasPlan ? 'Open plan →' : 'Plan →' }}</a>
                  </td>
                  <td>
                    @if (m.newChildrenLast7Days) { <span class="badge b-violet">{{ m.newChildrenLast7Days }} new item(s) in 7d</span> }
                    @if (m.newlyAssignedChildren) { <span class="badge b-info">{{ m.newlyAssignedChildren }} newly assigned</span> }
                    @if (m.daysSinceChange >= 7 && !m.isClosed) { <span class="badge b-warn">No change for {{ m.daysSinceChange }}d</span> }
                    @if (!m.newChildrenLast7Days && !m.newlyAssignedChildren && (m.daysSinceChange < 7 || m.isClosed)) { <span class="muted small">{{ m.childCount }} child item(s)</span> }
                  </td>
                  <td class="nowrap">{{ m.daysSinceChange === 0 ? 'today' : m.daysSinceChange + 'd ago' }}<div class="small muted">{{ m.item.changedBy }}</div></td>
                  <td class="nowrap">
                    @if (link(m.item.workItemId); as l) { <a class="btn" [href]="l" target="_blank" rel="noopener" title="Open in Azure DevOps">↗</a> }
                    <button class="danger" (click)="remove(m)" title="Stop monitoring" aria-label="Stop monitoring">✕</button>
                  </td>
                </tr>
                @if (isOpen(m)) {
                  <tr class="detail"><td colspan="11">
                    @let t = trees()[m.item.workItemId];
                    @if (!t) { <span class="spinner"></span> Loading child items… }
                    @else {
                      <div class="row" style="margin-bottom:8px">
                        <b>{{ m.item.workItemType }} {{ m.item.workItemId }} – child items</b>
                        <span class="muted small">stored copy fetched {{ ago(t.lastSyncedOn) }}</span>
                        <button (click)="reloadTree(m, true)" [disabled]="loadingTree().has(m.item.workItemId)" title="Fetch this item and its children again from Azure DevOps">
                          @if (loadingTree().has(m.item.workItemId)) { <span class="spinner"></span> } ⟳ Refresh this item</button>
                      </div>
                      <app-tree-table [root]="t.root" [justMonitored]="monitoredIds()" (monitor)="monitorChild($event)" />
                    }
                  </td></tr>
                }
              }
            </tbody>
          </table>
          @if (shown().length === 0) { <div class="empty">No monitored item matches the filters.</div> }
        </div>
      }
    </div>
  `,
})
export class Monitored {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  protected readonly ctx = inject(Context);
  protected readonly hours = fmtHours;
  protected readonly ago = ago;
  protected readonly date = shortDate;
  protected readonly long = longDate;
  protected readonly status = (s: string) => PLAN_STATUS[s] ?? { label: s, cls: 'b-grey' };

  protected readonly items = signal<MonitoredItem[]>([]);
  protected readonly busy = signal(false);
  protected readonly open = signal<ReadonlySet<number>>(new Set());
  protected readonly trees = signal<Record<number, TreeResult>>({});
  protected readonly loadingTree = signal<ReadonlySet<number>>(new Set());
  protected readonly extraMonitored = signal<ReadonlySet<number>>(new Set());

  // ---- filters (applied in the browser) ----
  protected readonly fType = signal('');
  protected readonly fId = signal('');
  protected readonly fPlanned = signal('');
  protected readonly fStatus = signal('');
  protected readonly fFrom = signal('');
  protected readonly fTo = signal('');
  protected readonly statusOptions = Object.entries(PLAN_STATUS).map(([key, v]) => ({ key, label: v.label }));

  protected readonly types = computed(() => [...new Set(this.items().map((m) => m.item.workItemType))].sort());
  protected readonly filtering = computed(() => !!(this.fType() || this.fId().trim() || this.fPlanned() || this.fStatus() || this.fFrom() || this.fTo()));

  /** Planned = a saved plan with at least one person. */
  protected isPlanned(m: MonitoredItem) { return !!m.plan?.hasPlan && m.plan.memberCount > 0; }

  protected readonly shown = computed(() => {
    const id = this.fId().trim();
    const from = this.fFrom(), to = this.fTo();
    return this.items().filter((m) => {
      if (this.fType() && m.item.workItemType !== this.fType()) return false;
      if (id && !String(m.item.workItemId).includes(id)) return false;
      if (this.fPlanned() === 'planned' && !this.isPlanned(m)) return false;
      if (this.fPlanned() === 'unplanned' && this.isPlanned(m)) return false;
      if (this.fStatus() && m.plan?.status !== this.fStatus()) return false;
      if (from || to) {
        const t = this.targetOf(m);
        if (!t || (from && t < from) || (to && t > to)) return false;
      }
      return true;
    });
  });

  protected val(e: Event) { return (e.target as HTMLInputElement | HTMLSelectElement).value; }
  protected clearFilters() { for (const f of [this.fType, this.fId, this.fPlanned, this.fStatus, this.fFrom, this.fTo]) f.set(''); }

  constructor() { this.load(); }

  private load() { this.api.monitored().subscribe((l) => this.items.set(l)); }
  protected link(id: number) { return this.ctx.adoLink(id); }
  protected isOverdue(m: MonitoredItem) { return !m.isClosed && m.daysToTarget !== null && m.daysToTarget < 0; }
  /** The plan's target date, else the one from Azure DevOps. */
  protected targetOf(m: MonitoredItem): string | null { return m.plan?.targetDate ?? m.item.targetDate?.slice(0, 10) ?? null; }

  /** Saves a target date as a local plan value (never written to Azure DevOps). */
  protected setTarget(m: MonitoredItem, e: Event) {
    const v = (e.target as HTMLInputElement).value || null;
    this.api.setPlanTarget(m.item.workItemId, v, this.ctx.teamId()).subscribe(() => {
      this.toasts.ok(v ? `Target date of ${m.item.workItemId} set to ${longDate(v)} (TeamOps only).` : `Target date of ${m.item.workItemId} cleared.`);
      this.load();
    });
  }

  protected isOpen(m: MonitoredItem) { return this.open().has(m.item.workItemId); }

  /** Ids that are monitored, so the star of a child is filled. */
  protected monitoredIds(): ReadonlySet<number> {
    return new Set([...this.items().map((i) => i.item.workItemId), ...this.extraMonitored()]);
  }

  protected toggle(m: MonitoredItem) {
    const id = m.item.workItemId;
    const wasOpen = this.open().has(id);
    this.open.update((s) => { const n = new Set(s); if (wasOpen) n.delete(id); else n.add(id); return n; });
    if (!wasOpen && !this.trees()[id]) this.reloadTree(m, false);
  }

  protected reloadTree(m: MonitoredItem, refresh: boolean) {
    const id = m.item.workItemId;
    this.loadingTree.update((s) => new Set(s).add(id));
    this.api.tree(id, refresh).subscribe({
      next: (t) => {
        this.trees.update((r) => ({ ...r, [id]: t }));
        this.loadingTree.update((s) => { const n = new Set(s); n.delete(id); return n; });
        if (refresh) { this.toasts.ok(`Refreshed ${id}.`); this.load(); }
      },
      error: () => this.loadingTree.update((s) => { const n = new Set(s); n.delete(id); return n; }),
    });
  }

  protected monitorChild(n: TreeNode) {
    this.api.addMonitored(n.item.workItemId).subscribe(() => {
      this.extraMonitored.update((s) => new Set(s).add(n.item.workItemId));
      this.toasts.ok(`${n.item.workItemType} ${n.item.workItemId} added to monitoring.`);
      this.load();
    });
  }

  protected refresh() {
    this.busy.set(true);
    this.api.refreshMonitored().subscribe({
      next: (r) => {
        this.busy.set(false);
        this.toasts.ok(`Refreshed ${r.itemsRefreshed} item(s) under ${r.monitored} monitored item(s).`);
        this.trees.set({});
        this.load();
        [...this.open()].forEach((id) => { const m = this.items().find((x) => x.item.workItemId === id); if (m) this.reloadTree(m, false); });
      },
      error: () => this.busy.set(false),
    });
  }

  protected remove(m: MonitoredItem) {
    this.api.removeMonitored(m.item.workItemId).subscribe(() => {
      this.items.update((l) => l.filter((x) => x !== m));
      this.toasts.info(`Stopped monitoring ${m.item.workItemId}.`);
    });
  }
}
