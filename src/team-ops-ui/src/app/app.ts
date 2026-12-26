import { Component, inject, OnInit } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Context, Toasts } from './state';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <div class="shell">
      <nav class="side" aria-label="Main">
        <div class="brand">TeamOps <span>Simple</span></div>
        @for (n of nav; track n.path) {
          <a [routerLink]="n.path" routerLinkActive="on">
            <span class="ico" aria-hidden="true">{{ n.icon }}</span> {{ n.label }}
            @if (n.path === '/changes' && ctx.unreadChanges() > 0) { <span class="count" [attr.aria-label]="ctx.unreadChanges() + ' unread changes'">{{ ctx.unreadChanges() > 99 ? '99+' : ctx.unreadChanges() }}</span> }
          </a>
        }
        <div class="grow"></div>
        @if (ctx.settings(); as s) {
          <div class="conn" [class.bad]="!s.adoConfigured">
            {{ s.adoConfigured ? 'Azure DevOps: ' + s.project : 'Azure DevOps not configured' }}
          </div>
        }
      </nav>
      <main class="main"><router-outlet /></main>
    </div>

    <div class="toasts" aria-live="polite">
      @for (t of toasts.items(); track t.id) {
        <div class="toast" [class]="t.kind" (click)="toasts.dismiss(t.id)" role="status">{{ t.text }}</div>
      }
    </div>
  `,
  styles: `
    .shell { display: flex; min-height: 100vh; }
    .side { width: 214px; background: #14213d; color: #cfd8ea; padding: 14px 10px; display: flex; flex-direction: column; gap: 2px; position: sticky; top: 0; height: 100vh; }
    .brand { font-size: 18px; font-weight: 700; color: #fff; padding: 4px 10px 14px; }
    .brand span { font-weight: 400; color: #8fb2ee; }
    .side a { color: #cfd8ea; padding: 8px 10px; border-radius: 6px; display: flex; gap: 10px; align-items: center; }
    .side a:hover { background: #1f3159; text-decoration: none; }
    .side a.on { background: #2a4a8a; color: #fff; }
    .ico { width: 18px; text-align: center; }
    .count { margin-left: auto; background: #e5484d; color: #fff; border-radius: 999px; font-size: 11px; font-weight: 700; padding: 1px 7px; }
    .grow { flex: 1; }
    .conn { font-size: 12px; padding: 8px 10px; border-radius: 6px; background: #1c3a2f; color: #9be3bd; }
    .conn.bad { background: #4a2420; color: #ffb4ab; }
    .main { flex: 1; min-width: 0; }
    .toasts { position: fixed; right: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 8px; z-index: 50; max-width: 460px; }
    .toast { padding: 10px 14px; border-radius: 8px; color: #fff; box-shadow: 0 4px 14px rgba(0,0,0,.25); cursor: pointer; }
    .toast.ok { background: #1a7f4b; } .toast.err { background: #b3261e; } .toast.info { background: #0b6a8a; }
  `,
})
export class App implements OnInit {
  protected readonly ctx = inject(Context);
  protected readonly toasts = inject(Toasts);

  protected readonly nav = [
    { path: '/dashboard', label: 'Sprint Monitor', icon: '▦' },
    { path: '/work-items', label: 'Work Items', icon: '⌥' },
    { path: '/monitored', label: 'Monitored Items', icon: '★' },
    { path: '/changes', label: 'Changes', icon: '🔔' },
    { path: '/plan', label: 'Feature Planner', icon: '🗓' },
    { path: '/planned-load', label: 'Planned vs Assigned', icon: '⚖' },
    { path: '/resources', label: 'Resources & Capacity', icon: '☺' },
    { path: '/leaves', label: 'Adhoc Leaves', icon: '✈' },
    { path: '/velocity', label: 'Velocity', icon: '↗' },
    { path: '/sync', label: 'Sync & Settings', icon: '⟳' },
    { path: '/logs', label: 'Logs', icon: '☰' },
  ];

  ngOnInit() { this.ctx.init(); }
}
