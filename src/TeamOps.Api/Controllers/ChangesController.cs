using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using TeamOps.Api.Data;
using TeamOps.Api.Models;
using TeamOps.Api.Options;
using TeamOps.Api.Services;

namespace TeamOps.Api.Controllers;

/// <summary>Change feed of the monitored items (read from the local database only; Azure DevOps is never written).</summary>
[ApiController]
[Route("api/changes")]
public class ChangesController(ChangeRepository changes, IOptionsMonitor<MonitorOptions> opts, ILogger<ChangesController> log) : ControllerBase
{
    [HttpGet]
    public async Task<ChangeFeedDto> Feed([FromQuery] bool unreadOnly = false, [FromQuery] int? rootId = null, [FromQuery] int top = 300, CancellationToken ct = default)
    {
        top = Math.Clamp(top, 1, 1000);
        var rows = await changes.GetFeedAsync(top, unreadOnly, rootId, ct);
        var unread = (await changes.UnreadByRootAsync(ct)).Values.Sum();
        return new ChangeFeedDto(unread, rows.Select(r => new ChangeDto(
            r.ChangeId, r.WorkItemId, r.WorkItemType, r.Title, r.State, r.ChangeType, r.OldValue, r.NewValue,
            r.ChangedBy, r.ChangedDate, r.DetectedOn, r.IsRead, r.RootId, r.RootType, r.RootTitle)).ToList());
    }

    /// <summary>Cheap call for the sidebar badge.</summary>
    [HttpGet("unread-count")]
    public async Task<object> Unread(CancellationToken ct) => new { unread = (await changes.UnreadByRootAsync(ct)).Values.Sum() };

    [HttpPost("read")]
    public async Task<object> MarkRead(ChangeMarkReadRequest req, CancellationToken ct)
    {
        var marked = await changes.MarkReadAsync(req.UpToChangeId, req.RootId, ct);
        log.LogInformation("{Count} change(s) marked as read", marked);
        return new { marked };
    }

    /// <summary>Marks exactly the given entries as read or unread (the row buttons and the "mark all shown" buttons).</summary>
    [HttpPost("set-read")]
    public async Task<object> SetRead(ChangeSetReadRequest req, CancellationToken ct)
    {
        var ids = (req.ChangeIds ?? []).Where(i => i > 0).Distinct().ToList();
        if (ids.Count == 0) throw new AppException(400, "Select at least one change.");
        if (ids.Count > 1000) throw new AppException(400, "At most 1000 changes can be updated at once.");
        var changed = await changes.SetReadAsync(ids, req.IsRead, ct);
        log.LogInformation("{Count} change(s) marked as {State}", changed, req.IsRead ? "read" : "unread");
        return new { changed };
    }

    [HttpGet("status")]
    public async Task<ChangeStatusDto> Status(CancellationToken ct)
    {
        var minutes = AutoRefreshService.EffectiveMinutes(opts.CurrentValue.AutoRefreshMinutes);
        var last = await changes.GetAutoRefreshAsync(ct);
        DateTime? next = minutes > 0 ? (last?.LastRunOn ?? DateTime.UtcNow).AddMinutes(minutes) : null;
        return new ChangeStatusDto(minutes, last?.LastRunOn, last?.Success, last?.Message, next);
    }
}
