import { Component, OnDestroy, computed, effect, inject, signal } from '@angular/core';
import { Api } from '../api';
import { LogFile, LogResult } from '../models';

const LEVELS = [
  { code: 'ERR', label: 'Error', cls: 'b-bad' }, { code: 'FTL', label: 'Fatal', cls: 'b-bad' },
  { code: 'WRN', label: 'Warning', cls: 'b-warn' }, { code: 'INF', label: 'Info', cls: 'b-info' },
  { code: 'DBG', label: 'Debug', cls: 'b-grey' }, { code: 'VRB', label: 'Verbose', cls: 'b-grey' },
];

@Component({
  selector: 'app-logs',
  template: `
    <div class="page">
      <div class="page-head"><div class="grow">
        <h1>Application Logs</h1>
        <div class="sub">Rolling daily log files written by Serilog (newest entries first).</div>
      </div></div>

      <div class="card">
        <div class="row" style="align-items:flex-end">
          <label class="field">Log file
            <select [value]="file()" (change)="file.set(val($event))" aria-label="Log file" style="min-width:230px">
              @for (f of files(); track f.name) { <option [value]="f.name" [selected]="f.name === file()">{{ f.name }} ({{ size(f) }})</option> }
              @if (files().length === 0) { <option value="">No log files</option> }
            </select>
          </label>
          <fieldset class="levels" aria-label="Levels">
            @for (l of levels; track l.code) {
              <label class="check"><input type="checkbox" [checked]="selected().has(l.code)" (change)="toggle(l.code)"> <span class="badge" [class]="l.cls">{{ l.label }} ({{ count(l.code) }})</span></label>
            }
          </fieldset>
          <label class="field">Search
            <input type="search" [value]="search()" (input)="onSearch(val($event))" placeholder="text in message…" aria-label="Search log" style="min-width:200px">
          </label>
          <label class="field">Show
            <select [value]="max()" (change)="max.set(+val($event))" aria-label="Maximum entries">
              @for (n of [200, 500, 1000, 3000]; track n) { <option [value]="n">{{ n }} entries</option> }
            </select>
          </label>
          <button (click)="reload()">⟳ Refresh</button>
          <label class="check"><input type="checkbox" [checked]="auto()" (change)="auto.set(chk($event))"> Auto-refresh (10 s)</label>
        </div>
      </div>

      @if (result(); as r) {
        <div class="muted small" style="margin-bottom:6px">Showing {{ r.returned }} of {{ r.totalEntries }} entries in <b>{{ r.file }}</b>.</div>
        <div class="card log">
          @for (e of r.entries; track $index) {
            <div class="entry" [class]="'lv-' + e.level">
              <span class="ts">{{ e.timestamp }}</span>
              <span class="badge" [class]="cls(e.level)">{{ e.level }}</span>
              <span class="txt" [class.multi]="e.text.includes('\\n')">{{ e.text }}</span>
            </div>
          } @empty { <div class="empty">No entries match.</div> }
        </div>
      } @else if (files().length === 0 && loaded()) {
        <div class="card empty">No log files yet.</div>
      }
    </div>
  `,
  styles: `
    .levels { border: none; margin: 0; padding: 0; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 4px; }
    .log { padding: 4px 0; max-height: calc(100vh - 290px); overflow: auto; font-family: Consolas, 'Cascadia Mono', monospace; font-size: 12.5px; }
    .entry { display: flex; gap: 10px; padding: 3px 14px; border-bottom: 1px solid #f0f2f6; align-items: flex-start; }
    .entry:hover { background: #f8faff; }
    .ts { color: var(--muted); white-space: nowrap; }
    .txt { white-space: pre-wrap; word-break: break-word; flex: 1; }
    .lv-ERR .txt, .lv-FTL .txt { color: var(--bad); }
    .lv-WRN .txt { color: var(--warn); }
  `,
})
export class Logs implements OnDestroy {
  private readonly api = inject(Api);
  protected readonly levels = LEVELS;

  protected readonly files = signal<LogFile[]>([]);
  protected readonly loaded = signal(false);
  protected readonly file = signal('');
  protected readonly selected = signal<Set<string>>(new Set());
  protected readonly search = signal('');
  protected readonly max = signal(500);
  protected readonly auto = signal(false);
  protected readonly result = signal<LogResult | null>(null);

  private timer: ReturnType<typeof setInterval> | null = null;
  private debounce: ReturnType<typeof setTimeout> | null = null;

  protected readonly levelList = computed(() => [...this.selected()]);

  /** Entries per level in the selected file only (cleared while another file is loading). */
  private readonly counts = computed(() => {
    const r = this.result();
    return r && r.file === this.file() ? r.counts : {};
  });
  protected count(code: string) { return this.counts()[code] ?? 0; }

  constructor() {
    this.api.logFiles().subscribe((f) => {
      this.files.set(f);
      this.loaded.set(true);
      if (f.length) this.file.set(f[0].name);
    });
    effect(() => {
      const file = this.file();
      this.levelList(); this.max();
      if (file) this.reload();
    });
    effect(() => {
      if (this.timer) clearInterval(this.timer);
      this.timer = this.auto() ? setInterval(() => this.reload(), 10000) : null;
    });
  }

  ngOnDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.debounce) clearTimeout(this.debounce);
  }

  protected val(e: Event) { return (e.target as HTMLInputElement | HTMLSelectElement).value; }
  protected chk(e: Event) { return (e.target as HTMLInputElement).checked; }
  protected size(f: LogFile) { return f.sizeBytes < 1024 * 1024 ? `${Math.max(1, Math.round(f.sizeBytes / 1024))} KB` : `${(f.sizeBytes / 1048576).toFixed(1)} MB`; }
  protected cls(code: string) { return LEVELS.find((l) => l.code === code)?.cls ?? 'b-grey'; }

  protected toggle(code: string) {
    this.selected.update((s) => { const n = new Set(s); if (n.has(code)) n.delete(code); else n.add(code); return n; });
  }

  protected onSearch(v: string) {
    this.search.set(v);
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => this.reload(), 350);
  }

  protected reload() {
    const f = this.file();
    if (!f) return;
    this.api.logs(f, this.max(), this.levelList(), this.search().trim()).subscribe({ next: (r) => this.result.set(r) });
  }
}
