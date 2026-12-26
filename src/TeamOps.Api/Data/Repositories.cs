using System.Data;
using TeamOps.Api.Models;
using static TeamOps.Api.Data.Db;

namespace TeamOps.Api.Data;

public sealed class TeamRepository(Db db)
{
    public Task<List<TeamDto>> GetTeamsAsync(CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Team_GetAll",
            r => new TeamDto(r.Int("TeamId"), r.Guid("AdoTeamId"), r.Str("Name")!, r.Str("ProjectName")!, r.Int("SprintCount")), ct);

    public async Task<(TeamDto Team, List<AreaPathDto> Areas)?> GetTeamAsync(int teamId, CancellationToken ct)
    {
        var (teams, areas) = await db.Query2Async("dbo.usp_Team_GetById",
            r => new TeamDto(r.Int("TeamId"), r.Guid("AdoTeamId"), r.Str("Name")!, r.Str("ProjectName")!, 0),
            r => new AreaPathDto(r.Str("AreaPath")!, r.Bool("IncludeChildren")), ct, P("TeamId", teamId));
        return teams.Count == 0 ? null : (teams[0], areas);
    }

    public async Task<int> UpsertTeamAsync(Guid adoTeamId, string name, string project, CancellationToken ct) =>
        (await db.SingleAsync("dbo.usp_Team_Upsert", r => r.Int("TeamId"), ct,
            P("AdoTeamId", adoTeamId), P("Name", name), P("ProjectName", project)));

    public Task SetAreaPathsAsync(int teamId, IEnumerable<AreaPathDto> areas, CancellationToken ct)
    {
        var dt = new DataTable();
        dt.Columns.Add("AreaPath", typeof(string));
        dt.Columns.Add("IncludeChildren", typeof(bool));
        foreach (var a in areas.DistinctBy(a => a.AreaPath, StringComparer.OrdinalIgnoreCase))
            dt.Rows.Add(a.AreaPath, a.IncludeChildren);
        return db.ExecuteAsync("dbo.usp_Team_SetAreaPaths", ct, P("TeamId", teamId), Tvp("Areas", "dbo.AreaPathTvp", dt));
    }

    public Task UpsertSprintAsync(int teamId, Guid iterationId, string name, string path,
                                  DateOnly? start, DateOnly? finish, string? timeFrame, CancellationToken ct) =>
        db.ExecuteAsync("dbo.usp_Sprint_Upsert", ct,
            P("TeamId", teamId), P("AdoIterationId", iterationId), P("Name", name), P("IterationPath", path),
            P("StartDate", start?.ToDateTime(TimeOnly.MinValue)), P("FinishDate", finish?.ToDateTime(TimeOnly.MinValue)),
            P("TimeFrame", timeFrame));

    private static SprintDto MapSprint(Microsoft.Data.SqlClient.SqlDataReader r, bool withTeam = false) =>
        new(r.Int("SprintId"), r.Int("TeamId"), r.Str("Name")!, r.Str("IterationPath")!,
            r.Date("StartDate"), r.Date("FinishDate"), r.Str("TimeFrame"), withTeam ? r.Str("TeamName") : null);

    /// <summary>Every sprint of every team (planner calendar).</summary>
    public Task<List<SprintDto>> GetAllSprintsAsync(CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Sprint_GetAll", r => MapSprint(r), ct);

    public Task<List<SprintDto>> GetSprintsAsync(int teamId, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Sprint_GetByTeam", r => MapSprint(r), ct, P("TeamId", teamId));

    public async Task<(SprintDto Sprint, List<AreaPathDto> Areas)?> GetSprintAsync(int sprintId, CancellationToken ct)
    {
        var (sprints, areas) = await db.Query2Async("dbo.usp_Sprint_GetById",
            r => MapSprint(r, true), r => new AreaPathDto(r.Str("AreaPath")!, r.Bool("IncludeChildren")),
            ct, P("SprintId", sprintId));
        return sprints.Count == 0 ? null : (sprints[0], areas);
    }
}

/// <summary>Raw capacity row as stored (before holidays are applied).</summary>
public record CapacityRaw(int ResourceId, string DisplayName, decimal? HoursPerDay, decimal? AvailableDays, string? Source, DateTime? UpdatedOn);

public record CapacityEntry(int ResourceId, int SprintId, decimal AvailableDays);
public record LeaveEntry(int ResourceId, DateOnly LeaveDate, decimal Days);

public sealed class ResourceRepository(Db db)
{
    private static ResourceDto Map(Microsoft.Data.SqlClient.SqlDataReader r) =>
        new(r.Int("ResourceId"), r.Str("DisplayName")!, r.Str("UniqueName"), r.Bool("IsActive"), r.Dec("HoursPerDay"));

    public Task<List<ResourceDto>> GetAllAsync(CancellationToken ct) => db.QueryAsync("dbo.usp_Resource_GetAll", Map, ct);

    public Task<List<ResourceDto>> GetByTeamAsync(int teamId, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Resource_GetByTeam", Map, ct, P("TeamId", teamId));

    public Task<List<ResourceDto>> GetByIdsAsync(IEnumerable<int> ids, CancellationToken ct) =>
        !ids.Any() ? Task.FromResult(new List<ResourceDto>()) : db.QueryAsync("dbo.usp_Resource_GetByIds", Map, ct, Tvp("Ids", "dbo.IntListTvp", IdTable(ids)));

    public Task<List<CapacityEntry>> GetCapacityForResourcesAsync(IEnumerable<int> ids, CancellationToken ct) =>
        !ids.Any() ? Task.FromResult(new List<CapacityEntry>()) : db.QueryAsync("dbo.usp_Capacity_GetForResources",
            r => new CapacityEntry(r.Int("ResourceId"), r.Int("SprintId"), r.Dec("AvailableDays") ?? 0m), ct,
            Tvp("Ids", "dbo.IntListTvp", IdTable(ids)));

    public Task<List<LeaveEntry>> GetLeavesForResourcesAsync(IEnumerable<int> ids, DateOnly from, CancellationToken ct) =>
        !ids.Any() ? Task.FromResult(new List<LeaveEntry>()) : db.QueryAsync("dbo.usp_Leave_GetForResources",
            r => new LeaveEntry(r.Int("ResourceId"), r.Date("LeaveDate")!.Value, r.Dec("Days") ?? 0m), ct,
            Tvp("Ids", "dbo.IntListTvp", IdTable(ids)), P("From", from.ToDateTime(TimeOnly.MinValue)));

    public Task<List<ResourceDto>> GetUnassignedAsync(CancellationToken ct) => db.QueryAsync("dbo.usp_Resource_GetUnassigned", Map, ct);

    public async Task<ResourceDto> AddAsync(string name, string? uniqueName, int? teamId, decimal? hoursPerDay, CancellationToken ct) =>
        (await db.SingleAsync("dbo.usp_Resource_Insert", Map, ct,
            P("DisplayName", name), P("UniqueName", uniqueName), P("TeamId", teamId), P("HoursPerDay", hoursPerDay)))!;

    public async Task<bool> UpdateAsync(int id, ResourceWriteRequest req, CancellationToken ct) =>
        await db.SingleAsync("dbo.usp_Resource_Update", r => r.Int("Affected"), ct,
            P("ResourceId", id), P("DisplayName", req.DisplayName), P("UniqueName", req.UniqueName),
            P("IsActive", req.IsActive), P("HoursPerDay", req.HoursPerDay)) > 0;

    public async Task<bool> DeleteAsync(int id, CancellationToken ct) =>
        await db.SingleAsync("dbo.usp_Resource_Delete", r => r.Int("Affected"), ct, P("ResourceId", id)) > 0;

    public Task AddToTeamAsync(int resourceId, int teamId, CancellationToken ct) =>
        db.ExecuteAsync("dbo.usp_Resource_AddToTeam", ct, P("ResourceId", resourceId), P("TeamId", teamId));

    public async Task<bool> RemoveFromTeamAsync(int resourceId, int teamId, CancellationToken ct) =>
        await db.SingleAsync("dbo.usp_Resource_RemoveFromTeam", r => r.Int("Affected"), ct, P("ResourceId", resourceId), P("TeamId", teamId)) > 0;

    public Task<List<UnregisteredAssignee>> GetUnregisteredAssigneesAsync(int sprintId, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Resource_GetUnregisteredAssignees",
            r => new UnregisteredAssignee(r.Str("DisplayName")!, r.Str("UniqueName")), ct, P("SprintId", sprintId));

    public Task<List<PersonDto>> GetKnownAssigneesAsync(CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Directory_GetAssignees", r => new PersonDto(r.Str("DisplayName")!, r.Str("UniqueName"), "Work items"), ct);

    // ----- public holidays -----
    public Task<List<HolidayDto>> GetHolidaysAsync(CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Holiday_GetAll", r => new HolidayDto(r.Date("HolidayDate")!.Value, r.Str("Name")!), ct);

    public Task UpsertHolidayAsync(HolidayDto h, CancellationToken ct) =>
        db.ExecuteAsync("dbo.usp_Holiday_Upsert", ct, P("HolidayDate", h.Date.ToDateTime(TimeOnly.MinValue)), P("Name", h.Name));

    public async Task<bool> DeleteHolidayAsync(DateOnly date, CancellationToken ct) =>
        await db.SingleAsync("dbo.usp_Holiday_Delete", r => r.Int("Affected"), ct, P("HolidayDate", date.ToDateTime(TimeOnly.MinValue))) > 0;

    // ----- capacity -----
    public Task<List<CapacityRaw>> GetCapacityAsync(int sprintId, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Capacity_GetBySprint",
            r => new CapacityRaw(r.Int("ResourceId"), r.Str("DisplayName")!, r.Dec("HoursPerDay"), r.Dec("AvailableDays"), r.Str("Source"), r.Utc("UpdatedOn")),
            ct, P("SprintId", sprintId));

    public Task SetCapacityAsync(int sprintId, int resourceId, decimal days, CancellationToken ct) =>
        db.ExecuteAsync("dbo.usp_Capacity_Upsert", ct,
            P("ResourceId", resourceId), P("SprintId", sprintId), P("AvailableDays", days), P("Source", "Manual"));

    public Task DeleteCapacityAsync(int sprintId, int resourceId, CancellationToken ct) =>
        db.ExecuteAsync("dbo.usp_Capacity_Delete", ct, P("ResourceId", resourceId), P("SprintId", sprintId));

    public async Task<(int Upserted, int Created)> BulkCapacityAsync(int sprintId, IEnumerable<(string Name, decimal Days)> rows, CancellationToken ct)
    {
        var dt = new DataTable();
        dt.Columns.Add("ResourceName", typeof(string));
        dt.Columns.Add("AvailableDays", typeof(decimal));
        foreach (var (name, days) in rows) dt.Rows.Add(name, days);
        var res = await db.QueryAsync("dbo.usp_Capacity_BulkUpsert",
            r => (r.Int("RowsUpserted"), r.Int("ResourcesCreated")), ct, P("SprintId", sprintId), Tvp("Rows", "dbo.CapacityTvp", dt));
        return res[0];
    }

    // ----- leaves -----
    private static LeaveDto MapLeave(Microsoft.Data.SqlClient.SqlDataReader r, bool withSprint) =>
        new(r.Int("LeaveId"), r.Int("ResourceId"), r.Str("ResourceName")!, r.Int("SprintId"),
            withSprint ? r.Str("SprintName") : null, r.Date("LeaveDate")!.Value, r.Dec("Days")!.Value, r.Str("Reason"));

    public Task<List<LeaveDto>> GetLeavesBySprintAsync(int sprintId, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Leave_GetBySprint", r => MapLeave(r, false), ct, P("SprintId", sprintId));

    public Task<List<LeaveDto>> GetLeavesByResourceAsync(int resourceId, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Leave_GetByResource", r => MapLeave(r, true), ct, P("ResourceId", resourceId));

    public async Task<int> AddLeaveAsync(LeaveCreateRequest req, CancellationToken ct) =>
        await db.SingleAsync("dbo.usp_Leave_Insert", r => r.Int("LeaveId"), ct,
            P("ResourceId", req.ResourceId), P("SprintId", req.SprintId),
            P("LeaveDate", req.LeaveDate.ToDateTime(TimeOnly.MinValue)), P("Days", req.Days), P("Reason", req.Reason));

    public async Task<bool> DeleteLeaveAsync(int leaveId, CancellationToken ct) =>
        await db.SingleAsync("dbo.usp_Leave_Delete", r => r.Int("Affected"), ct, P("LeaveId", leaveId)) > 0;
}

public sealed class WorkItemRepository(Db db)
{
    public static WorkItemRow Map(Microsoft.Data.SqlClient.SqlDataReader r) => new(
        r.Int("WorkItemId"), r.Str("WorkItemType")!, r.Str("Title")!, r.Str("State")!,
        r.Str("AssignedToName"), r.Str("AssignedToUnique"), r.Str("AreaPath"), r.Str("IterationPath"), r.IntN("ParentId"),
        r.Dec("StoryPoints"), r.Dec("OriginalEstimate"), r.Dec("RemainingWork"), r.Dec("CompletedWork"),
        r.IntN("Priority"), r.Str("Tags"), r.Utc("StartDate"), r.Utc("TargetDate"),
        r.Utc("CreatedDate")!.Value, r.Utc("ChangedDate")!.Value, r.Str("ChangedBy"), r.Utc("StateChangeDate"), r.Utc("ClosedDate"),
        r.Utc("SprintEntryDate"), r.Utc("AssignedDate"), r.Utc("ParentLinkedDate"), r.Utc("SyncedOn"));

    public Task UpsertAsync(IEnumerable<WorkItemRow> items, CancellationToken ct)
    {
        var dt = new DataTable();
        foreach (var (name, type) in new (string, Type)[]
        {
            ("WorkItemId", typeof(int)), ("WorkItemType", typeof(string)), ("Title", typeof(string)), ("State", typeof(string)),
            ("AssignedToName", typeof(string)), ("AssignedToUnique", typeof(string)), ("AreaPath", typeof(string)),
            ("IterationPath", typeof(string)), ("ParentId", typeof(int)), ("StoryPoints", typeof(decimal)),
            ("OriginalEstimate", typeof(decimal)), ("RemainingWork", typeof(decimal)), ("CompletedWork", typeof(decimal)),
            ("Priority", typeof(int)), ("Tags", typeof(string)), ("StartDate", typeof(DateTime)), ("TargetDate", typeof(DateTime)),
            ("CreatedDate", typeof(DateTime)), ("ChangedDate", typeof(DateTime)), ("ChangedBy", typeof(string)),
            ("StateChangeDate", typeof(DateTime)), ("ClosedDate", typeof(DateTime))
        }) dt.Columns.Add(name, type);

        static object V(object? o) => o ?? DBNull.Value;
        foreach (var i in items.DistinctBy(i => i.WorkItemId))
            dt.Rows.Add(i.WorkItemId, i.WorkItemType, Trunc(i.Title, 500), i.State, V(Trunc(i.AssignedToName, 200)), V(Trunc(i.AssignedToUnique, 256)),
                        V(Trunc(i.AreaPath, 500)), V(Trunc(i.IterationPath, 500)), V(i.ParentId), V(i.StoryPoints), V(i.OriginalEstimate),
                        V(i.RemainingWork), V(i.CompletedWork), V(i.Priority), V(Trunc(i.Tags, 500)), V(i.StartDate), V(i.TargetDate),
                        i.CreatedDate, i.ChangedDate, V(Trunc(i.ChangedBy, 200)), V(i.StateChangeDate), V(i.ClosedDate));

        return dt.Rows.Count == 0 ? Task.CompletedTask
            : db.ExecuteAsync("dbo.usp_WorkItem_BulkUpsert", ct, Tvp("Items", "dbo.WorkItemTvp", dt));
    }

    private static string? Trunc(string? s, int max) => s is null || s.Length <= max ? s : s[..max];

    public Task<List<WorkItemRow>> GetBySprintAsync(int sprintId, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_WorkItem_GetBySprint", Map, ct, P("SprintId", sprintId));

    public Task<List<WorkItemRow>> GetByIdsAsync(IEnumerable<int> ids, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_WorkItem_GetByIds", Map, ct, Tvp("Ids", "dbo.IntListTvp", IdTable(ids)));

    public Task<List<WorkItemRow>> GetTreeAsync(int rootId, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_WorkItem_GetTree", Map, ct, P("RootId", rootId));

    /// <summary>Items under the monitored items whose title, id, note, assignee or tags contain the text.</summary>
    public Task<List<MonitoredSearchHitDto>> SearchMonitoredAsync(string text, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Monitored_Search", r => new MonitoredSearchHitDto(
            r.Int("RootId"), r.Int("WorkItemId"), r.Str("WorkItemType")!, r.Str("Title")!, r.Str("State")!, r.Bool("IsRoot")), ct, P("Text", text));

    public Task<List<int>> GetNeedingRevisionsAsync(int sprintId, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_WorkItem_GetNeedingRevisions", r => r.Int("WorkItemId"), ct, P("SprintId", sprintId));

    public Task SetRevisionInfoAsync(int id, DateTime? sprintEntry, DateTime? assigned, DateTime? parentLinked, CancellationToken ct) =>
        db.ExecuteAsync("dbo.usp_WorkItem_SetRevisionInfo", ct, P("WorkItemId", id),
            P("SprintEntryDate", sprintEntry), P("AssignedDate", assigned), P("ParentLinkedDate", parentLinked));

    // ----- monitored selection -----
    public Task<List<MonitoredRef>> GetMonitoredAsync(CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Monitored_GetIds",
            r => new MonitoredRef(r.Int("WorkItemId"), r.Str("Note"), r.Utc("AddedOn")!.Value), ct);

    public Task AddMonitoredAsync(int id, string? note, CancellationToken ct) =>
        db.ExecuteAsync("dbo.usp_Monitored_Add", ct, P("WorkItemId", id), P("Note", note));

    public async Task<bool> RemoveMonitoredAsync(int id, CancellationToken ct) =>
        await db.SingleAsync("dbo.usp_Monitored_Remove", r => r.Int("Affected"), ct, P("WorkItemId", id)) > 0;
}

public sealed class SyncLogRepository(Db db)
{
    public async Task<int> StartAsync(string kind, string? target, CancellationToken ct) =>
        await db.SingleAsync("dbo.usp_SyncLog_Start", r => r.Int("SyncLogId"), ct, P("Kind", kind), P("Target", target));

    public Task FinishAsync(int id, string status, int? count, string? message, CancellationToken ct) =>
        db.ExecuteAsync("dbo.usp_SyncLog_Finish", ct, P("SyncLogId", id), P("Status", status), P("ItemCount", count),
            P("Message", message is { Length: > 1000 } ? message[..1000] : message));

    public Task<List<SyncLogDto>> GetRecentAsync(int top, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_SyncLog_GetRecent",
            r => new SyncLogDto(r.Int("SyncLogId"), r.Str("Kind")!, r.Str("Target"), r.Utc("StartedOn")!.Value,
                                r.Utc("FinishedOn"), r.Str("Status")!, r.IntN("ItemCount"), r.Str("Message")), ct, P("Top", top));
}

public sealed class WorkItemLinkRepository(Db db)
{
    public Task SaveAsync(int sourceId, IEnumerable<(int TargetId, string LinkType)> links, CancellationToken ct)
    {
        var dt = new DataTable();
        dt.Columns.Add("TargetId", typeof(int));
        dt.Columns.Add("LinkType", typeof(string));
        foreach (var l in links.Distinct()) dt.Rows.Add(l.TargetId, l.LinkType);
        return dt.Rows.Count == 0 ? Task.CompletedTask
            : db.ExecuteAsync("dbo.usp_WorkItemLink_Upsert", ct, P("SourceId", sourceId), Tvp("Links", "dbo.LinkTvp", dt));
    }

    public Task<List<(string LinkType, DateTime FetchedOn, WorkItemRow Item)>> GetBySourceAsync(int sourceId, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_WorkItemLink_GetBySource",
            r => (r.Str("LinkType")!, r.Utc("LinkFetchedOn")!.Value, WorkItemRepository.Map(r)), ct, P("SourceId", sourceId));

    public async Task<bool> DeleteAsync(int sourceId, int targetId, string linkType, CancellationToken ct) =>
        await db.SingleAsync("dbo.usp_WorkItemLink_Delete", r => r.Int("Affected"), ct,
            P("SourceId", sourceId), P("TargetId", targetId), P("LinkType", linkType)) > 0;
}

/// <summary>Stored header of a plan (target date, start date, default allocation).</summary>
public record PlanHeaderRow(int? TeamId, DateOnly? TargetDate, DateOnly? StartDate, decimal DefaultAllocationPct, DateTime UpdatedOn);

public record PlanFull(int WorkItemId, PlanHeaderRow Header, List<PlanMemberInput> Members);

public sealed class PlanRepository(Db db)
{
    /// <summary>Every saved plan with its people.</summary>
    public async Task<List<PlanFull>> GetAllAsync(CancellationToken ct)
    {
        var (headers, members) = await db.Query2Async("dbo.usp_Plan_GetAll",
            r => (Id: r.Int("WorkItemId"), Header: new PlanHeaderRow(r.IntN("TeamId"), r.Date("TargetDate"), r.Date("StartDate"),
                                                                 r.Dec("DefaultAllocationPct") ?? 60m, r.Utc("UpdatedOn")!.Value)),
            r => (Id: r.Int("WorkItemId"), Member: new PlanMemberInput(r.Int("ResourceId"), r.Dec("AllocationPct") ?? 0m)), ct);
        var byId = members.ToLookup(m => m.Id, m => m.Member);
        return headers.Select(h => new PlanFull(h.Id, h.Header, byId[h.Id].ToList())).ToList();
    }

    public async Task<(PlanHeaderRow? Header, List<PlanMemberInput> Members)> GetAsync(int workItemId, CancellationToken ct)
    {
        var (headers, members) = await db.Query2Async("dbo.usp_Plan_Get",
            r => new PlanHeaderRow(r.IntN("TeamId"), r.Date("TargetDate"), r.Date("StartDate"),
                                   r.Dec("DefaultAllocationPct") ?? 60m, r.Utc("UpdatedOn")!.Value),
            r => new PlanMemberInput(r.Int("ResourceId"), r.Dec("AllocationPct") ?? 0m),
            ct, P("WorkItemId", workItemId));
        return (headers.Count == 0 ? null : headers[0], members);
    }

    public Task SaveAsync(int workItemId, PlanInput input, CancellationToken ct)
    {
        var dt = new DataTable();
        dt.Columns.Add("ResourceId", typeof(int));
        dt.Columns.Add("AllocationPct", typeof(decimal));
        foreach (var m in input.Resources.DistinctBy(m => m.ResourceId)) dt.Rows.Add(m.ResourceId, m.AllocationPct);
        return db.ExecuteAsync("dbo.usp_Plan_Save", ct,
            P("WorkItemId", workItemId), P("TeamId", input.TeamId),
            P("TargetDate", input.TargetDate?.ToDateTime(TimeOnly.MinValue)), P("StartDate", input.StartDate?.ToDateTime(TimeOnly.MinValue)),
            P("DefaultAllocationPct", input.DefaultAllocationPct), Tvp("Members", "dbo.PlanResourceTvp", dt));
    }

    public Task SetTargetAsync(int workItemId, DateOnly? target, int? teamId, CancellationToken ct) =>
        db.ExecuteAsync("dbo.usp_Plan_SetTarget", ct,
            P("WorkItemId", workItemId), P("TargetDate", target?.ToDateTime(TimeOnly.MinValue)), P("TeamId", teamId));

    public async Task<bool> DeleteAsync(int workItemId, CancellationToken ct) =>
        await db.SingleAsync("dbo.usp_Plan_Delete", r => r.Int("Affected"), ct, P("WorkItemId", workItemId)) > 0;
}

/// <summary>One detected change of a synced work item.</summary>
public record ChangeRow(long ChangeId, int WorkItemId, string WorkItemType, string Title, string State,
                        string ChangeType, string? OldValue, string? NewValue, string? ChangedBy,
                        DateTime? ChangedDate, DateTime DetectedOn, bool IsRead,
                        int RootId, string RootType, string RootTitle);

public record PendingUpdate(long ChangeId, int WorkItemId, DateTime? PreviousChangedDate, DateTime? ChangedDate);

public record AutoRefreshRow(DateTime? LastRunOn, bool? Success, string? Message);

public sealed class ChangeRepository(Db db)
{
    public Task<List<ChangeRow>> GetFeedAsync(int top, bool unreadOnly, int? rootId, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Change_GetFeed", r => new ChangeRow(
            r.Long("ChangeId"), r.Int("WorkItemId"), r.Str("WorkItemType")!, r.Str("Title")!, r.Str("State")!,
            r.Str("ChangeType")!, r.Str("OldValue"), r.Str("NewValue"), r.Str("ChangedBy"),
            r.Utc("ChangedDate"), r.Utc("DetectedOn")!.Value, r.Bool("IsRead"),
            r.Int("RootId"), r.Str("RootType")!, r.Str("RootTitle")!), ct,
            P("Top", top), P("UnreadOnly", unreadOnly), P("RootId", rootId));

    /// <summary>Unread change count per monitored item.</summary>
    public async Task<Dictionary<int, int>> UnreadByRootAsync(CancellationToken ct) =>
        (await db.QueryAsync("dbo.usp_Change_UnreadByRoot", r => (Root: r.Int("RootId"), Count: r.Int("Unread")), ct))
        .ToDictionary(x => x.Root, x => x.Count);

    public async Task<int> MarkReadAsync(long? upToChangeId, int? rootId, CancellationToken ct) =>
        await db.SingleAsync("dbo.usp_Change_MarkRead", r => r.Int("Marked"), ct,
            P("UpToChangeId", upToChangeId), P("RootId", rootId));

    public Task<int> PurgeAsync(int days, CancellationToken ct) =>
        db.SingleAsync("dbo.usp_Change_Purge", r => r.Int("Purged"), ct, P("Days", days));

    /// <summary>Updates (comment / other field) whose text has not been looked up yet, for the given items.</summary>
    public Task<List<PendingUpdate>> GetPendingUpdatesAsync(IEnumerable<int> ids, CancellationToken ct) =>
        db.QueryAsync("dbo.usp_Change_GetPendingUpdates", r => new PendingUpdate(
            r.Long("ChangeId"), r.Int("WorkItemId"),
            DateTime.TryParse(r.Str("PreviousChangedDate"), System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var d) ? d : null,
            r.Utc("ChangedDate")), ct, Tvp("Ids", "dbo.IntListTvp", IdTable(ids)));

    /// <summary>Stores what an update contained; asComment turns the entry into a Comment.</summary>
    public Task SetDetailAsync(long changeId, string detail, string? changedBy, bool asComment, CancellationToken ct) =>
        db.ExecuteAsync("dbo.usp_Change_SetDetail", ct, P("ChangeId", changeId), P("Detail", detail.Length > 500 ? detail[..500] : detail),
            P("ChangedBy", changedBy), P("ChangeType", asComment ? "Comment" : null));

    /// <summary>Marks exactly these entries as read or unread. Returns how many actually changed.</summary>
    public async Task<int> SetReadAsync(IEnumerable<long> ids, bool isRead, CancellationToken ct)
    {
        var dt = new DataTable();
        dt.Columns.Add("Id", typeof(long));
        foreach (var id in ids.Distinct()) dt.Rows.Add(id);
        if (dt.Rows.Count == 0) return 0;
        return await db.SingleAsync("dbo.usp_Change_SetRead", r => r.Int("Changed"), ct, Tvp("Ids", "dbo.BigIntListTvp", dt), P("IsRead", isRead));
    }

    public Task<AutoRefreshRow?> GetAutoRefreshAsync(CancellationToken ct) =>
        db.SingleAsync("dbo.usp_AutoRefresh_Get", r => new AutoRefreshRow(r.Utc("LastRunOn"), r.BoolN("Success"), r.Str("Message")), ct);

    public Task SetAutoRefreshAsync(bool success, string message, CancellationToken ct) =>
        db.ExecuteAsync("dbo.usp_AutoRefresh_Set", ct, P("Success", success), P("Message", message.Length > 500 ? message[..500] : message));
}
