import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../api';
import { LinkCandidate, LinkedItem } from '../models';
import { Context, Toasts, ago, fmtHours } from '../state';

const key = (c: { targetId: number; linkType: string }) => `${c.targetId}|${c.linkType}`;

/** Order in which relationship groups are listed (anything else follows alphabetically). */
const GROUP_ORDER = ['Related', 'Predecessor', 'Successor', 'Tested By', 'Tests', 'Affects', 'Affected By', 'Duplicate', 'Duplicate Of', 'Parent', 'Child'];

/**
 * Links of a work item other than its normal children (Related, Predecessor, Successor, Tested By ...).
 * The user first LISTS the links that exist in Azure DevOps, ticks the ones to fetch, and only those are fetched.
 * Read-only: nothing is ever written to Azure DevOps.
 */
@Component({
  selector: 'app-linked-items',
  imports: [RouterLink],
  template: `
    <div class="card">
      <div class="row">
        <div class="grow">
          <h2 style="margin:0">Linked items</h2>
          <div class="muted small">Items linked to {{ sourceId() }} by Related, Predecessor, Successor, Tested By … links. Choose which ones to fetch from Azure DevOps.</div>
        </div>
        <button class="primary" (click)="find()" [disabled]="finding()">
          @if (finding()) { <span class="spinner"></span> Looking… } @else { 🔍 Find linked items in Azure DevOps }
        </button>
      </div>

      @if (candidates(); as list) {
        <div class="panel">
          @if (list.length === 0) {
            <div class="muted">This work item has no links to other work items in Azure DevOps.</div>
          } @else {
            <div class="row" style="margin-bottom:8px">
              <b>{{ list.length }} link(s) found</b>
              <span class="muted small">{{ selected().size }} selected</span>
              <span class="grow"></span>
              <button (click)="selectAll(true)">Select all</button>
              <button (click)="selectAll(false)" [disabled]="selected().size === 0">Clear</button>
            </div>

            @for (g of groups(); track g.label) {
              <div class="group">
                <label class="check group-head">
                  <input type="checkbox" [checked]="groupState(g.items) === 'all'" [indeterminate]="groupState(g.items) === 'some'"
                         (change)="toggleGroup(g.items, $event)" [attr.aria-label]="'Select all ' + g.label + ' items'">
                  <b>{{ g.label }}</b> <span class="muted small">({{ g.items.length }})</span>
                </label>
                <table>
                  <tbody>
                    @for (c of g.items; track c.targetId + c.linkType) {
                      <tr [class.row-closed]="!c.found">
                        <td style="width:28px">
                          <input type="checkbox" [checked]="selected().has(keyOf(c))" [disabled]="!c.found"
                                 (change)="toggle(c)" [attr.aria-label]="'Select ' + c.targetId">
                        </td>
                        <td class="nowrap">
                          @if (link(c.targetId); as l) { <a [href]="l" target="_blank" rel="noopener">{{ c.targetId }}</a> } @else { {{ c.targetId }} }
                        </td>
                        <td>@if (c.workItemType) { <span class="badge b-info">{{ c.workItemType }}</span> }</td>
                        <td>{{ c.found ? c.title : '(not accessible with this PAT)' }}</td>
                        <td>@if (c.state) { <span class="badge b-grey">{{ c.state }}</span> }</td>
                        <td>{{ c.assignedTo ?? '' }}</td>
                        <td>@if (c.alreadyStored) { <span class="badge b-ok">already fetched</span> }</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }

            <div class="row" style="margin-top:10px">
              <label class="check"><input type="checkbox" [checked]="withChildren()" (change)="withChildren.set(!withChildren())">
                Also fetch all child items of the selected items</label>
              <span class="grow"></span>
              <button class="primary" (click)="fetch()" [disabled]="selected().size === 0 || fetching()">
                @if (fetching()) { <span class="spinner"></span> Fetching… } @else { ⬇ Fetch selected ({{ selected().size }}) }
              </button>
            </div>
          }
        </div>
      }

      <h3 style="margin-top:16px">Fetched links ({{ stored().length }})</h3>
      @if (stored().length === 0) {
        <div class="muted small">No linked items fetched yet.</div>
      } @else {
        <div class="table-wrap">
          <table>
            <thead><tr><th>Relationship</th>
              <th>Item
                <button class="link" (click)="monitorAll()" [disabled]="unmonitoredCount() === 0 || monitoring()"
                        title="Add every fetched linked item to monitoring">
                  @if (unmonitoredCount() === 0) { ★ All monitored } @else { ☆ Add all to monitoring ({{ unmonitoredCount() }}) }
                </button>
              </th><th>State</th><th>Assigned to</th><th class="num">SP</th><th class="num">Hours left</th><th>Fetched</th><th></th></tr></thead>
            <tbody>
              @for (l of stored(); track l.item.workItemId + l.linkType) {
                <tr>
                  <td><span class="badge b-violet">{{ l.label }}</span></td>
                  <td>
                    <span class="badge b-info">{{ l.item.workItemType }}</span>
                    @if (link(l.item.workItemId); as u) { <a [href]="u" target="_blank" rel="noopener">{{ l.item.workItemId }}</a> } @else { {{ l.item.workItemId }} }
                    {{ l.item.title }}
                  </td>
                  <td><span class="badge b-grey">{{ l.item.state }}</span></td>
                  <td>{{ l.item.assignedToName ?? '–' }}</td>
                  <td class="num">{{ l.item.storyPoints ?? '–' }}</td>
                  <td class="num">{{ hours(l.item.remainingWork) }}</td>
                  <td class="nowrap">{{ ago(l.fetchedOn) }}</td>
                  <td class="nowrap">
                    <button (click)="monitorOne(l)" [disabled]="isMonitored(l.item.workItemId)"
                            [title]="isMonitored(l.item.workItemId) ? 'Already monitored' : 'Add to monitoring'"
                            [attr.aria-label]="(isMonitored(l.item.workItemId) ? 'Monitored ' : 'Add to monitoring ') + l.item.workItemId">
                      {{ isMonitored(l.item.workItemId) ? '★' : '☆' }}</button>
                    <a class="btn" routerLink="/work-items" [queryParams]="{ id: l.item.workItemId }" title="Open this item and its children">⌥</a>
                    <a class="btn" routerLink="/plan" [queryParams]="{ id: l.item.workItemId }" title="Plan this item">🗓</a>
                    <button class="danger" (click)="forget(l)" title="Forget this link (the item stays in the local database)" aria-label="Forget link">✕</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </div>
  `,
  styles: `
    .panel { margin-top: 12px; padding: 12px; border: 1px solid var(--line); border-radius: 8px; background: #fbfcff; }
    .group { margin-bottom: 10px; }
    .group-head { padding: 4px 0; }
    .group table td { padding: 4px 8px; }
  `,
})
export class LinkedItems {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly ctx = inject(Context);

  /** The item whose links are shown. */
  readonly sourceId = input.required<number>();

  protected readonly hours = fmtHours;
  protected readonly ago = ago;
  protected readonly keyOf = key;

  protected readonly stored = signal<LinkedItem[]>([]);
  protected readonly candidates = signal<LinkCandidate[] | null>(null);
  protected readonly selected = signal<ReadonlySet<string>>(new Set());
  protected readonly withChildren = signal(false);
  protected readonly finding = signal(false);
  protected readonly monitoring = signal(false);
  protected readonly monitoredIds = signal<ReadonlySet<number>>(new Set());
  protected readonly unmonitoredCount = computed(() => new Set(this.stored().map((l) => l.item.workItemId).filter((id) => !this.monitoredIds().has(id))).size);
  protected readonly fetching = signal(false);

  protected readonly groups = computed(() => {
    const map = new Map<string, LinkCandidate[]>();
    for (const c of this.candidates() ?? []) map.set(c.label, [...(map.get(c.label) ?? []), c]);
    const rank = (l: string) => { const i = GROUP_ORDER.indexOf(l); return i < 0 ? GROUP_ORDER.length : i; };
    return [...map.entries()].map(([label, items]) => ({ label, items })).sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label));
  });

  constructor() {
    effect(() => {
      this.sourceId();
      this.candidates.set(null);
      this.selected.set(new Set());
      this.loadStored();
      this.api.monitoredIds().subscribe((ids) => this.monitoredIds.set(new Set(ids)));
    });
  }

  protected isMonitored(id: number) { return this.monitoredIds().has(id); }

  protected monitorOne(l: LinkedItem) {
    this.api.addMonitoredMany([l.item.workItemId]).subscribe(() => {
      this.monitoredIds.update((s) => new Set(s).add(l.item.workItemId));
      this.toasts.ok(`${l.item.workItemType} ${l.item.workItemId} added to monitoring.`);
    });
  }

  /** Adds every fetched linked item that is not monitored yet. */
  protected monitorAll() {
    const ids = [...new Set(this.stored().map((l) => l.item.workItemId).filter((id) => !this.monitoredIds().has(id)))];
    if (ids.length === 0) return;
    this.monitoring.set(true);
    this.api.addMonitoredMany(ids).subscribe({
      next: (r) => {
        this.monitoring.set(false);
        this.monitoredIds.update((s) => new Set([...s, ...ids]));
        this.toasts.ok(`${r.added} item(s) added to monitoring` + (r.alreadyMonitored ? ` (${r.alreadyMonitored} already monitored)` : '') + '.');
      },
      error: () => this.monitoring.set(false),
    });
  }

  protected link(id: number) { return this.ctx.adoLink(id); }

  private loadStored() { this.api.storedLinks(this.sourceId()).subscribe((l) => this.stored.set(l)); }

  protected find() {
    this.finding.set(true);
    this.api.availableLinks(this.sourceId()).subscribe({
      next: (list) => {
        this.candidates.set(list);
        this.selected.set(new Set());
        this.finding.set(false);
      },
      error: () => this.finding.set(false),
    });
  }

  protected toggle(c: LinkCandidate) {
    this.selected.update((s) => { const n = new Set(s); const k = key(c); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  }

  protected groupState(items: LinkCandidate[]): 'all' | 'some' | 'none' {
    const usable = items.filter((i) => i.found);
    const n = usable.filter((i) => this.selected().has(key(i))).length;
    return n === 0 ? 'none' : n === usable.length ? 'all' : 'some';
  }

  protected toggleGroup(items: LinkCandidate[], e: Event) {
    const on = (e.target as HTMLInputElement).checked;
    this.selected.update((s) => {
      const n = new Set(s);
      for (const i of items.filter((x) => x.found)) { if (on) n.add(key(i)); else n.delete(key(i)); }
      return n;
    });
  }

  protected selectAll(on: boolean) {
    this.selected.set(on ? new Set((this.candidates() ?? []).filter((c) => c.found).map(key)) : new Set());
  }

  protected fetch() {
    const chosen = (this.candidates() ?? []).filter((c) => this.selected().has(key(c)))
      .map((c) => ({ targetId: c.targetId, linkType: c.linkType }));
    if (chosen.length === 0) return;
    this.fetching.set(true);
    this.api.fetchLinks(this.sourceId(), chosen, this.withChildren()).subscribe({
      next: (r) => {
        this.fetching.set(false);
        this.toasts.ok(r.message);
        this.loadStored();
        this.find();   // refresh the "already fetched" marks
      },
      error: () => this.fetching.set(false),
    });
  }

  protected forget(l: LinkedItem) {
    this.api.removeLink(this.sourceId(), l.item.workItemId, l.linkType).subscribe(() => {
      this.stored.update((s) => s.filter((x) => x !== l));
      this.toasts.info(`Link to ${l.item.workItemId} forgotten.`);
    });
  }
}
