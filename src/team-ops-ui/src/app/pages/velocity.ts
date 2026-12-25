import { Component, effect, inject, signal } from '@angular/core';
import { Api } from '../api';
import { Velocity } from '../models';
import { ContextBar } from '../shared/context-bar';
import { Context, shortDate } from '../state';

@Component({
  selector: 'app-velocity',
  imports: [ContextBar],
  template: `
    <div class="page">
      <div class="page-head"><div class="grow">
        <h1>Velocity</h1>
        <div class="sub">Story points committed vs completed in recent sprints of the team (from the work items stored locally).</div>
      </div></div>

      <div class="row" style="align-items:flex-end">
        <app-context-bar [showSprint]="false" />
        <label class="field" style="margin-bottom:14px">Sprints shown
          <select [value]="count()" (change)="count.set(+val($event))" aria-label="Number of sprints">
            @for (n of [4, 6, 8, 12]; track n) { <option [value]="n">{{ n }}</option> }
          </select>
        </label>
      </div>

      @if (data(); as v) {
        @if (v.sprints.length === 0) {
          <div class="card empty">No sprint of this team has stored work items yet. Fetch sprints from the Sprint Monitor first.</div>
        } @else {
          <div class="tiles">
            <div class="tile"><div class="k">Average velocity</div><div class="v">{{ v.averageCompleted }}</div><div class="s">points / finished sprint</div></div>
            <div class="tile"><div class="k">Last 3 sprints</div><div class="v">{{ v.averageLast3 }}</div><div class="s">points / sprint</div></div>
          </div>

          <div class="card">
            <h2>Committed vs completed</h2>
            <div class="chart" role="img" aria-label="Bar chart of committed and completed story points per sprint">
              @for (p of v.sprints; track p.sprintId) {
                <div class="col">
                  <div class="bars">
                    <div class="b committed" [style.height.%]="h(p.committedPoints)" [title]="'Committed ' + p.committedPoints"><span>{{ p.committedPoints }}</span></div>
                    <div class="b done" [style.height.%]="h(p.completedPoints)" [title]="'Completed ' + p.completedPoints"><span>{{ p.completedPoints }}</span></div>
                  </div>
                  <div class="lbl">{{ p.sprintName }}<div class="muted small">{{ date(p.start) }}</div></div>
                </div>
              }
            </div>
            <div class="legend"><span><i class="committed"></i> Committed</span><span><i class="done"></i> Completed</span></div>
          </div>

          <div class="card table-wrap" style="padding:0">
            <table>
              <thead><tr><th>Sprint</th><th>Period</th><th class="num">Stories closed</th><th class="num">Committed SP</th><th class="num">Completed SP</th><th class="num">Completion</th></tr></thead>
              <tbody>
                @for (p of v.sprints; track p.sprintId) {
                  <tr><td>{{ p.sprintName }}</td><td>{{ date(p.start) }} – {{ date(p.finish) }}</td><td class="num">{{ p.closedStoryCount }} / {{ p.storyCount }}</td>
                    <td class="num">{{ p.committedPoints }}</td><td class="num">{{ p.completedPoints }}</td>
                    <td class="num">{{ p.committedPoints ? (p.completedPoints / p.committedPoints * 100).toFixed(0) + '%' : '–' }}</td></tr>
                }
              </tbody>
            </table>
          </div>
          <p class="muted small">Committed = story points of the stories currently in the sprint (final scope). Only sprints whose work items were fetched appear with data.</p>
        }
      } @else { <div class="card empty">Select a team.</div> }
    </div>
  `,
  styles: `
    .chart { display: flex; gap: 18px; align-items: flex-end; height: 240px; padding-top: 10px; overflow-x: auto; }
    .col { display: flex; flex-direction: column; align-items: center; min-width: 90px; height: 100%; }
    .bars { display: flex; gap: 6px; align-items: flex-end; flex: 1; width: 100%; justify-content: center; }
    .b { width: 30px; min-height: 2px; border-radius: 4px 4px 0 0; position: relative; }
    .b span { position: absolute; top: -17px; left: 0; right: 0; text-align: center; font-size: 11px; color: var(--muted); }
    .committed { background: #b9c9e6; } .done { background: var(--brand); }
    .lbl { text-align: center; margin-top: 6px; font-size: 12px; }
    .legend { display: flex; gap: 18px; margin-top: 10px; font-size: 12px; color: var(--muted); }
    .legend i { display: inline-block; width: 11px; height: 11px; border-radius: 2px; margin-right: 5px; vertical-align: -1px; }
  `,
})
export class VelocityPage {
  private readonly api = inject(Api);
  protected readonly ctx = inject(Context);
  protected readonly date = shortDate;
  protected readonly data = signal<Velocity | null>(null);
  protected readonly count = signal(6);
  private max = 1;

  constructor() {
    effect(() => {
      const t = this.ctx.teamId();
      const n = this.count();
      if (t === null) { this.data.set(null); return; }
      this.api.velocity(t, n).subscribe((v) => {
        this.max = Math.max(1, ...v.sprints.map((s) => Math.max(s.committedPoints, s.completedPoints)));
        this.data.set(v);
      });
    });
  }

  protected val(e: Event) { return (e.target as HTMLSelectElement).value; }
  protected h(points: number) { return (points / this.max) * 88; }
}
