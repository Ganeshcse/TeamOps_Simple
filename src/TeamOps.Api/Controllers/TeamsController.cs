using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using TeamOps.Api.Data;
using TeamOps.Api.Models;
using TeamOps.Api.Options;
using TeamOps.Api.Services;

namespace TeamOps.Api.Controllers;

[ApiController]
[Route("api")]
public class TeamsController(TeamRepository teams, SyncService sync, SyncLogRepository syncLog) : ControllerBase
{
    [HttpGet("teams")]
    public Task<List<TeamDto>> GetTeams(CancellationToken ct) => teams.GetTeamsAsync(ct);

    [HttpGet("teams/{teamId:int}/sprints")]
    public Task<List<SprintDto>> GetSprints(int teamId, CancellationToken ct) => teams.GetSprintsAsync(teamId, ct);

    [HttpGet("sprints/{sprintId:int}")]
    public async Task<ActionResult<SprintDto>> GetSprint(int sprintId, CancellationToken ct)
    {
        var s = await teams.GetSprintAsync(sprintId, ct);
        return s is null ? NotFound() : s.Value.Sprint;
    }

    [HttpPost("sync/teams")]
    public Task<SyncResult> SyncTeams(CancellationToken ct) => sync.SyncTeamsAsync(ct);

    [HttpPost("sync/teams/{teamId:int}/sprints")]
    public Task<SyncResult> SyncSprints(int teamId, CancellationToken ct) => sync.SyncSprintsAsync(teamId, ct);

    /// <summary>Fetches the sprint's work items from Azure DevOps (and, optionally, their revision history).</summary>
    [HttpPost("sync/sprints/{sprintId:int}")]
    public Task<SyncResult> SyncSprint(int sprintId, [FromQuery] bool revisions = true, CancellationToken ct = default) =>
        sync.SyncSprintAsync(sprintId, revisions, ct);

    [HttpGet("sync/history")]
    public Task<List<SyncLogDto>> History([FromQuery] int top = 20, CancellationToken ct = default) =>
        syncLog.GetRecentAsync(Math.Clamp(top, 1, 100), ct);
}

[ApiController]
[Route("api/settings")]
public class SettingsController(AdoClient ado, IOptionsMonitor<MonitorOptions> monitor, LogService logs) : ControllerBase
{
    /// <summary>Connection status. The PAT itself is never returned.</summary>
    [HttpGet]
    public object Get() => new
    {
        adoConfigured = ado.Options.IsConfigured,
        organizationUrl = ado.Options.OrganizationUrl,
        project = ado.Options.Project,
        patSet = !string.IsNullOrWhiteSpace(ado.Options.Pat),
        monitor = monitor.CurrentValue,
        logDirectory = logs.Directory
    };

    [HttpPost("test")]
    public async Task<object> Test(CancellationToken ct)
    {
        var t = await ado.GetTeamsAsync(ct);
        return new { ok = true, message = $"Connected. {t.Count} team(s) visible in project '{ado.Options.Project}'." };
    }
}
