import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../api';
import { Ancestor, MonitoredItem, MonitoredSearchHit, TreeNode, TreeResult } from '../models';
import { TreeTable } from '../shared/tree-table';
import { Context, PLAN_STATUS, Toasts, ago, fmtHours, longDate, shortDate } from '../state';

interface GroupParent { id: number; type: string; title: string; state: string; monitored: boolean; }
interface ItemGroup { key: string; label: string; parent: GroupParent | null; items: MonitoredItem[]; total: number; }
interface TlRow { left: number; width: number; proj: number | null; color: string; tip: string; }
interface Timeline { rows: Map<number, TlRow>; ticks: { pos: number; label: string }[]; today: number; noTarget: MonitoredItem[]; }

type View = 'table' | 'compact' | 'cards' | 'timeline';
type Quick = '' | 'open' | 'closed' | 'atrisk' | 'late' | 'overdue' | 'unread' | 'unplanned';
type SortKey = '' | 'item' | 'state' | 'progress' | 'target' | 'plan' | 'activity';

const DAY = 86_400_000;
const PLAN_RANK = ['Late', 'NoCapacity', 'AtRisk', 'NoTarget', 'NoEstimate', 'OnTrack', 'Complete'];
const LS = { view: 'teamops.monitoredView', size: 'teamops.monitoredPageSize', group: 'teamops.monitoredGroupBy' };

@Component({
  selector: 'app-monitored',
  styles: `
    .tabs2 { display: inline-flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
    .tabs2 button { border: none; border-radius: 0; border-right: 1px solid var(--line); }
    .tabs2 button:last-child { border-right: none; }
    .tabs2 button.on { background: var(--brand-soft); color: var(--brand); font-weight: 600; }
    .scroll { max-height: 72vh; overflow: auto; padding: 0; }
    thead th { z-index: 3; }
    th button.sort { border: none; background: none; padding: 0; font: inherit; text-transform: inherit; letter-spacing: inherit; color: inherit; font-weight: 700; }
    th button.sort:hover { color: var(--brand); }
    tr.group-row td { background: #eef2fa; border-top: 2px solid #c9d4ea; padding-top: 7px; padding-bottom: 7px; position: sticky; top: 33px; z-index: 2; }
    .star { font-size: 16px; }
    mark { background: #ffe58a; color: inherit; padding: 0 1px; border-radius: 2px; }
    .hits { margin-top: 3px; font-size: 12px; color: var(--muted); }
    .hits div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 560px; }
    .pager { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 8px 12px; }
    .pager .grow { flex: 1; }

    /* compact table: one short line per item */
    table.compact .c-opt { display: none; }
    table.compact .plan-extra { display: none; }
    table.compact td, table.compact th { padding-top: 4px; padding-bottom: 4px; }
    table.compact .ttl { display: inline-block; max-width: 420px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; }
    table.compact td.plan { min-width: 0 !important; }
    table.compact tr.group-row td { top: 23px; }

    /* cards */
    .group-head { background: #eef2fa; border-top: 2px solid #c9d4ea; padding: 7px 12px; position: sticky; top: 0; z-index: 2; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 12px; padding: 12px; }
    .mcard { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; background: #fff; display: flex; flex-direction: column; gap: 6px; box-shadow: 0 1px 2px rgba(20, 33, 61, .05); }
    .mcard.closed { background: #f7f8fb; color: var(--muted); }
    .mcard.risk { box-shadow: inset 4px 0 0 var(--bad); }
    .mcard .ttl2 { font-weight: 600; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .mcard .meta { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; font-size: 12px; color: var(--muted); }
    .mcard .foot { display: flex; gap: 10px; align-items: center; margin-top: auto; font-size: 12.5px; }
    .mcard .grow { flex: 1; }

    /* timeline */
    .tl { min-width: 860px; }
    .tl-head, .tl-row { display: flex; align-items: stretch; border-bottom: 1px solid var(--line); }
    .tl-head { position: sticky; top: 0; background: #fafbfd; z-index: 4; }
    .tl-label { width: 300px; flex: none; padding: 5px 10px; font-size: 12.5px; overflow: hidden; }
    .tl-label .t { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
    .tl-track { position: relative; flex: 1; min-height: 34px; }
    .tl-head .tl-track { min-height: 28px; }
    .tick { position: absolute; top: 0; bottom: 0; border-left: 1px solid #e3e7ef; font-size: 11px; color: var(--muted); padding-left: 3px; white-space: nowrap; }
    .tl-head .tick { padding-top: 5px; }
    .today { position: absolute; top: 0; bottom: 0; width: 0; border-left: 2px solid var(--bad); z-index: 1; }
    .tl-bar { position: absolute; top: 9px; height: 16px; border-radius: 4px; opacity: .35; }
    .tl-bar .fill { height: 100%; border-radius: 4px; opacity: 1; }
    .tl-proj { position: absolute; top: 7px; width: 10px; height: 10px; transform: rotate(45deg) translateX(-50%); border: 2px solid #1d2433; background: #fff; z-index: 2; margin-top: 8px; }
  `,
  imports: [RouterLink, TreeTable, NgTemplateOutlet],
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
        <!-- summary: click a tile to filter by it -->
        <div class="tiles" role="group" aria-label="Summary – click to filter">
          @for (t of tiles(); track t.key) {
            <button class="tile" [class.on]="quick() === t.key" [class.hot]="t.hot && t.count > 0" [class.warm]="t.warm && t.count > 0"
                    (click)="setQuick(t.key)" [attr.aria-pressed]="quick() === t.key" [title]="t.hint">
              <div class="k">{{ t.label }}</div><div class="v">{{ t.count }}</div><div class="s">{{ t.sub }}</div>
            </button>
          }
        </div>

        <div class="card filters">
          <div class="row" style="align-items:flex-end">
            <label class="field">Search (title, ID, note, assignee, tags – also in fetched child items)
              <input type="search" [value]="q()" (input)="onSearch(val($event))" placeholder="at least 2 characters" style="width:300px" aria-label="Search monitored items and their fetched children">
            </label>
            <label class="field">Work item type
              <select (change)="fType.set(val($event))" aria-label="Filter by work item type">
                <option value="">All types</option>
                @for (t of types(); track t) { <option [value]="t" [selected]="t === fType()">{{ t }}</option> }
              </select>
            </label>
            <label class="field">Work item number
              <input type="search" inputmode="numeric" [value]="fId()" (input)="fId.set(val($event))" placeholder="e.g. 11862" style="width:130px" aria-label="Filter by work item number">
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
            <label class="field">Group by parent
              <select (change)="setGroupBy(val($event))" aria-label="Group monitored items by their Epic or Feature">
                <option value="" [selected]="groupBy() === ''">No grouping</option>
                <option value="Feature" [selected]="groupBy() === 'Feature'">Feature</option>
                <option value="Epic" [selected]="groupBy() === 'Epic'">Epic</option>
              </select>
            </label>
            <button (click)="clearFilters()" [disabled]="!filtering()">✕ Clear filters</button>
            <span class="muted small">
              @if (searching()) { <span class="spinner"></span> searching… }
              {{ shown().length }} of {{ items().length }} shown
            </span>
          </div>
        </div>

        <div class="row" style="margin-bottom:10px">
          <div class="tabs2" role="group" aria-label="View">
            @for (v of views; track v.key) {
              <button [class.on]="view() === v.key" (click)="setView(v.key)" [attr.aria-pressed]="view() === v.key" [title]="v.hint">{{ v.icon }} {{ v.label }}</button>
            }
          </div>
          @if (groupBy()) {
            <button (click)="collapseAll(true)" title="Hide the items of every group">▸ Collapse all</button>
            <button (click)="collapseAll(false)" title="Show the items of every group">▾ Expand all</button>
          }
          <div class="grow"></div>
          <ng-container [ngTemplateOutlet]="pager" />
        </div>

        <div class="card scroll" #scroller>
          @if (view() === 'table' || view() === 'compact') {
            <table [class.compact]="view() === 'compact'">
              <thead><tr>
                <th><button class="sort" (click)="sortBy('item')" [attr.aria-label]="'Sort by item'">Item{{ arrow('item') }}</button></th>
                <th><button class="sort" (click)="sortBy('state')">State{{ arrow('state') }}</button></th>
                <th class="c-opt">Owner</th>
                <th style="min-width:130px"><button class="sort" (click)="sortBy('progress')">Progress{{ arrow('progress') }}</button></th>
                <th class="num c-opt" title="Story points of the item itself, and the total of the stories below">Story points</th>
                <th class="num c-opt">Tasks</th>
                <th><button class="sort" (click)="sortBy('target')">Target date{{ arrow('target') }}</button></th>
                <th><button class="sort" (click)="sortBy('plan')">Plan{{ arrow('plan') }}</button></th>
                <th class="c-opt">Insights</th>
                <th class="c-opt"><button class="sort" (click)="sortBy('activity')">Last activity{{ arrow('activity') }}</button></th>
                <th></th>
              </tr></thead>
              <tbody>
                @for (g of pageGroups(); track g.key) {
                  @if (groupBy()) {
                    <tr class="group-row"><td colspan="11"><ng-container [ngTemplateOutlet]="groupHead" [ngTemplateOutletContext]="{ $implicit: g }" /></td></tr>
                  }
                  @if (!isCollapsed(g.key)) {
                    @for (m of g.items; track m.item.workItemId) {
                      <tr [class.row-closed]="m.isClosed" [class.row-risk]="isOverdue(m)">
                        <td>
                          <button class="link" (click)="toggle(m)" [attr.aria-expanded]="isOpen(m)" [attr.aria-label]="(isOpen(m) ? 'Hide' : 'Show') + ' child items of ' + m.item.workItemId">{{ isOpen(m) ? '▾' : '▸' }}</button>
                          <span class="badge b-info">{{ m.item.workItemType }}</span>
                          @if (link(m.item.workItemId); as l) { <a [href]="l" target="_blank" rel="noopener">{{ m.item.workItemId }}</a> } @else { {{ m.item.workItemId }} }
                          <span class="ttl" [title]="m.item.title">@for (p of parts(m.item.title); track $index) { @if (p.hit) { <mark>{{ p.t }}</mark> } @else { {{ p.t }} } }</span>
                          @if (m.unreadChanges) { <a class="badge b-bad" routerLink="/changes" [queryParams]="{ root: m.item.workItemId }" title="Unread changes in this item or below it">🔔 {{ m.unreadChanges }}</a> }
                          @if (m.note) { <div class="small muted c-opt">{{ m.note }}</div> }
                          @if (hitsOf(m); as hs) {
                            <div class="hits">
                              @for (h of hs.slice(0, 5); track h.workItemId) {
                                <div>↳ <span class="badge b-grey">{{ h.workItemType }}</span> {{ h.workItemId }}
                                  @for (p of parts(h.title); track $index) { @if (p.hit) { <mark>{{ p.t }}</mark> } @else { {{ p.t }} } }
                                  <span class="muted">({{ h.state }})</span></div>
                              }
                              @if (hs.length > 5) { <div>… and {{ hs.length - 5 }} more matching item(s) below</div> }
                            </div>
                          }
                        </td>
                        <td><span class="badge" [class]="m.isClosed ? 'b-ok' : 'b-grey'">{{ m.item.state }}</span></td>
                        <td class="c-opt">{{ m.item.assignedToName ?? '–' }}</td>
                        <td><div class="bar" [class.good]="m.rollup.percentComplete >= 100"><span [style.width.%]="m.rollup.percentComplete"></span></div><span class="small muted">{{ m.rollup.percentComplete }}%</span></td>
                        <td class="num c-opt"><b>{{ m.item.storyPoints ?? '–' }}</b><div class="small muted">Σ stories {{ m.rollup.closedStoryPoints }} / {{ m.rollup.storyPoints }}</div></td>
                        <td class="num c-opt">{{ m.rollup.closedTaskCount }} / {{ m.rollup.taskCount }}<div class="small muted">{{ hours(m.rollup.remainingHours) }} left</div></td>
                        <td class="nowrap">
                          <input type="date" [value]="targetOf(m) ?? ''" (change)="setTarget(m, $event)" style="width:140px"
                                 [attr.aria-label]="'Target date of ' + m.item.workItemId" title="Target date for completing this item (kept in TeamOps only, never written to Azure DevOps)">
                          @if (m.plan?.targetSource === 'Azure DevOps') { <div class="small muted plan-extra">from Azure DevOps</div> }
                          @if (m.daysToTarget !== null && !m.isClosed && !m.plan?.targetDate) { <div class="small" [style.color]="m.daysToTarget < 0 ? 'var(--bad)' : 'var(--muted)'">{{ m.daysToTarget < 0 ? -m.daysToTarget + ' d overdue' : m.daysToTarget + ' d left' }}</div> }
                        </td>
                        <td class="plan" style="min-width:200px">
                          @if (m.plan; as p) {
                            <span class="badge" [class]="status(p.status).cls">{{ status(p.status).label }}</span>
                            @if (p.projectedCompletion) {
                              <div class="small plan-extra">finishes {{ long(p.projectedCompletion) }}
                                @if (p.daysVsTarget !== null) { <span [style.color]="p.daysVsTarget > 0 ? 'var(--bad)' : 'var(--ok)'">({{ p.daysVsTarget > 0 ? '+' : '' }}{{ p.daysVsTarget }}d)</span> }</div>
                            }
                            @if (p.openStories > 0) {
                              <div class="small plan-extra" [style.color]="p.needingAttention ? 'var(--warn)' : 'var(--muted)'">{{ p.needingAttention }} of {{ p.openStories }} stories need attention@if (p.notAssigned) { · {{ p.notAssigned }} unassigned }</div>
                            }
                            @if ((p.additionalResourcesNeeded ?? 0) > 0) { <div class="small plan-extra" style="color:var(--bad)">add ≈ {{ p.additionalResourcesNeeded }} resource(s)</div> }
                          }
                          <a routerLink="/plan" [queryParams]="{ id: m.item.workItemId }">{{ m.plan?.hasPlan ? 'Open plan →' : 'Plan →' }}</a>
                        </td>
                        <td class="c-opt">
                          @if (m.newChildrenLast7Days) { <span class="badge b-violet">{{ m.newChildrenLast7Days }} new item(s) in 7d</span> }
                          @if (m.newlyAssignedChildren) { <span class="badge b-info">{{ m.newlyAssignedChildren }} newly assigned</span> }
                          @if (m.daysSinceChange >= 7 && !m.isClosed) { <span class="badge b-warn">No change for {{ m.daysSinceChange }}d</span> }
                          @if (!m.newChildrenLast7Days && !m.newlyAssignedChildren && (m.daysSinceChange < 7 || m.isClosed)) { <span class="muted small">{{ m.childCount }} child item(s)</span> }
                        </td>
                        <td class="nowrap c-opt">{{ m.daysSinceChange === 0 ? 'today' : m.daysSinceChange + 'd ago' }}<div class="small muted">{{ m.item.changedBy }}</div></td>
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
                  }
                }
              </tbody>
            </table>
          }

          @if (view() === 'cards') {
            @for (g of pageGroups(); track g.key) {
              @if (groupBy()) { <div class="group-head"><ng-container [ngTemplateOutlet]="groupHead" [ngTemplateOutletContext]="{ $implicit: g }" /></div> }
              @if (!isCollapsed(g.key)) {
                <div class="cards">
                  @for (m of g.items; track m.item.workItemId) {
                    <div class="mcard" [class.closed]="m.isClosed" [class.risk]="isOverdue(m)">
                      <div class="meta">
                        <span class="badge b-info">{{ m.item.workItemType }}</span>
                        @if (link(m.item.workItemId); as l) { <a [href]="l" target="_blank" rel="noopener">{{ m.item.workItemId }}</a> } @else { {{ m.item.workItemId }} }
                        <span class="badge" [class]="m.isClosed ? 'b-ok' : 'b-grey'">{{ m.item.state }}</span>
                        <span class="grow"></span>
                        @if (m.unreadChanges) { <a class="badge b-bad" routerLink="/changes" [queryParams]="{ root: m.item.workItemId }" title="Unread changes">🔔 {{ m.unreadChanges }}</a> }
                        <button class="danger" (click)="remove(m)" title="Stop monitoring" aria-label="Stop monitoring">✕</button>
                      </div>
                      <div class="ttl2" [title]="m.item.title">@for (p of parts(m.item.title); track $index) { @if (p.hit) { <mark>{{ p.t }}</mark> } @else { {{ p.t }} } }</div>
                      <div><div class="bar" [class.good]="m.rollup.percentComplete >= 100"><span [style.width.%]="m.rollup.percentComplete"></span></div></div>
                      <div class="meta">
                        <span>{{ m.rollup.percentComplete }}% done</span>
                        <span>· {{ m.rollup.closedTaskCount }}/{{ m.rollup.taskCount }} tasks</span>
                        <span>· {{ hours(m.rollup.remainingHours) }} left</span>
                        <span>· SP {{ m.rollup.closedStoryPoints }}/{{ m.rollup.storyPoints }}</span>
                      </div>
                      <div class="meta">
                        @if (targetOf(m); as td) {
                          <span>🎯 {{ long(td) }}</span>
                          @if (!m.isClosed && m.daysToTarget !== null) { <span [style.color]="m.daysToTarget < 0 ? 'var(--bad)' : 'var(--muted)'">{{ m.daysToTarget < 0 ? -m.daysToTarget + ' d overdue' : m.daysToTarget + ' d left' }}</span> }
                        } @else { <span>No target date</span> }
                        @if (m.plan; as p) { <span class="badge" [class]="status(p.status).cls">{{ status(p.status).label }}</span> }
                      </div>
                      @if (m.item.assignedToName) { <div class="meta">👤 {{ m.item.assignedToName }}</div> }
                      @if (hitsOf(m); as hs) {
                        <div class="hits">@for (h of hs.slice(0, 3); track h.workItemId) { <div>↳ {{ h.workItemId }} @for (p of parts(h.title); track $index) { @if (p.hit) { <mark>{{ p.t }}</mark> } @else { {{ p.t }} } }</div> }
                          @if (hs.length > 3) { <div>… and {{ hs.length - 3 }} more</div> }</div>
                      }
                      <div class="foot">
                        <button (click)="focus(m)" title="Show this item in the table with its child items">▸ Children</button>
                        <a routerLink="/plan" [queryParams]="{ id: m.item.workItemId }">{{ m.plan?.hasPlan ? 'Open plan →' : 'Plan →' }}</a>
                        <span class="grow"></span>
                        <span class="muted">{{ m.daysSinceChange === 0 ? 'changed today' : 'changed ' + m.daysSinceChange + 'd ago' }}</span>
                      </div>
                    </div>
                  }
                </div>
              }
            }
          }

          @if (view() === 'timeline') {
            @let tl = timeline();
            <div class="tl">
              <div class="tl-head">
                <div class="tl-label muted small"><b>Item</b> – bar: start → target, filled = progress, ◇ = projected finish, red line = today</div>
                <div class="tl-track">
                  @for (k of tl.ticks; track k.pos) { <span class="tick" [style.left.%]="k.pos">{{ k.label }}</span> }
                  <span class="today" [style.left.%]="tl.today" title="Today"></span>
                </div>
              </div>
              @for (g of pageGroups(); track g.key) {
                @if (groupBy()) { <div class="group-head" style="top:28px"><ng-container [ngTemplateOutlet]="groupHead" [ngTemplateOutletContext]="{ $implicit: g }" /></div> }
                @if (!isCollapsed(g.key)) {
                  @for (m of g.items; track m.item.workItemId) {
                    @if (tl.rows.get(m.item.workItemId); as r) {
                      <div class="tl-row">
                        <div class="tl-label">
                          <span class="t"><span class="badge b-info">{{ m.item.workItemType }}</span>
                            @if (link(m.item.workItemId); as l) { <a [href]="l" target="_blank" rel="noopener">{{ m.item.workItemId }}</a> } @else { {{ m.item.workItemId }} }
                            @if (m.unreadChanges) { <a class="badge b-bad" routerLink="/changes" [queryParams]="{ root: m.item.workItemId }">🔔 {{ m.unreadChanges }}</a> }
                            <span [title]="m.item.title">{{ m.item.title }}</span></span>
                        </div>
                        <div class="tl-track">
                          @for (k of tl.ticks; track k.pos) { <span class="tick" [style.left.%]="k.pos"></span> }
                          <span class="today" [style.left.%]="tl.today"></span>
                          <div class="tl-bar" [style.left.%]="r.left" [style.width.%]="r.width" [style.background]="r.color" [title]="r.tip">
                            <div class="fill" [style.width.%]="m.rollup.percentComplete" [style.background]="r.color"></div>
                          </div>
                          @if (r.proj !== null) { <span class="tl-proj" [style.left.%]="r.proj" [title]="'Projected finish – ' + r.tip"></span> }
                        </div>
                      </div>
                    }
                  }
                }
              }
              @if (tl.noTarget.length > 0) {
                <div class="group-head" style="top:28px"><b>No target date</b> <span class="muted small">· {{ tl.noTarget.length }} item(s) cannot be placed on the timeline – set a target date in the table view</span></div>
                @for (m of tl.noTarget; track m.item.workItemId) {
                  <div class="tl-row"><div class="tl-label" style="width:auto"><span class="badge b-info">{{ m.item.workItemType }}</span> {{ m.item.workItemId }} {{ m.item.title }}
                    <span class="badge" [class]="m.isClosed ? 'b-ok' : 'b-grey'">{{ m.item.state }}</span></div></div>
                }
              }
            </div>
          }

          @if (shown().length === 0) { <div class="empty" style="padding:16px">No monitored item matches the filters.</div> }
        </div>
        <div class="card" style="padding:0"><ng-container [ngTemplateOutlet]="pager" /></div>
      }
    </div>

    <ng-template #groupHead let-g>
      <button class="link" (click)="toggleGroup(g.key)" [attr.aria-expanded]="!isCollapsed(g.key)" [attr.aria-label]="(isCollapsed(g.key) ? 'Show' : 'Hide') + ' items of ' + g.label">{{ isCollapsed(g.key) ? '▸' : '▾' }}</button>
      @if (g.parent; as p) {
        <button class="link star" (click)="monitorParent(p)" [disabled]="p.monitored || addingParent() === p.id"
                [title]="p.monitored ? 'Monitored' : 'Not monitored – click to fetch it and add it to monitoring'" [attr.aria-label]="p.monitored ? 'Monitored' : 'Add ' + p.id + ' to monitoring'">
          @if (addingParent() === p.id) { <span class="spinner"></span> } @else { {{ p.monitored ? '★' : '☆' }} }</button>
        <span class="badge b-info">{{ p.type }}</span>
        @if (link(p.id); as l) { <a [href]="l" target="_blank" rel="noopener">{{ p.id }}</a> } @else { {{ p.id }} }
        <b>{{ p.title }}</b> <span class="badge b-grey">{{ p.state }}</span>
        @if (!p.monitored) { <span class="badge b-warn">not monitored</span> }
      } @else { <b>{{ g.label }}</b> }
      <span class="muted small">· {{ g.total }} monitored item(s)</span>
    </ng-template>

    <ng-template #pager>
      <div class="pager">
        <label class="small muted">Per page
          <select (change)="setPageSize(+val($event))" aria-label="Items per page">
            @for (n of pageSizes; track n) { <option [value]="n" [selected]="n === pageSize()">{{ n === 0 ? 'All' : n }}</option> }
          </select></label>
        <button (click)="page.set(pageNo() - 1)" [disabled]="pageNo() === 0" aria-label="Previous page">‹ Prev</button>
        <span class="small">{{ rangeText() }}</span>
        <button (click)="page.set(pageNo() + 1)" [disabled]="pageNo() >= pageCount() - 1" aria-label="Next page">Next ›</button>
        <button (click)="toTop()" title="Scroll back to the top">↑ Top</button>
      </div>
    </ng-template>
  `,
})
export class Monitored {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  protected readonly ctx = inject(Context);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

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

  // ---- view, paging, sorting ----
  protected readonly views: { key: View; label: string; icon: string; hint: string }[] = [
    { key: 'table', label: 'Table', icon: '▤', hint: 'All columns' },
    { key: 'compact', label: 'Compact', icon: '≡', hint: 'One short line per item' },
    { key: 'cards', label: 'Cards', icon: '▦', hint: 'A card per item' },
    { key: 'timeline', label: 'Timeline', icon: '⟷', hint: 'Start → target date on a calendar' },
  ];
  protected readonly pageSizes = [25, 50, 100, 0];
  protected readonly view = signal<View>(this.storedView());
  protected readonly pageSize = signal(this.storedSize());
  protected readonly page = signal(0);
  protected readonly sortKey = signal<SortKey>('');
  protected readonly sortDir = signal<1 | -1>(1);

  // ---- filters (applied in the browser) ----
  protected readonly fType = signal('');
  protected readonly fId = signal('');
  protected readonly fPlanned = signal('');
  protected readonly fStatus = signal('');
  protected readonly fFrom = signal('');
  protected readonly fTo = signal('');
  protected readonly quick = signal<Quick>('');
  protected readonly statusOptions = Object.entries(PLAN_STATUS).map(([key, v]) => ({ key, label: v.label }));

  // ---- text search (title / id / note / assignee / tags, in the item and in everything fetched below it) ----
  protected readonly q = signal('');
  protected readonly applied = signal('');
  protected readonly hits = signal<ReadonlyMap<number, MonitoredSearchHit[]>>(new Map());
  protected readonly searching = signal(false);
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private searchSeq = 0;

  protected readonly types = computed(() => [...new Set(this.items().map((m) => m.item.workItemType))].sort());
  protected readonly searchOn = computed(() => this.applied().length >= 2);
  protected readonly filtering = computed(() =>
    !!(this.fType() || this.fId().trim() || this.fPlanned() || this.fStatus() || this.fFrom() || this.fTo() || this.quick() || this.q().trim()));

  /** Planned = a saved plan with at least one person. */
  protected isPlanned(m: MonitoredItem) { return !!m.plan?.hasPlan && m.plan.memberCount > 0; }
  protected isOverdue(m: MonitoredItem) { return !m.isClosed && m.daysToTarget !== null && m.daysToTarget < 0; }

  private quickMatch(m: MonitoredItem, k: Quick): boolean {
    switch (k) {
      case 'open': return !m.isClosed;
      case 'closed': return m.isClosed;
      case 'atrisk': return m.plan?.status === 'AtRisk';
      case 'late': return m.plan?.status === 'Late';
      case 'overdue': return this.isOverdue(m);
      case 'unread': return m.unreadChanges > 0;
      case 'unplanned': return !m.isClosed && !this.isPlanned(m);
      default: return true;
    }
  }

  protected readonly tiles = computed(() => {
    const l = this.items();
    const n = (k: Quick) => l.filter((m) => this.quickMatch(m, k)).length;
    const unread = l.reduce((s, m) => s + m.unreadChanges, 0);
    return [
      { key: '' as Quick, label: 'All monitored', count: l.length, sub: 'click to show all', hint: 'Remove the summary filter', hot: false, warm: false },
      { key: 'open' as Quick, label: 'Open', count: n('open'), sub: 'not closed yet', hint: 'Items that are not closed', hot: false, warm: false },
      { key: 'closed' as Quick, label: 'Closed', count: n('closed'), sub: 'done / removed', hint: 'Closed, resolved or removed items', hot: false, warm: false },
      { key: 'atrisk' as Quick, label: 'At risk', count: n('atrisk'), sub: 'plan result', hint: 'Plan says: at risk', hot: false, warm: true },
      { key: 'late' as Quick, label: 'Late', count: n('late'), sub: 'plan result', hint: 'Plan says: finishes after the target date', hot: true, warm: false },
      { key: 'overdue' as Quick, label: 'Overdue', count: n('overdue'), sub: 'target date passed', hint: 'Open items whose target date has passed', hot: true, warm: false },
      { key: 'unread' as Quick, label: 'Unread changes', count: n('unread'), sub: `${unread} change(s)`, hint: 'Items with unread entries on the Changes page', hot: false, warm: true },
      { key: 'unplanned' as Quick, label: 'Not planned', count: n('unplanned'), sub: 'open, nobody assigned', hint: 'Open items without a saved plan with people', hot: false, warm: true },
    ];
  });

  protected readonly shown = computed(() => {
    const id = this.fId().trim();
    const from = this.fFrom(), to = this.fTo();
    const search = this.searchOn() ? this.hits() : null;
    return this.items().filter((m) => {
      if (search && !search.has(m.item.workItemId)) return false;
      if (!this.quickMatch(m, this.quick())) return false;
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

  // ---- grouping by Epic / Feature ----
  protected readonly groupBy = signal<'' | 'Feature' | 'Epic'>(
    (['Feature', 'Epic'] as const).find((g) => g === localStorage.getItem(LS.group)) ?? '');
  protected readonly collapsed = signal<ReadonlySet<string>>(new Set());
  protected readonly addingParent = signal<number | null>(null);

  /** The Epic/Feature an item belongs to: the item itself when it is of that type, else its nearest parent of that type. */
  private parentOf(m: MonitoredItem, type: string): GroupParent | 'unknown' | null {
    const same = (t: string | null) => t?.toLowerCase() === type.toLowerCase();
    if (same(m.item.workItemType)) {
      return { id: m.item.workItemId, type: m.item.workItemType, title: m.item.title, state: m.item.state, monitored: true };
    }
    const chain: Ancestor[] = m.ancestors ?? [];
    const hit = chain.find((a) => a.stored && same(a.workItemType));
    if (hit) return { id: hit.workItemId, type: hit.workItemType!, title: hit.title ?? '', state: hit.state ?? '', monitored: hit.monitored };
    return chain.some((a) => !a.stored) ? 'unknown' : null;   // a parent was never fetched, so its type is not known
  }

  private sortValue(m: MonitoredItem, k: SortKey): string | number | null {
    switch (k) {
      case 'item': return m.item.workItemId;
      case 'state': return m.item.state.toLowerCase();
      case 'progress': return m.rollup.percentComplete;
      case 'target': return this.targetOf(m);
      case 'plan': { const r = PLAN_RANK.indexOf(m.plan?.status ?? ''); return r < 0 ? 99 : r; }
      case 'activity': return m.daysSinceChange;
      default: return null;
    }
  }

  private sorted(list: MonitoredItem[]): MonitoredItem[] {
    const k = this.sortKey();
    if (!k) return list;
    const dir = this.sortDir();
    return [...list].sort((a, b) => {
      const x = this.sortValue(a, k), y = this.sortValue(b, k);
      if (x === y) return 0;
      if (x === null) return 1;      // items without a value always go last
      if (y === null) return -1;
      return (x < y ? -1 : 1) * dir;
    });
  }

  /** Filtered, grouped and sorted – every page. */
  private readonly allGroups = computed<ItemGroup[]>(() => {
    const by = this.groupBy();
    const list = this.sorted(this.shown());
    if (!by) return [{ key: '', label: '', parent: null, items: list, total: list.length }];
    const map = new Map<string, ItemGroup>();
    for (const m of list) {
      const p = this.parentOf(m, by);
      const key = p === null ? 'none' : p === 'unknown' ? 'unknown' : String(p.id);
      let g = map.get(key);
      if (!g) {
        g = {
          key, items: [], total: 0, parent: typeof p === 'object' && p ? p : null,
          label: p === null ? `No ${by} above these items` : p === 'unknown' ? `Parent not fetched yet – ${by} unknown` : p.title,
        };
        map.set(key, g);
      }
      g.items.push(m);
      g.total++;
    }
    const rank = (g: ItemGroup) => (g.key === 'none' ? 2 : g.key === 'unknown' ? 1 : 0);
    return [...map.values()].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
  });

  // ---- paging over the grouped order ----
  protected readonly pageCount = computed(() => {
    const size = this.pageSize();
    return size === 0 ? 1 : Math.max(1, Math.ceil(this.shown().length / size));
  });
  protected readonly pageNo = computed(() => Math.min(this.page(), this.pageCount() - 1));
  protected readonly rangeText = computed(() => {
    const total = this.shown().length;
    if (total === 0) return '0 items';
    const size = this.pageSize();
    if (size === 0) return `1–${total} of ${total}`;
    const from = this.pageNo() * size + 1;
    return `${from}–${Math.min(total, from + size - 1)} of ${total}`;
  });

  protected readonly pageGroups = computed<ItemGroup[]>(() => {
    const groups = this.allGroups();
    const size = this.pageSize();
    if (size === 0) return groups;
    const start = this.pageNo() * size;
    const ids = new Set(groups.flatMap((g) => g.items).slice(start, start + size).map((m) => m.item.workItemId));
    return groups.map((g) => ({ ...g, items: g.items.filter((m) => ids.has(m.item.workItemId)) })).filter((g) => g.items.length > 0);
  });

  // ---- timeline ----
  protected readonly timeline = computed<Timeline>(() => {
    const day = (s: string) => Date.parse(s.slice(0, 10) + 'T00:00:00Z');
    const today = day(new Date().toISOString());
    const placed: { m: MonitoredItem; start: number; end: number; proj: number | null }[] = [];
    const noTarget: MonitoredItem[] = [];
    for (const g of this.pageGroups()) {
      for (const m of g.items) {
        const t = this.targetOf(m);
        if (!t) { noTarget.push(m); continue; }
        const end = day(t);
        let start = day(m.item.startDate ?? m.addedOn);
        if (start >= end) start = end - 7 * DAY;
        const proj = m.plan?.projectedCompletion ? day(m.plan.projectedCompletion) : null;
        placed.push({ m, start, end, proj });
      }
    }
    const lo = Math.min(today, ...placed.map((p) => p.start)) - 3 * DAY;
    let hi = Math.max(today, ...placed.map((p) => Math.max(p.end, p.proj ?? 0))) + 7 * DAY;
    if (hi - lo < 30 * DAY) hi = lo + 30 * DAY;
    const pos = (t: number) => ((t - lo) / (hi - lo)) * 100;

    const rows = new Map<number, TlRow>();
    for (const p of placed) {
      const st = p.m.plan?.status;
      const color = p.m.isClosed || st === 'Complete' ? '#8a94a8' : st === 'Late' || this.isOverdue(p.m) ? '#b3261e'
        : st === 'AtRisk' ? '#b26a00' : st === 'OnTrack' ? '#1a7f4b' : '#1f5fbf';
      const left = pos(p.start);
      rows.set(p.m.item.workItemId, {
        left, width: Math.max(0.8, pos(p.end) - left), proj: p.proj === null ? null : pos(p.proj), color,
        tip: `${p.m.item.workItemType} ${p.m.item.workItemId}: ${new Date(p.start).toISOString().slice(0, 10)} → ${new Date(p.end).toISOString().slice(0, 10)} · ${p.m.rollup.percentComplete}% done`
          + (st ? ` · ${(PLAN_STATUS[st] ?? { label: st }).label}` : '') + (p.proj ? ` · projected ${new Date(p.proj).toISOString().slice(0, 10)}` : ''),
      });
    }
    const ticks: { pos: number; label: string }[] = [];
    if (hi - lo < 120 * DAY) {
      // short range: a tick every Monday
      const start = new Date(lo);
      let d = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
      while (new Date(d).getUTCDay() !== 1) d += DAY;
      for (; d < hi; d += 7 * DAY) ticks.push({ pos: pos(d), label: new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }) });
    } else {
      const first = new Date(lo);
      for (let d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1)); d.getTime() < hi; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
        ticks.push({ pos: pos(d.getTime()), label: d.toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' }) });
      }
    }
    return { rows, ticks, today: pos(today), noTarget };
  });

  constructor() {
    this.load();
    // back to the first page whenever the list itself changes (filter, sort, grouping, page size)
    effect(() => {
      this.shown().map((m) => m.item.workItemId).join(',');
      this.groupBy(); this.sortKey(); this.sortDir(); this.pageSize();
      untracked(() => this.page.set(0));
    });
    // run the text search
    effect(() => {
      const text = this.applied();
      untracked(() => this.runSearch(text));
    });
  }

  private load() { this.api.monitored().subscribe((l) => this.items.set(l)); }

  // ---- search ----
  protected onSearch(v: string) {
    this.q.set(v);
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => this.applied.set(v.trim()), 350);
  }

  private runSearch(text: string) {
    const seq = ++this.searchSeq;
    if (text.length < 2) { this.hits.set(new Map()); this.searching.set(false); return; }
    this.searching.set(true);
    this.api.searchMonitored(text).subscribe({
      next: (rows) => {
        if (seq !== this.searchSeq) return;   // an older answer
        const map = new Map<number, MonitoredSearchHit[]>();
        for (const r of rows) { const l = map.get(r.rootId) ?? []; l.push(r); map.set(r.rootId, l); }
        this.hits.set(map);
        this.searching.set(false);
      },
      error: () => { if (seq === this.searchSeq) this.searching.set(false); },
    });
  }

  /** Matching items below a monitored item (the item itself is highlighted in its own row). */
  protected hitsOf(m: MonitoredItem): MonitoredSearchHit[] | null {
    if (!this.searchOn()) return null;
    const l = (this.hits().get(m.item.workItemId) ?? []).filter((h) => !h.isRoot);
    return l.length ? l : null;
  }

  /** Splits text into plain and highlighted parts for the current search text. */
  protected parts(text: string): { t: string; hit: boolean }[] {
    const needle = this.applied().toLowerCase();
    if (needle.length < 2 || !text) return [{ t: text, hit: false }];
    const lower = text.toLowerCase();
    const out: { t: string; hit: boolean }[] = [];
    let i = 0;
    for (;;) {
      const j = lower.indexOf(needle, i);
      if (j < 0) { if (i < text.length) out.push({ t: text.slice(i), hit: false }); break; }
      if (j > i) out.push({ t: text.slice(i, j), hit: false });
      out.push({ t: text.slice(j, j + needle.length), hit: true });
      i = j + needle.length;
    }
    return out.length ? out : [{ t: text, hit: false }];
  }

  // ---- view / sort / group controls ----
  private storedView(): View { const v = localStorage.getItem(LS.view); return v === 'compact' || v === 'cards' || v === 'timeline' ? v : 'table'; }
  private storedSize(): number {
    const raw = localStorage.getItem(LS.size);
    return raw !== null && [25, 50, 100, 0].includes(Number(raw)) ? Number(raw) : 50;
  }

  protected setView(v: View) { this.view.set(v); localStorage.setItem(LS.view, v); }
  protected setPageSize(n: number) { this.pageSize.set(n); localStorage.setItem(LS.size, String(n)); }
  protected setQuick(k: Quick) { this.quick.set(this.quick() === k ? '' : k); }

  /** First click ascending, second descending, third back to the default order. */
  protected sortBy(k: SortKey) {
    if (this.sortKey() !== k) { this.sortKey.set(k); this.sortDir.set(1); }
    else if (this.sortDir() === 1) this.sortDir.set(-1);
    else { this.sortKey.set(''); this.sortDir.set(1); }
  }
  protected arrow(k: SortKey) { return this.sortKey() === k ? (this.sortDir() === 1 ? ' ▲' : ' ▼') : ''; }

  protected setGroupBy(v: string) {
    const g = v === 'Feature' || v === 'Epic' ? v : '';
    this.groupBy.set(g);
    this.collapsed.set(new Set());
    if (g) localStorage.setItem(LS.group, g); else localStorage.removeItem(LS.group);
  }
  protected isCollapsed(key: string) { return this.collapsed().has(key); }
  protected toggleGroup(key: string) {
    this.collapsed.update((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });
  }
  protected collapseAll(collapse: boolean) {
    this.collapsed.set(collapse ? new Set(this.allGroups().map((g) => g.key)) : new Set());
  }

  protected toTop() {
    this.scroller()?.nativeElement.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /** From a card: show just this item in the table and open its children. */
  protected focus(m: MonitoredItem) {
    this.fId.set(String(m.item.workItemId));
    this.setView('table');
    if (!this.isOpen(m)) this.toggle(m);
  }

  /** Fetches the parent (and everything below it) from Azure DevOps, then adds it to monitoring. */
  protected monitorParent(p: GroupParent) {
    if (p.monitored || this.addingParent() !== null) return;
    this.addingParent.set(p.id);
    this.api.tree(p.id, true).subscribe({
      next: () => this.api.addMonitored(p.id).subscribe({
        next: () => {
          this.addingParent.set(null);
          this.toasts.ok(`${p.type} ${p.id} added to monitoring.`);
          this.load();
        },
        error: () => this.addingParent.set(null),
      }),
      error: () => this.addingParent.set(null),
    });
  }

  protected val(e: Event) { return (e.target as HTMLInputElement | HTMLSelectElement).value; }
  protected clearFilters() {
    for (const f of [this.fType, this.fId, this.fPlanned, this.fStatus, this.fFrom, this.fTo]) f.set('');
    this.quick.set('');
    this.q.set('');
    this.applied.set('');
  }

  protected link(id: number) { return this.ctx.adoLink(id); }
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
        const failed = r.failed ? ` ${r.failed} item(s) could not be refreshed – see the Logs.` : '';
        this.toasts.ok(`Refreshed ${r.itemsRefreshed} item(s) under ${r.monitored} monitored item(s). ${r.newChanges ? r.newChanges + ' new change(s) – see Changes.' : 'No new changes.'}${failed}`);
        this.ctx.refreshUnread();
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
