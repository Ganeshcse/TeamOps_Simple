using Microsoft.Extensions.Options;
using TeamOps.Api.Data;
using TeamOps.Api.Models;
using TeamOps.Api.Options;

namespace TeamOps.Api.Services;

/// <summary>Copies teams, sprints and work items from Azure DevOps into the local SQL Server database.</summary>
public sealed class SyncService(
    AdoClient ado, TeamRepository teams, WorkItemRepository items, WorkItemLinkRepository links, SyncLogRepository syncLog,
    ChangeRepository changes,
    IOptionsMonitor<MonitorOptions> monitorOpts, ILogger<SyncService> log)
{
    private MonitorOptions Mon => monitorOpts.CurrentValue;

    private async Task<SyncResult> RunAsync(string kind, string target, Func<Task<(int Count, string Message)>> work, CancellationToken ct)
    {
        var logId = await syncLog.StartAsync(kind, target, CancellationToken.None);
        log.LogInformation("Sync {Kind} started for {Target}", kind, target);
        try
        {
            var (count, message) = await work();
            await syncLog.FinishAsync(logId, "Succeeded", count, message, CancellationToken.None);
            log.LogInformation("Sync {Kind} finished for {Target}: {Message}", kind, target, message);
            return new SyncResult(kind, target, count, message);
        }
        catch (Exception ex)
        {
            await syncLog.FinishAsync(logId, "Failed", null, ex.Message, CancellationToken.None);
            log.LogError(ex, "Sync {Kind} failed for {Target}", kind, target);
            throw;
        }
    }

    // ---------------- teams & sprints ----------------
    public Task<SyncResult> SyncTeamsAsync(CancellationToken ct) => RunAsync("Teams", ado.Options.Project, async () =>
    {
        var adoTeams = await ado.GetTeamsAsync(ct);
        foreach (var t in adoTeams) await teams.UpsertTeamAsync(t.Id, t.Name, ado.Options.Project, ct);
        return (adoTeams.Count, $"{adoTeams.Count} team(s) synchronised.");
    }, ct);

    public async Task<SyncResult> SyncSprintsAsync(int teamId, CancellationToken ct)
    {
        var team = await teams.GetTeamAsync(teamId, ct) ?? throw new AppException(404, "Team not found.");
        return await RunAsync("Sprints", team.Team.Name, async () =>
        {
            var areas = await ado.GetTeamAreasAsync(team.Team.AdoTeamId, ct);
            await teams.SetAreaPathsAsync(teamId, areas, ct);
            var iterations = await ado.GetIterationsAsync(team.Team.AdoTeamId, ct);
            foreach (var it in iterations)
                await teams.UpsertSprintAsync(teamId, it.Id, it.Name, it.Path, it.Start, it.Finish, it.TimeFrame, ct);
            return (iterations.Count, $"{iterations.Count} sprint(s) and {areas.Count} area path(s) synchronised for '{team.Team.Name}'.");
        }, ct);
    }

    // ---------------- sprint work items ----------------
    public async Task<SyncResult> SyncSprintAsync(int sprintId, bool includeRevisions, CancellationToken ct)
    {
        var sprint = await teams.GetSprintAsync(sprintId, ct) ?? throw new AppException(404, "Sprint not found.");
        return await RunAsync("Sprint", $"{sprint.Sprint.TeamName} / {sprint.Sprint.Name}", async () =>
        {
            // 1. everything in the sprint's iteration that belongs to the team's areas
            var wiql = "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project " +
                       $"AND [System.IterationPath] = '{AdoClient.WiqlQuote(sprint.Sprint.IterationPath)}'";
            if (sprint.Areas.Count > 0)
            {
                var clauses = sprint.Areas.Select(a =>
                    $"[System.AreaPath] {(a.IncludeChildren ? "UNDER" : "=")} '{AdoClient.WiqlQuote(a.AreaPath)}'");
                wiql += $" AND ({string.Join(" OR ", clauses)})";
            }
            wiql += " AND [System.State] <> 'Removed'";

            var ids = await ado.QueryIdsAsync(wiql, ct);
            var all = new Dictionary<int, WorkItemRow>();
            foreach (var w in await ado.GetWorkItemsAsync(ids, ct)) all[w.WorkItemId] = w;

            // 2. child tasks of the sprint's stories that live in another iteration
            var storyIds = all.Values.Where(IsStoryLevel).Select(w => w.WorkItemId).ToList();
            var missingChildren = (await ado.GetChildIdsAsync(storyIds, ct)).Where(id => !all.ContainsKey(id)).ToList();
            foreach (var w in await ado.GetWorkItemsAsync(missingChildren, ct)) all[w.WorkItemId] = w;

            // 3. two levels of parents (task -> story -> feature) so the UI can show the feature of each story
            for (var level = 0; level < 2; level++)
            {
                var parents = all.Values.Where(w => w.ParentId is not null).Select(w => w.ParentId!.Value)
                                 .Where(p => !all.ContainsKey(p)).Distinct().ToList();
                if (parents.Count == 0) break;
                foreach (var w in await ado.GetWorkItemsAsync(parents, ct)) all[w.WorkItemId] = w;
            }

            await items.UpsertAsync(all.Values, ct);

            // 4. revision history -> when was an item pulled into the sprint / assigned / linked to its parent
            var revisionCount = 0;
            if (includeRevisions)
            {
                var needing = await items.GetNeedingRevisionsAsync(sprintId, ct);
                revisionCount = await SyncRevisionsAsync(needing, ct);
            }

            return (all.Count, $"{all.Count} work item(s) synchronised; revision history read for {revisionCount} item(s).");
        }, ct);
    }

    private async Task<int> SyncRevisionsAsync(List<int> ids, CancellationToken ct)
    {
        var done = 0;
        await Parallel.ForEachAsync(ids, new ParallelOptions { MaxDegreeOfParallelism = 6, CancellationToken = ct }, async (id, token) =>
        {
            try
            {
                var revs = await ado.GetRevisionsAsync(id, token);
                if (revs.Count == 0) return;
                revs = revs.OrderBy(r => r.ChangedDate).ToList();
                await items.SetRevisionInfoAsync(id,
                    TrailingRunStart(revs, r => r.IterationPath),
                    TrailingRunStart(revs, r => r.AssignedTo),
                    TrailingRunStart(revs, r => r.Parent), token);
                Interlocked.Increment(ref done);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogWarning(ex, "Could not read revisions of work item {Id}", id);
            }
        });
        return done;
    }

    /// <summary>The date from which the field has had its current value without interruption.</summary>
    internal static DateTime? TrailingRunStart(IReadOnlyList<AdoRevision> revs, Func<AdoRevision, string?> field)
    {
        if (revs.Count == 0) return null;
        var current = field(revs[^1]);
        var start = revs[^1].ChangedDate;
        for (var i = revs.Count - 2; i >= 0; i--)
        {
            if (!string.Equals(field(revs[i]), current, StringComparison.OrdinalIgnoreCase)) break;
            start = revs[i].ChangedDate;
        }
        return start;
    }

    private bool IsStoryLevel(WorkItemRow w) =>
        !Mon.TaskTypes.Contains(w.WorkItemType, StringComparer.OrdinalIgnoreCase) &&
        !Mon.ContainerTypes.Contains(w.WorkItemType, StringComparer.OrdinalIgnoreCase);

    // ---------------- hierarchy of a single item ----------------
    public Task<SyncResult> SyncHierarchyAsync(int rootId, CancellationToken ct) => RunAsync("Hierarchy", $"#{rootId}", async () =>
    {
        var rootRows = await ado.GetWorkItemsAsync([rootId], ct);
        if (rootRows.Count == 0) throw new AppException(404, $"Work item {rootId} was not found in Azure DevOps.");

        var descendants = await ado.GetDescendantIdsAsync(rootId, ct);
        var all = rootRows.Concat(await ado.GetWorkItemsAsync(descendants.Where(d => d != rootId), ct)).ToList();
        await items.UpsertAsync(all, ct);
        await AttachCommentTextAsync(all.Select(w => w.WorkItemId), ct);
        return (all.Count, $"{all.Count} work item(s) fetched (root + {all.Count - 1} descendant(s)).");
    }, ct);


    /// <summary>
    /// For "Updated" changes (the item changed but no tracked field did) reads the revisions saved since the previous fetch and
    /// stores the discussion text (-> a Comment entry) or the names of the other fields that changed, so the Changes page can show them. Best effort: a failure here never fails the refresh.
    /// </summary>
    private async Task AttachCommentTextAsync(IEnumerable<int> ids, CancellationToken ct)
    {
        List<PendingUpdate> pending;
        try { pending = (await changes.GetPendingUpdatesAsync(ids, ct)).Take(40).ToList(); }
        catch (Exception ex) when (ex is not OperationCanceledException) { log.LogWarning(ex, "Could not read pending updates"); return; }

        var failures = 0;
        foreach (var p in pending)
        {
            ct.ThrowIfCancellationRequested();
            try
            {
                var summary = UpdateDetail.Summarize(await ado.GetRevisionSnapshotsAsync(p.WorkItemId, ct), p.PreviousChangedDate);
                // a comment becomes a "Comment" entry; other edits stay an "Update" naming the fields ('' = nothing more known)
                await changes.SetDetailAsync(p.ChangeId, summary.Text, summary.By, summary.IsComment, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // leave it pending; try again at the next refresh. Stop early when Azure DevOps keeps refusing.
                log.LogWarning("Could not read the revisions of work item {Id}: {Message}", p.WorkItemId, ex.Message);
                if (++failures >= 2) break;
            }
        }
    }

    /// <summary>
    /// Re-fetches every monitored item and its children (read-only toward Azure DevOps). A failing item does not stop the others.
    /// The upsert records what changed; NewChanges is the growth of the unread count.
    /// </summary>
    public async Task<MonitorRefreshResult> RefreshAllMonitoredAsync(CancellationToken ct)
    {
        var refs = await items.GetMonitoredAsync(ct);
        var before = (await changes.UnreadByRootAsync(ct)).Values.Sum();
        int total = 0, failed = 0;
        Exception? first = null;
        foreach (var m in refs)
        {
            ct.ThrowIfCancellationRequested();
            try { total += (await SyncHierarchyAsync(m.WorkItemId, ct)).ItemCount; }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                failed++;
                first ??= ex;
            }
        }
        if (refs.Count > 0 && failed == refs.Count) throw first!;   // nothing worked: surface the real error

        await changes.PurgeAsync(Mon.ChangeRetentionDays, CancellationToken.None);
        var after = (await changes.UnreadByRootAsync(ct)).Values.Sum();
        return new MonitorRefreshResult(refs.Count, total, failed, Math.Max(0, after - before));
    }
    // ---------------- refresh selected items ----------------
    public Task<SyncResult> RefreshItemsAsync(IReadOnlyCollection<int> ids, CancellationToken ct) => RunAsync("Refresh", $"{ids.Count} item(s)", async () =>
    {
        var rows = await ado.GetWorkItemsAsync(ids, ct);
        await items.UpsertAsync(rows, ct);
        return (rows.Count, $"{rows.Count} item(s) refreshed.");
    }, ct);

    // ---------------- linked items ----------------
    private const int MaxLinkedItems = 500;

    /// <summary>Live list of the links of an item (nothing is stored), so the user can choose what to fetch.</summary>
    public async Task<List<LinkCandidateDto>> GetAvailableLinksAsync(int id, CancellationToken ct)
    {
        var relations = await ado.GetRelationsAsync(id, ct);
        var rows = (await ado.GetWorkItemsAsync(relations.Select(r => r.TargetId), ct)).ToDictionary(w => w.WorkItemId);
        var stored = (await links.GetBySourceAsync(id, ct)).Select(l => (l.Item.WorkItemId, l.LinkType)).ToHashSet();

        return relations
            .Select(r =>
            {
                rows.TryGetValue(r.TargetId, out var w);
                return new LinkCandidateDto(r.TargetId, r.Rel, r.Label, w?.Title, w?.WorkItemType, w?.State, w?.AssignedToName,
                    r.Rel == "System.LinkTypes.Hierarchy-Forward", stored.Contains((r.TargetId, r.Rel)), w is not null);
            })
            .OrderBy(c => c.Label).ThenBy(c => c.TargetId).ToList();
    }

    /// <summary>Fetches the chosen linked items (and, optionally, all their descendants) and remembers the links locally.</summary>
    public async Task<LinkFetchResult> FetchLinksAsync(int id, LinkFetchRequest req, CancellationToken ct)
    {
        if (req.Items is null || req.Items.Count == 0) throw new AppException(400, "Select at least one linked item to fetch.");
        if (req.Items.Count > 200) throw new AppException(400, "Select at most 200 linked items at a time.");

        LinkFetchResult? result = null;
        await RunAsync("Links", $"#{id}", async () =>
        {
            // only links that really exist on the item can be stored
            var live = (await ado.GetRelationsAsync(id, ct)).Select(r => (r.TargetId, r.Rel)).ToHashSet();
            var chosen = req.Items.Select(i => (i.TargetId, i.LinkType)).Distinct().Where(live.Contains).ToList();
            if (chosen.Count == 0) throw new AppException(400, "None of the selected links exist on this work item in Azure DevOps.");

            var ids = new HashSet<int>(chosen.Select(c => c.TargetId));
            if (req.WithChildren)
                foreach (var t in chosen.Select(c => c.TargetId).Distinct())
                {
                    foreach (var d in await ado.GetDescendantIdsAsync(t, ct)) ids.Add(d);
                    if (ids.Count > MaxLinkedItems)
                        throw new AppException(400, $"The selection has more than {MaxLinkedItems} items including children. Select fewer items.");
                }

            var rows = await ado.GetWorkItemsAsync(ids, ct);
            await items.UpsertAsync(rows, ct);
            var present = rows.Select(r => r.WorkItemId).ToHashSet();
            var toSave = chosen.Where(c => present.Contains(c.TargetId)).ToList();
            await links.SaveAsync(id, toSave, ct);

            var msg = $"{toSave.Count} link(s) saved, {rows.Count} work item(s) fetched" +
                      (req.WithChildren ? " (including children)." : ".");
            result = new LinkFetchResult(toSave.Count, rows.Count, msg);
            return (rows.Count, msg);
        }, ct);
        return result!;
    }
}
