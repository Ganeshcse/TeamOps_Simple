using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using TeamOps.Api.Data;
using TeamOps.Api.Models;
using TeamOps.Api.Options;
using TeamOps.Api.Services;

namespace TeamOps.Api.Controllers;

[ApiController]
[Route("api")]
public class ResourcesController(
    ResourceRepository repo, TeamRepository teams, ExcelService excel, DirectoryService directory,
    IOptionsMonitor<MonitorOptions> monitorOpts, ILogger<ResourcesController> log) : ControllerBase
{
    // ---------- resources ----------
    /// <summary>Resources of a team (teamId given) or all resources.</summary>
    [HttpGet("resources")]
    public Task<List<ResourceDto>> GetAll([FromQuery] int? teamId, CancellationToken ct) =>
        teamId is null ? repo.GetAllAsync(ct) : repo.GetByTeamAsync(teamId.Value, ct);

    /// <summary>Resources that are not a member of any team.</summary>
    [HttpGet("resources/unassigned")]
    public Task<List<ResourceDto>> Unassigned(CancellationToken ct) => repo.GetUnassignedAsync(ct);

    /// <summary>Creates the resource and adds it to the team (TeamId). An existing name is re-used.</summary>
    [HttpPost("resources")]
    public async Task<ResourceDto> Add(ResourceWriteRequest req, CancellationToken ct)
    {
        var name = Name(req.DisplayName);
        var hours = Hours(req.HoursPerDay);
        if (req.TeamId is { } t) _ = await teams.GetTeamAsync(t, ct) ?? throw new AppException(404, "Team not found.");
        var r = await repo.AddAsync(name, req.UniqueName?.Trim(), req.TeamId, hours, ct);
        log.LogInformation("Resource {Name} added (team {TeamId})", name, req.TeamId);
        return r;
    }

    [HttpPut("resources/{id:int}")]
    public async Task<IActionResult> Update(int id, ResourceWriteRequest req, CancellationToken ct) =>
        await repo.UpdateAsync(id, req with { DisplayName = Name(req.DisplayName), HoursPerDay = Hours(req.HoursPerDay) }, ct) ? NoContent() : NotFound();

    [HttpDelete("resources/{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
    {
        var ok = await repo.DeleteAsync(id, ct);
        if (ok) log.LogInformation("Resource {Id} deleted (capacity and leaves removed)", id);
        return ok ? NoContent() : NotFound();
    }

    [HttpPost("teams/{teamId:int}/resources/{resourceId:int}")]
    public async Task<IActionResult> AddToTeam(int teamId, int resourceId, CancellationToken ct)
    {
        await repo.AddToTeamAsync(resourceId, teamId, ct);
        return NoContent();
    }

    [HttpDelete("teams/{teamId:int}/resources/{resourceId:int}")]
    public async Task<IActionResult> RemoveFromTeam(int teamId, int resourceId, CancellationToken ct) =>
        await repo.RemoveFromTeamAsync(resourceId, teamId, ct) ? NoContent() : NotFound();

    /// <summary>Assignees found in the synced sprint items that are not members of the sprint's team yet.</summary>
    [HttpGet("sprints/{sprintId:int}/unregistered-assignees")]
    public Task<List<UnregisteredAssignee>> Unregistered(int sprintId, CancellationToken ct) =>
        repo.GetUnregisteredAssigneesAsync(sprintId, ct);

    // ---------- name verification against Azure DevOps ----------
    /// <summary>Is the typed name the exact name Azure DevOps uses? If not, which names look like it?</summary>
    [HttpGet("resources/lookup")]
    public Task<NameCheckDto> Lookup([FromQuery] string name, [FromQuery] int? teamId, CancellationToken ct) =>
        string.IsNullOrWhiteSpace(name) ? throw new AppException(400, "Name is required.") : directory.CheckAsync(name, teamId, ct);

    /// <summary>Verification status of every member of the team.</summary>
    [HttpGet("teams/{teamId:int}/resources/verify")]
    public Task<List<ResourceVerificationDto>> Verify(int teamId, [FromQuery] bool allTeams = false, CancellationToken ct = default) =>
        directory.VerifyTeamAsync(teamId, allTeams, ct);

    // ---------- public holidays ----------
    [HttpGet("holidays")]
    public Task<List<HolidayDto>> Holidays(CancellationToken ct) => repo.GetHolidaysAsync(ct);

    [HttpPost("holidays")]
    public async Task<IActionResult> AddHoliday(HolidayWriteRequest req, CancellationToken ct)
    {
        var name = req.Name?.Trim();
        if (string.IsNullOrEmpty(name)) throw new AppException(400, "Holiday name is required.");
        if (name.Length > 200) throw new AppException(400, "Holiday name is too long (max 200).");
        await repo.UpsertHolidayAsync(new HolidayDto(req.Date, name), ct);
        log.LogInformation("Public holiday {Date} '{Name}' saved", req.Date, name);
        return NoContent();
    }

    [HttpDelete("holidays/{date}")]
    public async Task<IActionResult> DeleteHoliday(DateOnly date, CancellationToken ct) =>
        await repo.DeleteHolidayAsync(date, ct) ? NoContent() : NotFound();

    // ---------- capacity (available days per resource per sprint) ----------
    /// <summary>Team members with the days entered for the sprint, the holiday deduction and the resulting hours.</summary>
    [HttpGet("sprints/{sprintId:int}/capacity")]
    public async Task<CapacityViewDto> GetCapacity(int sprintId, CancellationToken ct)
    {
        var sprint = await EnsureSprint(sprintId, ct);
        var all = await repo.GetHolidaysAsync(ct);
        var inSprint = SprintCalendar.HolidaysIn(sprint.StartDate, sprint.FinishDate, all);
        var weekdays = SprintCalendar.Weekdays(sprint.StartDate, sprint.FinishDate).Count;
        var defaultHours = monitorOpts.CurrentValue.HoursPerDay;

        var rows = (await repo.GetCapacityAsync(sprintId, ct)).Select(c =>
        {
            var entered = c.AvailableDays;
            var effective = Math.Max(0m, (entered ?? weekdays) - inSprint.Count);
            return new CapacityRowDto(c.ResourceId, c.DisplayName, c.HoursPerDay, entered, effective, inSprint.Count,
                Math.Round(effective * (c.HoursPerDay ?? defaultHours), 1), c.Source, c.UpdatedOn);
        }).ToList();

        return new CapacityViewDto(weekdays, weekdays - inSprint.Count, defaultHours, inSprint, rows);
    }

    [HttpPut("sprints/{sprintId:int}/capacity")]
    public async Task<IActionResult> SetCapacity(int sprintId, CapacitySetRequest req, CancellationToken ct)
    {
        if (req.AvailableDays is < 0 or > 60) throw new AppException(400, "Available days must be between 0 and 60.");
        await EnsureSprint(sprintId, ct);
        await repo.SetCapacityAsync(sprintId, req.ResourceId, req.AvailableDays, ct);
        return NoContent();
    }

    [HttpDelete("sprints/{sprintId:int}/capacity/{resourceId:int}")]
    public async Task<IActionResult> DeleteCapacity(int sprintId, int resourceId, CancellationToken ct)
    {
        await repo.DeleteCapacityAsync(sprintId, resourceId, ct);
        return NoContent();
    }

    [HttpPost("sprints/{sprintId:int}/capacity/import")]
    [RequestSizeLimit(ExcelService.MaxBytes)]
    public async Task<CapacityImportResult> Import(int sprintId, IFormFile file, CancellationToken ct)
    {
        await EnsureSprint(sprintId, ct);
        if (file is null || file.Length == 0) throw new AppException(400, "Choose an .xlsx file to upload.");
        if (file.Length > ExcelService.MaxBytes) throw new AppException(400, "The file is larger than 2 MB.");
        if (!Path.GetExtension(file.FileName).Equals(".xlsx", StringComparison.OrdinalIgnoreCase))
            throw new AppException(400, "Only .xlsx workbooks are supported.");

        await using var stream = file.OpenReadStream();
        var (rows, warnings, read) = excel.ParseCapacity(stream);
        var (upserted, created) = rows.Count == 0 ? (0, 0) : await repo.BulkCapacityAsync(sprintId, rows, ct);
        log.LogInformation("Capacity import for sprint {SprintId}: {Read} row(s) read, {Upserted} saved, {Created} resource(s) created, {Warnings} warning(s)",
            sprintId, read, upserted, created, warnings.Count);
        return new CapacityImportResult(read, upserted, created, warnings);
    }

    [HttpGet("capacity/template")]
    public FileContentResult Template() =>
        File(excel.BuildTemplate(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "capacity-template.xlsx");

    // ---------- adhoc leaves ----------
    [HttpGet("sprints/{sprintId:int}/leaves")]
    public Task<List<LeaveDto>> GetLeaves(int sprintId, CancellationToken ct) => repo.GetLeavesBySprintAsync(sprintId, ct);

    [HttpGet("resources/{resourceId:int}/leaves")]
    public Task<List<LeaveDto>> GetLeavesOfResource(int resourceId, CancellationToken ct) => repo.GetLeavesByResourceAsync(resourceId, ct);

    [HttpPost("leaves")]
    public async Task<object> AddLeave(LeaveCreateRequest req, CancellationToken ct)
    {
        if (req.Days is <= 0 or > 1) throw new AppException(400, "Days must be 0.5 or 1 (a single calendar day).");
        var sprint = await EnsureSprint(req.SprintId, ct);
        if (sprint.StartDate is { } s && sprint.FinishDate is { } f && (req.LeaveDate < s || req.LeaveDate > f))
            throw new AppException(400, $"Leave date must be inside the sprint ({s:yyyy-MM-dd} to {f:yyyy-MM-dd}).");
        var id = await repo.AddLeaveAsync(req, ct);
        log.LogInformation("Adhoc leave {LeaveId} added for resource {ResourceId} on {Date}", id, req.ResourceId, req.LeaveDate);
        return new { leaveId = id };
    }

    [HttpDelete("leaves/{leaveId:int}")]
    public async Task<IActionResult> DeleteLeave(int leaveId, CancellationToken ct) =>
        await repo.DeleteLeaveAsync(leaveId, ct) ? NoContent() : NotFound();

    // ---------- helpers ----------
    private async Task<SprintDto> EnsureSprint(int sprintId, CancellationToken ct) =>
        (await teams.GetSprintAsync(sprintId, ct))?.Sprint ?? throw new AppException(404, "Sprint not found.");

    private static string Name(string? n)
    {
        var name = n?.Trim();
        if (string.IsNullOrEmpty(name)) throw new AppException(400, "Name is required.");
        if (name.Length > 200) throw new AppException(400, "Name is too long (max 200).");
        return name;
    }

    private static decimal? Hours(decimal? h) =>
        h is null ? null : h is > 0 and <= 24 ? Math.Round(h.Value, 2) : throw new AppException(400, "Hours per day must be between 0 and 24.");
}
