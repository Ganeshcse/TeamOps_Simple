import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  { path: 'dashboard', title: 'Sprint Monitor', loadComponent: () => import('./pages/dashboard').then((m) => m.Dashboard) },
  { path: 'work-items', title: 'Work Items', loadComponent: () => import('./pages/work-items').then((m) => m.WorkItems) },
  { path: 'monitored', title: 'Monitored Items', loadComponent: () => import('./pages/monitored').then((m) => m.Monitored) },
  { path: 'changes', title: 'Changes', loadComponent: () => import('./pages/changes').then((m) => m.Changes) },
  { path: 'plan', title: 'Feature Planner', loadComponent: () => import('./pages/plan').then((m) => m.Plan) },
  { path: 'planned-load', title: 'Planned vs Assigned', loadComponent: () => import('./pages/planned-load').then((m) => m.PlannedLoadPage) },
  { path: 'resources', title: 'Resources & Capacity', loadComponent: () => import('./pages/resources').then((m) => m.Resources) },
  { path: 'leaves', title: 'Adhoc Leaves', loadComponent: () => import('./pages/leaves').then((m) => m.Leaves) },
  { path: 'velocity', title: 'Velocity', loadComponent: () => import('./pages/velocity').then((m) => m.VelocityPage) },
  { path: 'sync', title: 'Sync & Settings', loadComponent: () => import('./pages/sync').then((m) => m.SyncPage) },
  { path: 'logs', title: 'Logs', loadComponent: () => import('./pages/logs').then((m) => m.Logs) },
  { path: '**', redirectTo: 'dashboard' },
];
