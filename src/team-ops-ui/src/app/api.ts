import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  ChangeFeed, ChangeStatus, MonitoredSearchHit, RefreshResult, CapacityImportResult, CapacityView, LinkCandidate, LinkedItem, LinkFetchResult, PlannedLoad, PlanInput, PlanResult, PlanStored, Holiday, Leave, NameCheck, ResourceVerification, LogFile, LogResult, MonitoredItem, Resource, Settings, Sprint, SprintMonitor,
  SyncLog, SyncResult, Team, TreeResult, UnregisteredAssignee, Velocity,
} from './models';

/** Thin typed wrapper over the TeamOps REST API (proxied under /api in development). */
@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);
  private readonly base = '/api';

  // settings & sync
  settings() { return this.http.get<Settings>(`${this.base}/settings`); }
  testConnection() { return this.http.post<{ ok: boolean; message: string }>(`${this.base}/settings/test`, {}); }
  syncTeams() { return this.http.post<SyncResult>(`${this.base}/sync/teams`, {}); }
  syncSprints(teamId: number) { return this.http.post<SyncResult>(`${this.base}/sync/teams/${teamId}/sprints`, {}); }
  syncSprint(sprintId: number, revisions = true) {
    return this.http.post<SyncResult>(`${this.base}/sync/sprints/${sprintId}`, {}, { params: { revisions } });
  }
  syncHistory(top = 20) { return this.http.get<SyncLog[]>(`${this.base}/sync/history`, { params: { top } }); }

  // teams & sprints
  teams() { return this.http.get<Team[]>(`${this.base}/teams`); }
  sprints(teamId: number) { return this.http.get<Sprint[]>(`${this.base}/teams/${teamId}/sprints`); }

  // monitoring
  monitor(sprintId: number, resource?: string | null): Observable<SprintMonitor> {
    let params = new HttpParams();
    if (resource) params = params.set('resource', resource);
    return this.http.get<SprintMonitor>(`${this.base}/sprints/${sprintId}/monitor`, { params });
  }
  velocity(teamId: number, sprints = 6) { return this.http.get<Velocity>(`${this.base}/teams/${teamId}/velocity`, { params: { sprints } }); }
  tree(id: number, refresh: boolean) { return this.http.get<TreeResult>(`${this.base}/workitems/${id}/tree`, { params: { refresh } }); }
  monitored() { return this.http.get<MonitoredItem[]>(`${this.base}/monitored`); }
  addMonitored(workItemId: number, note?: string) { return this.http.post<void>(`${this.base}/monitored`, { workItemId, note }); }
  searchMonitored(q: string) { return this.http.get<MonitoredSearchHit[]>(`${this.base}/monitored/search`, { params: { q } }); }
  monitoredIds() { return this.http.get<number[]>(`${this.base}/monitored/ids`); }
  addMonitoredMany(workItemIds: number[]) {
    return this.http.post<{ added: number; alreadyMonitored: number; notFetched: number }>(`${this.base}/monitored/bulk`, { workItemIds });
  }
  removeMonitored(id: number) { return this.http.delete<void>(`${this.base}/monitored/${id}`); }
  refreshMonitored() { return this.http.post<RefreshResult>(`${this.base}/monitored/refresh`, {}); }

  // change feed
  changes(unreadOnly: boolean, rootId?: number | null, top = 300) {
    let params = new HttpParams().set('unreadOnly', unreadOnly).set('top', top);
    if (rootId) params = params.set('rootId', rootId);
    return this.http.get<ChangeFeed>(`${this.base}/changes`, { params });
  }
  unreadChanges() { return this.http.get<{ unread: number }>(`${this.base}/changes/unread-count`); }
  markChangesRead(rootId?: number | null, upToChangeId?: number | null) {
    return this.http.post<{ marked: number }>(`${this.base}/changes/read`, { rootId: rootId ?? null, upToChangeId: upToChangeId ?? null });
  }
  /** Marks exactly these entries as read or unread. */
  setChangesRead(changeIds: number[], isRead: boolean) {
    return this.http.post<{ changed: number }>(`${this.base}/changes/set-read`, { changeIds, isRead });
  }
  changeStatus() { return this.http.get<ChangeStatus>(`${this.base}/changes/status`); }

  // linked items (read from Azure DevOps on demand)
  availableLinks(id: number) { return this.http.get<LinkCandidate[]>(`${this.base}/workitems/${id}/links/available`); }
  storedLinks(id: number) { return this.http.get<LinkedItem[]>(`${this.base}/workitems/${id}/links`); }
  fetchLinks(id: number, items: { targetId: number; linkType: string }[], withChildren: boolean) {
    return this.http.post<LinkFetchResult>(`${this.base}/workitems/${id}/links/fetch`, { items, withChildren });
  }
  removeLink(id: number, targetId: number, linkType: string) {
    return this.http.delete<void>(`${this.base}/workitems/${id}/links/${targetId}`, { params: { linkType } });
  }

  // feature plans (local only - nothing is written to Azure DevOps)
  plan(id: number) { return this.http.get<PlanStored>(`${this.base}/plans/${id}`); }
  savePlan(id: number, input: PlanInput) { return this.http.put<void>(`${this.base}/plans/${id}`, input); }
  deletePlan(id: number) { return this.http.delete<void>(`${this.base}/plans/${id}`); }
  setPlanTarget(id: number, targetDate: string | null, teamId: number | null) {
    return this.http.put<void>(`${this.base}/plans/${id}/target`, { targetDate, teamId });
  }
  calculatePlan(id: number, input: PlanInput) { return this.http.post<PlanResult>(`${this.base}/plans/${id}/calculate`, input); }

  plannedLoad(sprintId: number) { return this.http.get<PlannedLoad>(`${this.base}/sprints/${sprintId}/planned-load`); }

  // resources, capacity, holidays, leaves
  resources(teamId?: number | null) {
    return this.http.get<Resource[]>(`${this.base}/resources`, { params: teamId ? { teamId } : {} });
  }
  unassignedResources() { return this.http.get<Resource[]>(`${this.base}/resources/unassigned`); }
  addResource(body: { displayName: string; uniqueName?: string | null; teamId?: number | null; hoursPerDay?: number | null }) {
    return this.http.post<Resource>(`${this.base}/resources`, body);
  }
  updateResource(r: Resource) { return this.http.put<void>(`${this.base}/resources/${r.resourceId}`, r); }
  deleteResource(id: number) { return this.http.delete<void>(`${this.base}/resources/${id}`); }
  addToTeam(teamId: number, resourceId: number) { return this.http.post<void>(`${this.base}/teams/${teamId}/resources/${resourceId}`, {}); }
  removeFromTeam(teamId: number, resourceId: number) { return this.http.delete<void>(`${this.base}/teams/${teamId}/resources/${resourceId}`); }
  unregistered(sprintId: number) { return this.http.get<UnregisteredAssignee[]>(`${this.base}/sprints/${sprintId}/unregistered-assignees`); }
  lookupName(name: string, teamId: number | null) {
    return this.http.get<NameCheck>(`${this.base}/resources/lookup`, { params: teamId ? { name, teamId } : { name } });
  }
  verifyTeam(teamId: number, allTeams = false) {
    return this.http.get<ResourceVerification[]>(`${this.base}/teams/${teamId}/resources/verify`, { params: { allTeams } });
  }

  holidays() { return this.http.get<Holiday[]>(`${this.base}/holidays`); }
  addHoliday(date: string, name: string) { return this.http.post<void>(`${this.base}/holidays`, { date, name }); }
  deleteHoliday(date: string) { return this.http.delete<void>(`${this.base}/holidays/${date}`); }

  capacity(sprintId: number) { return this.http.get<CapacityView>(`${this.base}/sprints/${sprintId}/capacity`); }
  setCapacity(sprintId: number, resourceId: number, availableDays: number) {
    return this.http.put<void>(`${this.base}/sprints/${sprintId}/capacity`, { resourceId, availableDays });
  }
  deleteCapacity(sprintId: number, resourceId: number) { return this.http.delete<void>(`${this.base}/sprints/${sprintId}/capacity/${resourceId}`); }
  importCapacity(sprintId: number, file: File) {
    const form = new FormData();
    form.append('file', file, file.name);
    return this.http.post<CapacityImportResult>(`${this.base}/sprints/${sprintId}/capacity/import`, form);
  }
  readonly capacityTemplateUrl = `${this.base}/capacity/template`;

  leaves(sprintId: number) { return this.http.get<Leave[]>(`${this.base}/sprints/${sprintId}/leaves`); }
  leavesOfResource(resourceId: number) { return this.http.get<Leave[]>(`${this.base}/resources/${resourceId}/leaves`); }
  addLeave(body: { resourceId: number; sprintId: number; leaveDate: string; days: number; reason: string | null }) {
    return this.http.post<{ leaveId: number }>(`${this.base}/leaves`, body);
  }
  deleteLeave(id: number) { return this.http.delete<void>(`${this.base}/leaves/${id}`); }

  // logs
  logFiles() { return this.http.get<LogFile[]>(`${this.base}/logs`); }
  logs(name: string, max: number, levels: string[], search: string) {
    let params = new HttpParams().set('max', max);
    if (levels.length) params = params.set('levels', levels.join(','));
    if (search) params = params.set('search', search);
    return this.http.get<LogResult>(`${this.base}/logs/${encodeURIComponent(name)}`, { params });
  }
}
