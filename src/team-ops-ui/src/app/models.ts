// Mirrors the DTOs of TeamOps.Api (camelCase JSON). Dates: DateOnly -> 'YYYY-MM-DD', DateTime -> ISO UTC.

export interface Team { teamId: number; adoTeamId: string; name: string; projectName: string; sprintCount: number; }
export interface Sprint {
  sprintId: number; teamId: number; name: string; iterationPath: string;
  startDate: string | null; finishDate: string | null; timeFrame: string | null; teamName?: string | null;
}
export interface Resource { resourceId: number; displayName: string; uniqueName: string | null; isActive: boolean; hoursPerDay: number | null; }
export interface Holiday { date: string; name: string; }
export interface CapacityRow {
  resourceId: number; displayName: string; hoursPerDay: number | null; enteredDays: number | null; effectiveDays: number;
  holidayDays: number; totalHours: number; source: string | null; updatedOn: string | null;
}
export interface CapacityView { weekdayCount: number; workingDays: number; defaultHoursPerDay: number; holidays: Holiday[]; rows: CapacityRow[]; }
export interface Person { displayName: string; uniqueName: string | null; source: string; }
export interface NameCheck { typed: string; status: 'Verified' | 'Suggested' | 'NotFound'; match: Person | null; suggestions: Person[]; liveChecked: boolean; message: string; }
export interface ResourceVerification { resourceId: number; name: string; status: 'Verified' | 'Suggested' | 'NotFound'; suggestion: Person | null; }
export interface CapacityImportResult { rowsRead: number; rowsUpserted: number; resourcesCreated: number; warnings: string[]; }
export interface Leave {
  leaveId: number; resourceId: number; resourceName: string; sprintId: number; sprintName: string | null;
  leaveDate: string; days: number; reason: string | null;
}
export interface UnregisteredAssignee { displayName: string; uniqueName: string | null; }

export interface WorkItem {
  workItemId: number; workItemType: string; title: string; state: string;
  assignedToName: string | null; assignedToUnique: string | null; areaPath: string | null; iterationPath: string | null;
  parentId: number | null; storyPoints: number | null; originalEstimate: number | null; remainingWork: number | null;
  completedWork: number | null; priority: number | null; tags: string | null; startDate: string | null; targetDate: string | null;
  createdDate: string; changedDate: string; changedBy: string | null; stateChangeDate: string | null; closedDate: string | null;
  sprintEntryDate: string | null; assignedDate: string | null; parentLinkedDate: string | null; syncedOn: string | null;
}

export interface SyncResult { kind: string; target: string; itemCount: number; message: string; }
export interface SyncLog {
  syncLogId: number; kind: string; target: string | null; startedOn: string; finishedOn: string | null;
  status: string; itemCount: number | null; message: string | null;
}

export interface Settings {
  adoConfigured: boolean; organizationUrl: string; project: string; patSet: boolean; logDirectory: string;
  monitor: Record<string, unknown>;
}

// ---- sprint monitor ----
export interface SprintInfo {
  sprintId: number; name: string; teamName: string | null; start: string | null; finish: string | null; timeFrame: string | null;
  workingDays: number; elapsedWorkingDays: number; remainingWorkingDays: number; day2Cutoff: string | null; today: string;
  holidays: Holiday[];
}
export interface Summary {
  storyCount: number; closedStories: number; totalStoryPoints: number; closedStoryPoints: number;
  taskCount: number; closedTasks: number; remainingHours: number; completedHours: number;
  storiesNotClosedAsPerSp: number; storiesTasksExceedSp: number; storiesTaskEffortOvershoot: number;
  storiesAtRisk: number; tasksAddedMidSprint: number; storiesAdhocPulledIn: number;
  tasksAtRisk: number; tasksNewlyAssigned: number; tasksStale: number;
}
export type StoryFlag = 'NotClosedAsPerSP' | 'TasksExceedSP' | 'TaskEffortOvershoot' | 'AtRisk' | 'TasksAddedMidSprint' | 'AdhocPulledIn';
export interface StoryMonitor {
  id: number; title: string; state: string; assignedTo: string | null; storyPoints: number | null;
  featureId: number | null; featureTitle: string | null;
  taskCount: number; openTaskCount: number; originalHours: number; completedHours: number; remainingHours: number;
  forecastHours: number; budgetHours: number | null; overshootHours: number | null;
  changedDate: string; changedBy: string | null; sprintEntryDate: string | null;
  tasksAddedMidSprint: number; addedTaskIds: number[]; adhocPulledIn: boolean; isClosed: boolean;
  flags: StoryFlag[]; riskReasons: string[];
}
export interface TaskMonitor {
  id: number; title: string; state: string; assignedTo: string | null; parentId: number | null; parentTitle: string | null;
  originalHours: number | null; completedHours: number | null; remainingHours: number | null; priority: number | null;
  createdDate: string; changedDate: string; changedBy: string | null; assignedDate: string | null;
  isClosed: boolean; isNewlyAssigned: boolean; isStale: boolean; addedMidSprint: boolean; atRisk: boolean; riskReason: string | null;
}
export interface ResourceLoad {
  name: string; hoursPerDay: number; enteredDays: number; holidayDays: number; effectiveDays: number; isDefaultCapacity: boolean;
  adhocLeaveDays: number; upcomingLeaveDays: number;
  totalHours: number; adhocLeaveHours: number; netCapacityHours: number;
  plannedHours: number; currentLoadHours: number; capacityLeftOriginal: number; capacityLeftRecalculated: number;
  remainingCapacityHours: number; remainingWorkHours: number; completedHours: number;
  openTasks: number; atRiskTasks: number; atRisk: boolean; loadPercent: number;
}
export interface SprintMonitor {
  sprint: SprintInfo; summary: Summary; stories: StoryMonitor[]; tasks: TaskMonitor[]; resources: ResourceLoad[];
  lastSyncedOn: string | null; assumptions: Record<string, string>; allResourceNames: string[];
}

// ---- hierarchy ----
export interface Rollup {
  storyPoints: number; closedStoryPoints: number; storyCount: number; closedStoryCount: number;
  taskCount: number; closedTaskCount: number; completedHours: number; remainingHours: number; percentComplete: number;
}
export interface TreeNode { item: WorkItem; isClosed: boolean; monitored: boolean; daysToTarget: number | null; rollup: Rollup; children: TreeNode[]; }
export interface Contribution {
  person: string; tasks: number; closedTasks: number; completedHours: number; remainingHours: number;
  storyPointsOwned: number; storyPointsClosed: number;
}
export interface TreeResult { root: TreeNode; contributions: Contribution[]; lastSyncedOn: string | null; }
export interface MonitoredItem {
  item: WorkItem; note: string | null; addedOn: string; rollup: Rollup; childCount: number;
  newChildrenLast7Days: number; newlyAssignedChildren: number; daysToTarget: number | null; daysSinceChange: number; isClosed: boolean;
  plan: PlanSummary | null; unreadChanges: number; ancestors: Ancestor[];
}
export interface VelocityPoint {
  sprintId: number; sprintName: string; start: string | null; finish: string | null;
  committedPoints: number; completedPoints: number; storyCount: number; closedStoryCount: number;
}
export interface Velocity { sprints: VelocityPoint[]; averageCompleted: number; averageLast3: number; }

// ---- logs ----
export interface LogFile { name: string; sizeBytes: number; lastWriteUtc: string; }
export interface LogEntry { timestamp: string | null; level: string; text: string; }
export interface LogResult { file: string; totalEntries: number; returned: number; entries: LogEntry[]; counts: Record<string, number>; }

// ---- linked items ----
export interface LinkCandidate {
  targetId: number; linkType: string; label: string; title: string | null; workItemType: string | null; state: string | null;
  assignedTo: string | null; isChild: boolean; alreadyStored: boolean; found: boolean;
}
export interface LinkedItem { linkType: string; label: string; fetchedOn: string; item: WorkItem; }
export interface LinkFetchResult { linksSaved: number; itemsFetched: number; message: string; }

// ---- feature plan (local only, never written to Azure DevOps) ----
export interface PlanMember { resourceId: number; allocationPct: number; }
export interface PlanInput {
  teamId: number | null; targetDate: string | null; startDate: string | null; defaultAllocationPct: number; resources: PlanMember[];
}
export interface PlanStored { exists: boolean; input: PlanInput; updatedOn: string | null; }
export type PlanStatus = 'Complete' | 'NoEstimate' | 'NoCapacity' | 'NoTarget' | 'Late' | 'AtRisk' | 'OnTrack';
export type AttentionFlag = 'NotAssigned' | 'NotClosedAsPerSP' | 'NotStarted' | 'NotProgressing' | 'CarriedOver' | 'EffortOvershoot' | 'NoStoryPoints' | 'NoTasks';
export interface PlanEffort {
  remainingHours: number; completedHours: number; percentComplete: number; totalStories: number; openStories: number; openTasks: number;
  storyPoints: number; openStoryPoints: number; unestimatedTasks: number; storiesEstimatedFromPoints: number;
}
export interface PlanAttentionSummary {
  needingAttention: number; notAssigned: number; notClosedAsPerSp: number; notStarted: number; notProgressing: number;
  carriedOver: number; effortOvershoot: number; noStoryPoints: number; noTasks: number;
}
export interface PlanAttentionStory {
  id: number; title: string; state: string; assignedTo: string | null; storyPoints: number | null; remainingHours: number;
  sprint: string | null; flags: AttentionFlag[]; details: string[];
}
export interface PlanColumn { sprintId: number; name: string; from: string; to: string; workingDays: number; }
export interface PlanMemberResult {
  resourceId: number; name: string; allocationPct: number; hoursPerDay: number; hoursBySprint: number[]; totalHours: number; hoursUntilTarget: number;
}
export interface PlanWhatIf {
  action: 'Add' | 'Remove'; resourceId: number; name: string; allocationPct: number; projectedCompletion: string | null;
  daysChange: number | null; status: PlanStatus; capacityUntilTarget: number;
}
export interface PlanResult {
  workItemId: number; title: string; workItemType: string; state: string;
  start: string; targetDate: string | null; targetSource: 'Plan' | 'Azure DevOps' | null; adoTargetDate: string | null; defaultAllocationPct: number;
  effort: PlanEffort; attention: PlanAttentionSummary; attentionStories: PlanAttentionStory[];
  columns: PlanColumn[]; members: PlanMemberResult[]; columnTotals: number[];
  totalCapacityHours: number; capacityUntilTarget: number;
  projectedCompletion: string | null; daysVsTarget: number | null; status: PlanStatus;
  additionalResourcesNeeded: number | null; hoursPerExtraResource: number | null; recommendation: string;
  whatIf: PlanWhatIf[]; notes: string[]; capacityNeededWithBuffer: number; bufferPercent: number;
}
export interface PlanSummary {
  hasPlan: boolean; targetDate: string | null; targetSource: string | null; projectedCompletion: string | null; daysVsTarget: number | null;
  status: PlanStatus; openStories: number; needingAttention: number; notAssigned: number; additionalResourcesNeeded: number | null;
  remainingHours: number; memberCount: number;
}

// ---- planned vs assigned ----
export interface AssignedStory { storyId: number; title: string; state: string; storyPoints: number | null; myTasks: number; myDoneHours: number; myRemainingHours: number; }
export interface PlannedItem {
  workItemId: number; workItemType: string; title: string; state: string; windowStart: string; windowEnd: string; targetSource: string;
  allocationPct: number; workingDays: number; plannedHours: number; alreadyAssignedHours: number; extraHours: number;
}
export interface ResourcePlannedLoad {
  name: string; resourceId: number | null; hoursPerDay: number; capacityHours: number; leaveHours: number;
  assignedHours: number; assignedRemainingHours: number; assignedTasks: number;
  plannedHours: number; plannedExtraHours: number; combinedHours: number;
  assignedPercent: number; combinedPercent: number; freeHours: number;
  stories: AssignedStory[]; plans: PlannedItem[]; peakAllocationPct: number;
}
export interface PlannedLoad {
  sprint: { sprintId: number; name: string; teamName: string | null; start: string; finish: string; workingDays: number };
  resources: ResourcePlannedLoad[]; notes: string[];
}

/** An item under a monitored item that matched the text search. */
export interface MonitoredSearchHit { rootId: number; workItemId: number; workItemType: string; title: string; state: string; isRoot: boolean; }

// ---- change feed ----
export interface ChangeItem {
  changeId: number; workItemId: number; workItemType: string; title: string; state: string;
  changeType: string; oldValue: string | null; newValue: string | null; changedBy: string | null;
  changedDate: string | null; detectedOn: string; isRead: boolean;
  rootId: number; rootType: string; rootTitle: string;
}
export interface ChangeFeed { unreadCount: number; changes: ChangeItem[]; }
export interface ChangeStatus {
  autoRefreshMinutes: number; lastRunOn: string | null; lastRunSucceeded: boolean | null;
  lastRunMessage: string | null; nextRunOn: string | null;
}
export interface RefreshResult { monitored: number; itemsRefreshed: number; failed: number; newChanges: number; }

/** A parent above a monitored item, nearest first. type/title/state are null when it was never fetched. */
export interface Ancestor { workItemId: number; workItemType: string | null; title: string | null; state: string | null; stored: boolean; monitored: boolean; }
