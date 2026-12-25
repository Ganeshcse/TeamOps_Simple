import { Component, computed, inject, input, output, signal } from '@angular/core';
import { TreeNode } from '../models';
import { Context, ago, fmtHours, shortDate } from '../state';

interface FlatRow { node: TreeNode; depth: number; hasChildren: boolean; }

/** Hierarchy table (item + all children) with progress, story points, hours and target date. */
@Component({
  selector: 'app-tree-table',
  template: `
    <div class="row" style="margin-bottom:8px">
      <button (click)="expandAll()">Expand all</button>
      <button (click)="collapseAll()">Collapse all</button>
      <span class="muted small">{{ rows().length }} of {{ total() }} item(s) shown</span>
    </div>
    <div class="card table-wrap" style="padding:0; margin-bottom:0">
      <table>
        <thead><tr>
          <th>Item</th><th>State</th><th>Assignee</th>
          <th class="num" title="Story points of the item itself (Epic / Feature / Story) and, for containers, the total of the stories below">Story points</th>
          <th class="num">Hours done / left</th><th style="min-width:130px">Progress</th><th>Target</th><th>Last changed</th><th></th>
        </tr></thead>
        <tbody>
          @for (row of rows(); track row.node.item.workItemId) {
            @let n = row.node;
            <tr [class.row-closed]="n.isClosed">
              <td [style.padding-left.px]="10 + row.depth * 22" class="nowrap">
                @if (row.hasChildren) { <button class="link" (click)="flip(n.item.workItemId)" [attr.aria-label]="collapsed().has(n.item.workItemId) ? 'Expand' : 'Collapse'">{{ collapsed().has(n.item.workItemId) ? '▸' : '▾' }}</button> } @else { <span style="display:inline-block;width:22px"></span> }
                <span class="badge" [class]="typeCls(n.item.workItemType)">{{ n.item.workItemType }}</span>
                @if (link(n.item.workItemId); as l) { <a [href]="l" target="_blank" rel="noopener">{{ n.item.workItemId }}</a> } @else { {{ n.item.workItemId }} }
                {{ n.item.title }}
              </td>
              <td><span class="badge" [class]="n.isClosed ? 'b-ok' : 'b-grey'">{{ n.item.state }}</span></td>
              <td>{{ n.item.assignedToName ?? '–' }}</td>
              <td class="num">
                @if (n.item.workItemType !== 'Task') {
                  <b>{{ n.item.storyPoints ?? '–' }}</b>
                  @if (isContainer(n) && n.rollup.storyCount > 0) {
                    <div class="small muted" title="Story points of the stories below: closed / total">Σ stories {{ n.rollup.closedStoryPoints }} / {{ n.rollup.storyPoints }}</div>
                  }
                }
              </td>
              <td class="num">{{ n.rollup.taskCount ? hours(n.rollup.completedHours) + ' / ' + hours(n.rollup.remainingHours) : '–' }}</td>
              <td><div class="bar" [class.good]="n.rollup.percentComplete >= 100"><span [style.width.%]="n.rollup.percentComplete"></span></div><span class="small muted">{{ n.rollup.percentComplete }}%</span></td>
              <td class="nowrap">@if (n.item.targetDate) { {{ date(n.item.targetDate) }} @if (n.daysToTarget !== null && !n.isClosed) { <span class="small" [style.color]="n.daysToTarget < 0 ? 'var(--bad)' : 'var(--muted)'">({{ n.daysToTarget }}d)</span> } } @else { – }</td>
              <td class="nowrap" [title]="n.item.changedDate">{{ ago(n.item.changedDate) }}<div class="small muted">{{ n.item.changedBy }}</div></td>
              <td>
                @if (n.item.workItemType !== 'Task') {
                  <button class="link" (click)="monitor.emit(n)" [disabled]="isMonitored(n)" [title]="isMonitored(n) ? 'Already monitored' : 'Add to monitoring'">{{ isMonitored(n) ? '★' : '☆' }}</button>
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
})
export class TreeTable {
  private readonly ctx = inject(Context);
  readonly root = input.required<TreeNode>();
  readonly monitor = output<TreeNode>();
  /** Ids the parent has just added to monitoring (the tree data itself is not re-fetched). */
  readonly justMonitored = input<ReadonlySet<number>>(new Set());

  protected readonly hours = fmtHours;
  protected readonly ago = ago;
  protected readonly date = shortDate;
  protected readonly collapsed = signal<Set<number>>(new Set());

  protected readonly rows = computed<FlatRow[]>(() => {
    const out: FlatRow[] = [];
    const hidden = this.collapsed();
    const walk = (n: TreeNode, depth: number) => {
      out.push({ node: n, depth, hasChildren: n.children.length > 0 });
      if (!hidden.has(n.item.workItemId)) n.children.forEach((c) => walk(c, depth + 1));
    };
    walk(this.root(), 0);
    return out;
  });

  protected total() { const c = (n: TreeNode): number => 1 + n.children.reduce((a, k) => a + c(k), 0); return c(this.root()); }
  protected link(id: number) { return this.ctx.adoLink(id); }
  protected isContainer(n: TreeNode) { return n.item.workItemType === 'Epic' || n.item.workItemType === 'Feature'; }
  protected isMonitored(n: TreeNode) { return n.monitored || this.justMonitored().has(n.item.workItemId); }

  protected flip(id: number) {
    this.collapsed.update((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  protected expandAll() { this.collapsed.set(new Set()); }
  protected collapseAll() {
    // collapse every branch below the root so only the root's direct children stay visible
    const s = new Set<number>();
    const root = this.root();
    const walk = (n: TreeNode) => { if (n !== root && n.children.length) s.add(n.item.workItemId); n.children.forEach(walk); };
    walk(root);
    this.collapsed.set(s);
  }

  protected typeCls(t: string) {
    return t === 'Epic' ? 'b-violet' : t === 'Feature' ? 'b-info' : t === 'Task' ? 'b-grey' : t === 'Bug' ? 'b-bad' : 'b-warn';
  }
}
