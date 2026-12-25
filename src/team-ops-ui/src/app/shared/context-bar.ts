import { Component, inject, input } from '@angular/core';
import { Context, shortDate } from '../state';

/** Team + sprint pickers bound to the shared selection (persisted in localStorage). */
@Component({
  selector: 'app-context-bar',
  template: `
    <div class="row bar-ctx">
      <label class="field">Team
        <select [value]="ctx.teamId() ?? ''" (change)="ctx.selectTeam(toNum($event))" aria-label="Team">
          @if (ctx.teams().length === 0) { <option value="">No teams – run Sync</option> }
          @for (t of ctx.teams(); track t.teamId) { <option [value]="t.teamId" [selected]="t.teamId === ctx.teamId()">{{ t.name }}</option> }
        </select>
      </label>
      @if (showSprint()) {
        <label class="field">Sprint
          <select [value]="ctx.sprintId() ?? ''" (change)="ctx.selectSprint(toNum($event))" aria-label="Sprint">
            @if (ctx.sprints().length === 0) { <option value="">No sprints – sync the team</option> }
            @for (s of ctx.sprints(); track s.sprintId) {
              <option [value]="s.sprintId" [selected]="s.sprintId === ctx.sprintId()">{{ s.name }} ({{ date(s.startDate) }} – {{ date(s.finishDate) }}){{ s.timeFrame === 'current' ? ' ●' : '' }}</option>
            }
          </select>
        </label>
      }
    </div>
  `,
  styles: `.bar-ctx { margin-bottom: 14px; align-items: flex-end; } select { min-width: 220px; }`,
})
export class ContextBar {
  protected readonly ctx = inject(Context);
  readonly showSprint = input(true);
  protected readonly date = shortDate;

  protected toNum(e: Event): number | null {
    const v = (e.target as HTMLSelectElement).value;
    return v === '' ? null : Number(v);
  }
}
