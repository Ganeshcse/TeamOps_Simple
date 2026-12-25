import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../api';
import { TreeNode, TreeResult } from '../models';
import { LinkedItems } from '../shared/linked-items';
import { TreeTable } from '../shared/tree-table';
import { Context, Toasts, ago, fmtHours, shortDate } from '../state';

@Component({
  selector: 'app-work-items',
  imports: [TreeTable, LinkedItems, RouterLink],
  template: `
    <div class="page">
      <div class="page-head"><div class="grow">
        <h1>Work Items</h1>
        <div class="sub">Enter an Epic, Feature or User Story id to fetch it and all of its child items from Azure DevOps.</div>
      </div></div>

      <div class="card">
        <form class="row" (submit)="$event.preventDefault(); fetch(true)">
          <label class="field">Work item id
            <input type="number" min="1" inputmode="numeric" [value]="idText()" (input)="idText.set(val($event))" placeholder="e.g. 12345" style="width:160px" aria-label="Work item id">
          </label>
          <button class="primary" type="submit" [disabled]="!validId() || loading()" style="align-self:flex-end">
            @if (loading()) { <span class="spinner"></span> Fetching… } @else { ⟳ Fetch from Azure DevOps }
          </button>
          <button type="button" (click)="fetch(false)" [disabled]="!validId() || loading()" style="align-self:flex-end" title="Show what is already stored locally">Show stored copy</button>
        </form>
      </div>

      @if (result(); as r) {
        <div class="card">
          <div class="row">
            <div class="grow">
              <h2 style="margin:0">{{ r.root.item.workItemType }} {{ r.root.item.workItemId }} – {{ r.root.item.title }}</h2>
              <div class="muted small">{{ total() }} item(s) · fetched {{ ago(r.lastSyncedOn) }}
                @if (r.root.item.targetDate) { · target {{ date(r.root.item.targetDate) }}
                  @if (r.root.daysToTarget !== null) { (<span [style.color]="r.root.daysToTarget < 0 ? 'var(--bad)' : ''">{{ r.root.daysToTarget < 0 ? -r.root.daysToTarget + ' day(s) overdue' : r.root.daysToTarget + ' day(s) left' }}</span>) } }
              </div>
            </div>
            <a class="btn" routerLink="/plan" [queryParams]="{ id: r.root.item.workItemId }" title="Set a target date and plan resources for this item">🗓 Plan</a>
            <button class="primary" (click)="monitor(r.root)" [disabled]="r.root.monitored || justMonitored().has(r.root.item.workItemId)">{{ r.root.monitored || justMonitored().has(r.root.item.workItemId) ? '★ Monitored' : '☆ Add to monitoring' }}</button>
          </div>
          <div class="tiles" style="margin:12px 0 0">
            <div class="tile"><div class="k">Progress</div><div class="v">{{ r.root.rollup.percentComplete }}%</div>
              <div class="bar" [class.good]="r.root.rollup.percentComplete >= 100"><span [style.width.%]="r.root.rollup.percentComplete"></span></div></div>
            <div class="tile"><div class="k">Story points</div><div class="v">{{ r.root.rollup.closedStoryPoints }} / {{ r.root.rollup.storyPoints }}</div>
              <div class="s">{{ r.root.rollup.closedStoryCount }} / {{ r.root.rollup.storyCount }} stories closed@if (r.root.item.storyPoints !== null) { · own estimate on this item: {{ r.root.item.storyPoints }} }</div></div>
            <div class="tile"><div class="k">Tasks</div><div class="v">{{ r.root.rollup.closedTaskCount }} / {{ r.root.rollup.taskCount }}</div><div class="s">{{ hours(r.root.rollup.completedHours) }} done · {{ hours(r.root.rollup.remainingHours) }} left</div></div>
          </div>
        </div>

        <app-linked-items [sourceId]="r.root.item.workItemId" />

        <app-tree-table [root]="r.root" [justMonitored]="justMonitored()" (monitor)="monitor($event)" />
        <div style="height:14px"></div>

        <div class="card">
          <h2>Contribution</h2>
          <p class="muted small" style="margin-top:-6px">Who contributed what under {{ r.root.item.workItemType }} {{ r.root.item.workItemId }}: hours logged on tasks and story points owned / closed.</p>
          <table>
            <thead><tr><th>Person</th><th class="num">Tasks (closed / total)</th><th class="num">Hours done</th><th class="num">Hours left</th><th class="num">SP closed / owned</th></tr></thead>
            <tbody>
              @for (c of r.contributions; track c.person) {
                <tr><td>{{ c.person }}</td><td class="num">{{ c.closedTasks }} / {{ c.tasks }}</td><td class="num">{{ hours(c.completedHours) }}</td>
                  <td class="num">{{ hours(c.remainingHours) }}</td><td class="num">{{ c.storyPointsClosed }} / {{ c.storyPointsOwned }}</td></tr>
              }
            </tbody>
          </table>
        </div>
      } @else if (!loading()) {
        <div class="card empty">Nothing loaded yet.</div>
      }
    </div>
  `,
})
export class WorkItems {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  protected readonly ctx = inject(Context);

  /** Optional ?id=123 query parameter (component input binding). */
  readonly id = input<string>();

  protected readonly hours = fmtHours;
  protected readonly ago = ago;
  protected readonly date = shortDate;

  protected readonly idText = signal('');
  protected readonly loading = signal(false);
  protected readonly result = signal<TreeResult | null>(null);
  protected readonly justMonitored = signal<ReadonlySet<number>>(new Set());

  protected readonly validId = computed(() => /^\d+$/.test(this.idText().trim()) && Number(this.idText()) > 0);

  constructor() {
    effect(() => {
      const q = this.id();
      if (q && /^\d+$/.test(q)) { this.idText.set(q); this.fetch(false); }
    });
  }

  protected val(e: Event) { return (e.target as HTMLInputElement).value; }
  protected link(id: number) { return this.ctx.adoLink(id); }

  protected fetch(refresh: boolean) {
    if (!this.validId()) return;
    this.loading.set(true);
    this.api.tree(Number(this.idText().trim()), refresh).subscribe({
      next: (r) => {
        this.result.set(r);
        this.justMonitored.set(new Set());
        this.loading.set(false);
        if (refresh) this.toasts.ok(`Fetched ${this.countNodes(r.root)} work item(s).`);
      },
      error: () => this.loading.set(false),
    });
  }

  private countNodes(n: TreeNode): number { return 1 + n.children.reduce((a, c) => a + this.countNodes(c), 0); }
  protected total() { const r = this.result(); return r ? this.countNodes(r.root) : 0; }

  protected monitor(n: TreeNode) {
    this.api.addMonitored(n.item.workItemId).subscribe(() => {
      this.justMonitored.update((s) => new Set(s).add(n.item.workItemId));
      this.toasts.ok(`${n.item.workItemType} ${n.item.workItemId} added to monitoring.`);
    });
  }
}
