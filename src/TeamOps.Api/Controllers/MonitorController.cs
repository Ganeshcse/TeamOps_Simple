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

    [HttpDelete("monitored/{id:int}")]
    public async Task<IActionResult> Remove(int id, CancellationToken ct) =>
        await items.RemoveMonitoredAsync(id, ct) ? NoContent() : NotFound();

    /// <summary>Re-fetches every monitored item and its children from Azure DevOps.</summary>
    [HttpPost("monitored/refresh")]
    public async Task<object> Refresh(CancellationToken ct)
    {
        var refs = await items.GetMonitoredAsync(ct);
        var total = 0;
        foreach (var m in refs) total += (await sync.SyncHierarchyAsync(m.WorkItemId, ct)).ItemCount;
        return new { monitored = refs.Count, itemsRefreshed = total };
    }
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
