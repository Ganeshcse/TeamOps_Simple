using Microsoft.AspNetCore.Mvc;
using TeamOps.Api.Data;
using TeamOps.Api.Models;
using TeamOps.Api.Services;

namespace TeamOps.Api.Controllers;

[ApiController]
[Route("api")]
public class MonitorController(MonitorService monitor, SyncService sync, WorkItemRepository items, ILogger<MonitorController> log) : ControllerBase
{
    /// <summary>Sprint dashboard: stories, tasks, resource load and the risk highlights (a-e).</summary>
    [HttpGet("sprints/{sprintId:int}/monitor")]
    public Task<SprintMonitorDto> Sprint(int sprintId, [FromQuery] string? resource, CancellationToken ct) =>
        monitor.GetSprintMonitorAsync(sprintId, resource, ct);

    [HttpGet("teams/{teamId:int}/velocity")]
    public Task<VelocityDto> Velocity(int teamId, [FromQuery] int sprints = 6, CancellationToken ct = default) =>
        monitor.GetVelocityAsync(teamId, sprints, ct);

    // ---------- Epic / Feature / Story hierarchy ----------
    /// <summary>Returns the item and all of its children. With refresh=true the data is fetched from Azure DevOps first.</summary>
    [HttpGet("workitems/{id:int}/tree")]
    public async Task<TreeResultDto> Tree(int id, [FromQuery] bool refresh = true, CancellationToken ct = default)
    {
        if (id <= 0) throw new AppException(400, "Work item id must be a positive number.");
        if (refresh) await sync.SyncHierarchyAsync(id, ct);
        return await monitor.GetTreeAsync(id, ct) ?? throw new AppException(404, $"Work item {id} is not in the local database. Fetch it first.");
    }

    // ---------- selected (monitored) items ----------
    [HttpGet("monitored")]
    public Task<List<MonitoredItemDto>> Monitored(CancellationToken ct) => monitor.GetMonitoredAsync(ct);

    [HttpPost("monitored")]
    public async Task<IActionResult> Add(MonitorAddRequest req, CancellationToken ct)
    {
        if ((await items.GetByIdsAsync([req.WorkItemId], ct)).Count == 0)
            throw new AppException(404, $"Work item {req.WorkItemId} has not been fetched yet. Fetch it before adding it to monitoring.");
        await items.AddMonitoredAsync(req.WorkItemId, req.Note?.Trim(), ct);
        log.LogInformation("Work item {Id} added to monitoring", req.WorkItemId);
        return NoContent();
    }

    /// <summary>Ids of the monitored items only (cheap; no calculations).</summary>
    [HttpGet("monitored/ids")]
    public async Task<List<int>> MonitoredIds(CancellationToken ct) => (await items.GetMonitoredAsync(ct)).Select(m => m.WorkItemId).ToList();

    /// <summary>Adds several already-fetched items to monitoring at once. Items that are monitored already are left as they are.</summary>
    [HttpPost("monitored/bulk")]
    public async Task<MonitorBulkResult> AddMany(MonitorBulkRequest req, CancellationToken ct)
    {
        var ids = (req.WorkItemIds ?? []).Where(i => i > 0).Distinct().ToList();
        if (ids.Count == 0) throw new AppException(400, "Select at least one work item.");
        if (ids.Count > 500) throw new AppException(400, "At most 500 items can be added at once.");

        var fetched = (await items.GetByIdsAsync(ids, ct)).Select(w => w.WorkItemId).ToHashSet();
        var monitored = (await items.GetMonitoredAsync(ct)).Select(m => m.WorkItemId).ToHashSet();
        var added = 0;
        foreach (var id in ids.Where(fetched.Contains).Where(id => !monitored.Contains(id)))
        {
            await items.AddMonitoredAsync(id, null, ct);
            added++;
        }
        var result = new MonitorBulkResult(added, ids.Count(monitored.Contains), ids.Count(id => !fetched.Contains(id)));
        log.LogInformation("{Added} work item(s) added to monitoring in bulk ({Already} already monitored, {Missing} not fetched)",
            result.Added, result.AlreadyMonitored, result.NotFetched);
        return result;
    }

    /// <summary>Text search over the monitored items and everything fetched below them (title, id, note, assignee, tags).</summary>
    [HttpGet("monitored/search")]
    public async Task<List<MonitoredSearchHitDto>> Search([FromQuery] string q, CancellationToken ct)
    {
        q = (q ?? "").Trim();
        if (q.Length < 2) throw new AppException(400, "Type at least 2 characters to search.");
        if (q.Length > 200) throw new AppException(400, "The search text is too long.");
        return await items.SearchMonitoredAsync(q, ct);
    }

    [HttpDelete("monitored/{id:int}")]
    public async Task<IActionResult> Remove(int id, CancellationToken ct) =>
        await items.RemoveMonitoredAsync(id, ct) ? NoContent() : NotFound();

    /// <summary>Re-fetches every monitored item and its children from Azure DevOps and records what changed.</summary>
    [HttpPost("monitored/refresh")]
    public Task<MonitorRefreshResult> Refresh(CancellationToken ct) => sync.RefreshAllMonitoredAsync(ct);
}

[ApiController]
[Route("api/logs")]
public class LogsController(LogService logs) : ControllerBase
{
    [HttpGet]
    public List<LogFileDto> Files() => logs.ListFiles();

    [HttpGet("{name}")]
    public LogResultDto Read(string name, [FromQuery] int max = 500, [FromQuery] string? levels = null, [FromQuery] string? search = null) =>
        logs.Read(name, max, levels, search);
}
