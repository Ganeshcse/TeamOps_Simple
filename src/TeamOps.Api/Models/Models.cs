namespace TeamOps.Api.Models;

// ---------- Teams / sprints ----------
public record TeamDto(int TeamId, Guid AdoTeamId, string Name, string ProjectName, int SprintCount);

public record AreaPathDto(string AreaPath, bool IncludeChildren);

public record SprintDto(
    int SprintId, int TeamId, string Name, string IterationPath,
    DateOnly? StartDate, DateOnly? FinishDate, string? TimeFrame, string? TeamName = null);

// ---------- Resources / capacity / leave ----------
public record ResourceDto(int ResourceId, string DisplayName, string? UniqueName, bool IsActive, decimal? HoursPerDay);

/// <summary>Create (TeamId = team to add the person to) or update (IsActive/HoursPerDay) a resource.</summary>
public record ResourceWriteRequest(string DisplayName, string? UniqueName, bool IsActive = true, decimal? HoursPerDay = null, int? TeamId = null);

public record HolidayDto(DateOnly Date, string Name);

public record HolidayWriteRequest(DateOnly Date, string Name);

/// <summary>Capacity of one resource in one sprint, with the public-holiday deduction already applied.</summary>
public record CapacityRowDto(
    int ResourceId, string DisplayName, decimal? HoursPerDay, decimal? EnteredDays, decimal EffectiveDays,
    decimal HolidayDays, decimal TotalHours, string? Source, DateTime? UpdatedOn);

public record CapacityViewDto(
    int WeekdayCount, int WorkingDays, decimal DefaultHoursPerDay, List<HolidayDto> Holidays, List<CapacityRowDto> Rows);

// ---------- name verification against Azure DevOps ----------
public record PersonDto(string DisplayName, string? UniqueName, string Source);

/// <summary>Status: Verified (exact name exists in ADO), Suggested (similar names found) or NotFound.</summary>
public record NameCheckDto(string Typed, string Status, PersonDto? Match, List<PersonDto> Suggestions, bool LiveChecked, string Message);

public record ResourceVerificationDto(int ResourceId, string Name, string Status, PersonDto? Suggestion);

public record CapacitySetRequest(int ResourceId, decimal AvailableDays);

public record CapacityImportResult(int RowsRead, int RowsUpserted, int ResourcesCreated, List<string> Warnings);

public record LeaveDto(int LeaveId, int ResourceId, string ResourceName, int SprintId, string? SprintName,
                       DateOnly LeaveDate, decimal Days, string? Reason);

public record LeaveCreateRequest(int ResourceId, int SprintId, DateOnly LeaveDate, decimal Days, string? Reason);

public record UnregisteredAssignee(string DisplayName, string? UniqueName);

// ---------- Work items ----------
public record WorkItemRow(
    int WorkItemId, string WorkItemType, string Title, string State,
    string? AssignedToName, string? AssignedToUnique, string? AreaPath, string? IterationPath, int? ParentId,
    decimal? StoryPoints, decimal? OriginalEstimate, decimal? RemainingWork, decimal? CompletedWork,
    int? Priority, string? Tags, DateTime? StartDate, DateTime? TargetDate,
    DateTime CreatedDate, DateTime ChangedDate, string? ChangedBy, DateTime? StateChangeDate, DateTime? ClosedDate,
    DateTime? SprintEntryDate = null, DateTime? AssignedDate = null, DateTime? ParentLinkedDate = null,
    DateTime? SyncedOn = null);

public record MonitoredRef(int WorkItemId, string? Note, DateTime AddedOn);

public record MonitorAddRequest(int WorkItemId, string? Note);

public record MonitorBulkRequest(List<int> WorkItemIds);

public record MonitorBulkResult(int Added, int AlreadyMonitored, int NotFetched);

// ---------- Sync ----------
public record SyncResult(string Kind, string Target, int ItemCount, string Message);

public record SyncLogDto(int SyncLogId, string Kind, string? Target, DateTime StartedOn, DateTime? FinishedOn,
                         string Status, int? ItemCount, string? Message);

// ---------- Monitoring output ----------
public record SprintInfoDto(
    int SprintId, string Name, string? TeamName, DateOnly? Start, DateOnly? Finish, string? TimeFrame,
    int WorkingDays, int ElapsedWorkingDays, int RemainingWorkingDays, DateOnly? Day2Cutoff, DateOnly Today,
    List<HolidayDto> Holidays);

public record SummaryDto(
    int StoryCount, int ClosedStories, decimal TotalStoryPoints, decimal ClosedStoryPoints,
    int TaskCount, int ClosedTasks, decimal RemainingHours, decimal CompletedHours,
    int StoriesNotClosedAsPerSp, int StoriesTasksExceedSp, int StoriesTaskEffortOvershoot,
    int StoriesAtRisk, int TasksAddedMidSprint, int StoriesAdhocPulledIn,
    int TasksAtRisk, int TasksNewlyAssigned, int TasksStale);

public record StoryMonitorDto(
    int Id, string Title, string State, string? AssignedTo, decimal? StoryPoints,
    int? FeatureId, string? FeatureTitle,
    int TaskCount, int OpenTaskCount, decimal OriginalHours, decimal CompletedHours, decimal RemainingHours,
    decimal ForecastHours, decimal? BudgetHours, decimal? OvershootHours,
    DateTime ChangedDate, string? ChangedBy, DateTime? SprintEntryDate,
    int TasksAddedMidSprint, List<int> AddedTaskIds, bool AdhocPulledIn, bool IsClosed,
    List<string> Flags, List<string> RiskReasons);

public record TaskMonitorDto(
    int Id, string Title, string State, string? AssignedTo, int? ParentId, string? ParentTitle,
    decimal? OriginalHours, decimal? CompletedHours, decimal? RemainingHours, int? Priority,
    DateTime CreatedDate, DateTime ChangedDate, string? ChangedBy, DateTime? AssignedDate,
    bool IsClosed, bool IsNewlyAssigned, bool IsStale, bool AddedMidSprint, bool AtRisk, string? RiskReason);

/// <summary>
/// Capacity and load of one resource in a sprint.
/// TotalHours = EffectiveDays x HoursPerDay. NetCapacityHours = TotalHours - AdhocLeaveHours.
/// CapacityLeftOriginal = Net - PlannedHours (original estimates); CapacityLeftRecalculated = Net - CurrentLoadHours (done + remaining).
/// RemainingCapacityHours is the time-based capacity for the working days still ahead (used for the risk check).
/// </summary>
public record ResourceLoadDto(
    string Name, decimal HoursPerDay, decimal EnteredDays, decimal HolidayDays, decimal EffectiveDays, bool IsDefaultCapacity,
    decimal AdhocLeaveDays, decimal UpcomingLeaveDays,
    decimal TotalHours, decimal AdhocLeaveHours, decimal NetCapacityHours,
    decimal PlannedHours, decimal CurrentLoadHours, decimal CapacityLeftOriginal, decimal CapacityLeftRecalculated,
    decimal RemainingCapacityHours, decimal RemainingWorkHours, decimal CompletedHours,
    int OpenTasks, int AtRiskTasks, bool AtRisk, decimal LoadPercent);

public record SprintMonitorDto(
    SprintInfoDto Sprint, SummaryDto Summary,
    List<StoryMonitorDto> Stories, List<TaskMonitorDto> Tasks, List<ResourceLoadDto> Resources,
    DateTime? LastSyncedOn, Dictionary<string, string> Assumptions, List<string> AllResourceNames);

// ---------- Hierarchy / tree ----------
public record RollupDto(
    decimal StoryPoints, decimal ClosedStoryPoints, int StoryCount, int ClosedStoryCount,
    int TaskCount, int ClosedTaskCount, decimal CompletedHours, decimal RemainingHours,
    decimal PercentComplete);

public class TreeNodeDto
{
    public required WorkItemRow Item { get; init; }
    public bool IsClosed { get; init; }
    public bool Monitored { get; set; }
    public int? DaysToTarget { get; init; }
    public required RollupDto Rollup { get; init; }
    public List<TreeNodeDto> Children { get; init; } = new();
}

public record ContributionDto(string Person, int Tasks, int ClosedTasks, decimal CompletedHours,
                              decimal RemainingHours, decimal StoryPointsOwned, decimal StoryPointsClosed);

public record TreeResultDto(TreeNodeDto Root, List<ContributionDto> Contributions, DateTime? LastSyncedOn);

public record MonitoredItemDto(
    WorkItemRow Item, string? Note, DateTime AddedOn, RollupDto Rollup, int ChildCount,
    int NewChildrenLast7Days, int NewlyAssignedChildren, int? DaysToTarget, int DaysSinceChange, bool IsClosed,
    PlanSummaryDto? Plan = null, int UnreadChanges = 0, List<AncestorDto>? Ancestors = null);

/// <summary>A parent above a monitored item (nearest first). Type/Title/State are null when that parent has not been fetched yet.</summary>
public record AncestorDto(int WorkItemId, string? WorkItemType, string? Title, string? State, bool Stored, bool Monitored);

public record VelocityPointDto(int SprintId, string SprintName, DateOnly? Start, DateOnly? Finish,
                               decimal CommittedPoints, decimal CompletedPoints, int StoryCount, int ClosedStoryCount);

public record VelocityDto(List<VelocityPointDto> Sprints, decimal AverageCompleted, decimal AverageLast3);

// ---------- Logs ----------
public record LogFileDto(string Name, long SizeBytes, DateTime LastWriteUtc);

public record LogEntryDto(string? Timestamp, string Level, string Text);

/// <summary>Counts is the number of entries per level (ERR, WRN, INF ...) in the whole file, whatever the level and search filters are.</summary>
public record LogResultDto(string File, int TotalEntries, int Returned, List<LogEntryDto> Entries, Dictionary<string, int> Counts);

// ---------- Change feed ----------
public record ChangeDto(long ChangeId, int WorkItemId, string WorkItemType, string Title, string State,
                        string ChangeType, string? OldValue, string? NewValue, string? ChangedBy,
                        DateTime? ChangedDate, DateTime DetectedOn, bool IsRead,
                        int RootId, string RootType, string RootTitle);

public record ChangeFeedDto(int UnreadCount, List<ChangeDto> Changes);

public record ChangeMarkReadRequest(long? UpToChangeId, int? RootId);

/// <summary>Marks exactly the listed entries as read (IsRead = true) or unread.</summary>
public record ChangeSetReadRequest(List<long> ChangeIds, bool IsRead);

public record MonitoredSearchHitDto(int RootId, int WorkItemId, string WorkItemType, string Title, string State, bool IsRoot);

public record ChangeStatusDto(int AutoRefreshMinutes, DateTime? LastRunOn, bool? LastRunSucceeded, string? LastRunMessage, DateTime? NextRunOn);

public record MonitorRefreshResult(int Monitored, int ItemsRefreshed, int Failed, int NewChanges);
