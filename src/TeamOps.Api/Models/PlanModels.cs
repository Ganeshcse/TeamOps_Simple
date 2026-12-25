namespace TeamOps.Api.Models;

// ---------- linked work items ----------
/// <summary>A link of a work item as Azure DevOps reports it right now (not stored yet unless AlreadyStored).</summary>
public record LinkCandidateDto(
    int TargetId, string LinkType, string Label, string? Title, string? WorkItemType, string? State, string? AssignedTo,
    bool IsChild, bool AlreadyStored, bool Found);

public record LinkSelection(int TargetId, string LinkType);

/// <summary>Which of the item's links to fetch; WithChildren also fetches every descendant of each selected item.</summary>
public record LinkFetchRequest(List<LinkSelection> Items, bool WithChildren);

public record LinkedItemDto(string LinkType, string Label, DateTime FetchedOn, WorkItemRow Item);

public record LinkFetchResult(int LinksSaved, int ItemsFetched, string Message);

// ---------- feature plan (local only: nothing here is ever written to Azure DevOps) ----------
public record PlanMemberInput(int ResourceId, decimal AllocationPct);

/// <summary>TeamId = whose sprints are used. StartDate null = today. DefaultAllocationPct is used for "add a resource" suggestions.</summary>
public record PlanInput(int? TeamId, DateOnly? TargetDate, DateOnly? StartDate, decimal DefaultAllocationPct, List<PlanMemberInput> Resources);

public record PlanStoredDto(bool Exists, PlanInput Input, DateTime? UpdatedOn);

public record PlanTargetRequest(DateOnly? TargetDate, int? TeamId);

public record PlanEffortDto(
    decimal RemainingHours, decimal CompletedHours, decimal PercentComplete,
    int TotalStories, int OpenStories, int OpenTasks, decimal StoryPoints, decimal OpenStoryPoints,
    int UnestimatedTasks, int StoriesEstimatedFromPoints);

public record PlanAttentionSummaryDto(
    int NeedingAttention, int NotAssigned, int NotClosedAsPerSp, int NotStarted, int NotProgressing,
    int CarriedOver, int EffortOvershoot, int NoStoryPoints, int NoTasks);

public record PlanAttentionStoryDto(
    int Id, string Title, string State, string? AssignedTo, decimal? StoryPoints, decimal RemainingHours,
    string? Sprint, List<string> Flags, List<string> Details);

public record PlanSprintColumnDto(int SprintId, string Name, DateOnly From, DateOnly To, int WorkingDays);

/// <summary>HoursBySprint lines up with PlanResultDto.Columns: hours this person can give to the item in each sprint.</summary>
public record PlanMemberResultDto(
    int ResourceId, string Name, decimal AllocationPct, decimal HoursPerDay,
    List<decimal> HoursBySprint, decimal TotalHours, decimal HoursUntilTarget);

/// <summary>Action = Remove (a plan member) or Add (a team member not in the plan, at the default allocation).</summary>
public record PlanWhatIfDto(
    string Action, int ResourceId, string Name, decimal AllocationPct, DateOnly? ProjectedCompletion,
    int? DaysChange, string Status, decimal CapacityUntilTarget);

public record PlanResultDto(
    int WorkItemId, string Title, string WorkItemType, string State,
    DateOnly Start, DateOnly? TargetDate, string? TargetSource, DateOnly? AdoTargetDate, decimal DefaultAllocationPct,
    PlanEffortDto Effort, PlanAttentionSummaryDto Attention, List<PlanAttentionStoryDto> AttentionStories,
    List<PlanSprintColumnDto> Columns, List<PlanMemberResultDto> Members, List<decimal> ColumnTotals,
    decimal TotalCapacityHours, decimal CapacityUntilTarget,
    DateOnly? ProjectedCompletion, int? DaysVsTarget, string Status,
    int? AdditionalResourcesNeeded, decimal? HoursPerExtraResource, string Recommendation,
    List<PlanWhatIfDto> WhatIf, List<string> Notes,
    decimal CapacityNeededWithBuffer, decimal BufferPercent);

/// <summary>Compact plan state shown on the Monitored Items page.</summary>
public record PlanSummaryDto(
    bool HasPlan, DateOnly? TargetDate, string? TargetSource, DateOnly? ProjectedCompletion, int? DaysVsTarget, string Status,
    int OpenStories, int NeedingAttention, int NotAssigned, int? AdditionalResourcesNeeded, decimal RemainingHours, int MemberCount);

// ---------- planned vs assigned (Feature Planner allocations next to real task assignments) ----------
public record PlannedLoadSprintDto(int SprintId, string Name, string? TeamName, DateOnly Start, DateOnly Finish, int WorkingDays);

/// <summary>A story (or "tasks without a story", StoryId 0) with the hours of ONE person on it in the sprint.</summary>
public record AssignedStoryDto(int StoryId, string Title, string State, decimal? StoryPoints, int MyTasks, decimal MyDoneHours, decimal MyRemainingHours);

/// <summary>
/// A planned item (Feature Planner) that takes a share of one person's time in the sprint.
/// PlannedHours = allocation % x the person's capacity on the sprint days that fall inside the plan window.
/// AlreadyAssignedHours = hours of the person's tasks under that item in this sprint (not counted twice); ExtraHours = PlannedHours - AlreadyAssignedHours, at least 0.
/// </summary>
public record PlannedItemDto(
    int WorkItemId, string WorkItemType, string Title, string State, DateOnly WindowStart, DateOnly WindowEnd, string TargetSource,
    decimal AllocationPct, int WorkingDays, decimal PlannedHours, decimal AlreadyAssignedHours, decimal ExtraHours);

public record ResourcePlannedLoadDto(
    string Name, int? ResourceId, decimal HoursPerDay, decimal CapacityHours, decimal LeaveHours,
    decimal AssignedHours, decimal AssignedRemainingHours, int AssignedTasks,
    decimal PlannedHours, decimal PlannedExtraHours, decimal CombinedHours,
    decimal AssignedPercent, decimal CombinedPercent, decimal FreeHours,
    List<AssignedStoryDto> Stories, List<PlannedItemDto> Plans, decimal PeakAllocationPct);

public record PlannedLoadDto(PlannedLoadSprintDto Sprint, List<ResourcePlannedLoadDto> Resources, List<string> Notes);
