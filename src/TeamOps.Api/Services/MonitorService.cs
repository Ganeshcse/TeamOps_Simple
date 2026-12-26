using Microsoft.Extensions.Options;
using TeamOps.Api.Data;
using TeamOps.Api.Models;
using TeamOps.Api.Options;

namespace TeamOps.Api.Services;

/// <summary>
/// Turns synchronised work items + capacity + leaves into the insights and highlights of the monitor screens.
/// Pure calculation on data read through stored procedures; nothing here talks to Azure DevOps.
/// </summary>
public sealed class MonitorService(
    TeamRepository teams, ResourceRepository resources, WorkItemRepository items, PlanService planService, ChangeRepository changes,
    IOptionsMonitor<MonitorOptions> monitorOpts, TimeProvider clock)
{
    private MonitorOptions Opt => monitorOpts.CurrentValue;

    // ------------------------------------------------------------------ helpers
    private bool Is(string value, string[] set) => set.Contains(value, StringComparer.OrdinalIgnoreCase);
    private bool IsDone(WorkItemRow w) => Is(w.State, Opt.DoneStates);
    private bool IsRemoved(WorkItemRow w) => Is(w.State, Opt.RemovedStates);
    private bool IsTask(WorkItemRow w) => Is(w.WorkItemType, Opt.TaskTypes);
    private bool IsContainer(WorkItemRow w) => Is(w.WorkItemType, Opt.ContainerTypes);
    private bool IsStory(WorkItemRow w) => !IsTask(w) && !IsContainer(w);

    private DateTime NowUtc => clock.GetUtcNow().UtcDateTime;
    private static DateOnly LocalDate(DateTime utc) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), TimeZoneInfo.Local));
    private DateOnly Today => LocalDate(NowUtc);

    private static decimal Forecast(WorkItemRow t, bool done)
    {
        var completed = t.CompletedWork ?? 0m;
        var remaining = done ? 0m : t.RemainingWork ?? 0m;
        var total = completed + remaining;
        return total == 0m && t.OriginalEstimate is > 0 && !done ? t.OriginalEstimate.Value : total;
    }

    private static string Fmt(decimal v) => v.ToString("0.#");

    // ------------------------------------------------------------------ sprint monitor
    public async Task<SprintMonitorDto> GetSprintMonitorAsync(int sprintId, string? resourceFilter, CancellationToken ct)
    {
        var sprintInfo = await teams.GetSprintAsync(sprintId, ct) ?? throw new AppException(404, "Sprint not found.");
        var sprint = sprintInfo.Sprint;

        var rows = (await items.GetBySprintAsync(sprintId, ct)).Where(w => !IsRemoved(w)).ToList();
        var capacityRows = await resources.GetCapacityAsync(sprintId, ct);
        var leaves = await resources.GetLeavesBySprintAsync(sprintId, ct);
        var allHolidays = await resources.GetHolidaysAsync(ct);

        // ----- calendar -----
        var today = Today;
        var holidaySet = allHolidays.Select(h => h.Date).ToHashSet();
        var days = SprintCalendar.WorkingDays(sprint.StartDate, sprint.FinishDate, holidaySet);   // Mon-Fri minus public holidays
        var sprintHolidays = SprintCalendar.HolidaysIn(sprint.StartDate, sprint.FinishDate, allHolidays);
        var totalDays = days.Count;
        var elapsed = days.Count(d => d <= today);
        var remainingDays = days.Count(d => d >= today);
        DateOnly? day2 = days.Count >= Opt.PlanningDays && Opt.PlanningDays > 0 ? days[Opt.PlanningDays - 1] : null;
        var remainingShare = totalDays > 0 ? (decimal)remainingDays / totalDays : 1m;
        var sprintOver = sprint.FinishDate is not null && today > sprint.FinishDate;
        var info = new SprintInfoDto(sprint.SprintId, sprint.Name, sprint.TeamName, sprint.StartDate, sprint.FinishDate,
                                     sprint.TimeFrame, totalDays, elapsed, remainingDays, day2, today, sprintHolidays);

        // ----- scope -----
        var byId = rows.ToDictionary(r => r.WorkItemId);
        bool InSprint(WorkItemRow w) => string.Equals(w.IterationPath, sprint.IterationPath, StringComparison.OrdinalIgnoreCase);
        var storyRows = rows.Where(w => IsStory(w) && InSprint(w)).ToList();
        var storyIds = storyRows.Select(s => s.WorkItemId).ToHashSet();
        var taskRows = rows.Where(w => IsTask(w) && (InSprint(w) || (w.ParentId is { } p && storyIds.Contains(p)))).ToList();
        var tasksByParent = taskRows.Where(t => t.ParentId is not null).ToLookup(t => t.ParentId!.Value);

        // ----- resource capacity & task risk -----
        var taskRisk = new Dictionary<int, string>();   // task id -> reason
        var loads = BuildResourceLoads(taskRows, capacityRows, leaves, sprint, totalDays, remainingDays, sprintHolidays.Count, today, taskRisk);

        // ----- tasks -----
        var addedTaskIds = new HashSet<int>();
        var nowUtc = NowUtc;
        var tasks = new List<TaskMonitorDto>();
        foreach (var t in taskRows)
        {
            var done = IsDone(t);
            var addedDate = LocalDate(t.ParentLinkedDate ?? t.CreatedDate);
            var storyKnown = t.ParentId is { } pid && storyIds.Contains(pid);
            var added = storyKnown && day2 is not null && addedDate > day2
                        && (sprint.FinishDate is null || addedDate <= sprint.FinishDate);
            if (added) addedTaskIds.Add(t.WorkItemId);

            var assignedDate = t.AssignedDate ?? t.CreatedDate;
            var newlyAssigned = !done && t.AssignedToName is not null && assignedDate >= nowUtc.AddDays(-Opt.NewAssignmentDays);
            var stale = !done && Is(t.State, Opt.InProgressStates) && t.ChangedDate < nowUtc.AddDays(-Opt.StaleDays);

            var open = !done;
            string? reason = null;
            if (open && t.AssignedToName is null) reason = "Not assigned to anyone";
            else if (taskRisk.TryGetValue(t.WorkItemId, out var r)) reason = r;

            tasks.Add(new TaskMonitorDto(
                t.WorkItemId, t.Title, t.State, t.AssignedToName, t.ParentId,
                t.ParentId is { } pp && byId.TryGetValue(pp, out var parent) ? parent.Title : null,
                t.OriginalEstimate, t.CompletedWork, done ? 0m : t.RemainingWork, t.Priority,
                t.CreatedDate, t.ChangedDate, t.ChangedBy, t.AssignedDate, done, newlyAssigned, stale, added,
                reason is not null, reason));
        }
        var taskById = tasks.ToDictionary(t => t.Id);

        // ----- stories -----
        var stories = new List<StoryMonitorDto>();
        foreach (var s in storyRows)
        {
            var kids = tasksByParent[s.WorkItemId].ToList();
            var done = IsDone(s);
            var openKids = kids.Where(k => !IsDone(k)).ToList();
            var completed = kids.Sum(k => k.CompletedWork ?? 0m);
            var remaining = openKids.Sum(k => k.RemainingWork ?? 0m);
            var original = kids.Sum(k => k.OriginalEstimate ?? Forecast(k, IsDone(k)));
            var forecast = kids.Sum(k => Forecast(k, IsDone(k)));
            var sp = s.StoryPoints;
            decimal? budget = sp is > 0 ? sp * Opt.HoursPerStoryPoint : null;
            decimal? overshoot = budget is not null && kids.Count > 0 && forecast > budget ? forecast - budget : null;

            var storyAdded = kids.Where(k => addedTaskIds.Contains(k.WorkItemId)).Select(k => k.WorkItemId).ToList();
            var entry = s.SprintEntryDate ?? s.CreatedDate;
            var adhoc = day2 is not null && LocalDate(entry) > day2 && (sprint.StartDate is null || today >= sprint.StartDate);

            var flags = new List<string>();
            var risks = new List<string>();

            // (a) not closed as per SP / tasks crossing the SP
            if (!done && ((budget is not null && completed > 0 && completed >= budget) || (kids.Count > 0 && openKids.Count == 0)))
                flags.Add("NotClosedAsPerSP");
            if (sp is > 0 && kids.Count > sp) flags.Add("TasksExceedSP");
            // (b) task effort overshooting the SP budget
            if (overshoot is not null) flags.Add("TaskEffortOvershoot");
            // (c) risk to complete by sprint end
            if (!done)
            {
                var riskyKids = kids.Count(k => taskById.TryGetValue(k.WorkItemId, out var tm) && tm.AtRisk && !tm.IsClosed);
                if (sprintOver) risks.Add("Sprint has ended but the story is still open");
                if (riskyKids > 0) risks.Add($"{riskyKids} task(s) will not fit in the assignee's remaining capacity");
                if (kids.Count == 0 && remainingShare <= Opt.NotStartedRiskRemainingShare && !sprintOver)
                    risks.Add("No tasks defined and the sprint is more than " + Fmt((1 - Opt.NotStartedRiskRemainingShare) * 100) + "% elapsed");
                if (kids.Count > 0 && !Is(s.State, Opt.InProgressStates) && openKids.All(k => (k.CompletedWork ?? 0) == 0)
                    && remainingShare <= Opt.NotStartedRiskRemainingShare && !sprintOver)
                    risks.Add($"Not started with only {Fmt(remainingShare * 100)}% of the sprint left");
                if (risks.Count > 0) flags.Add("AtRisk");
            }
            // (d) tasks added after planning days, (e) adhoc story
            if (storyAdded.Count > 0) flags.Add("TasksAddedMidSprint");
            if (adhoc) flags.Add("AdhocPulledIn");

            byId.TryGetValue(s.ParentId ?? -1, out var feature);
            stories.Add(new StoryMonitorDto(
                s.WorkItemId, s.Title, s.State, s.AssignedToName, sp,
                feature is not null && IsContainer(feature) ? feature.WorkItemId : null,
                feature is not null && IsContainer(feature) ? feature.Title : null,
                kids.Count, openKids.Count, original, completed, remaining, forecast, budget, overshoot,
                s.ChangedDate, s.ChangedBy, s.SprintEntryDate, storyAdded.Count, storyAdded, adhoc, done, flags, risks));
        }

        // ----- optional resource filter (computed on the full data first so story budgets stay correct) -----
        var loadList = loads;
        if (!string.IsNullOrWhiteSpace(resourceFilter))
        {
            bool Match(string? n) => string.Equals(n, resourceFilter, StringComparison.OrdinalIgnoreCase);
            tasks = tasks.Where(t => Match(t.AssignedTo)).ToList();
            var storyWithTask = tasks.Where(t => t.ParentId is not null).Select(t => t.ParentId!.Value).ToHashSet();
            stories = stories.Where(s => Match(s.AssignedTo) || storyWithTask.Contains(s.Id)).ToList();
            loadList = loads.Where(l => Match(l.Name)).ToList();
        }

        stories = stories.OrderByDescending(s => s.Flags.Count).ThenBy(s => s.IsClosed).ThenBy(s => s.Id).ToList();
        tasks = tasks.OrderByDescending(t => t.AtRisk).ThenBy(t => t.IsClosed).ThenByDescending(t => t.ChangedDate).ToList();

        var summary = new SummaryDto(
            stories.Count, stories.Count(s => s.IsClosed),
            stories.Sum(s => s.StoryPoints ?? 0m), stories.Where(s => s.IsClosed).Sum(s => s.StoryPoints ?? 0m),
            tasks.Count, tasks.Count(t => t.IsClosed),
            tasks.Where(t => !t.IsClosed).Sum(t => t.RemainingHours ?? 0m), tasks.Sum(t => t.CompletedHours ?? 0m),
            stories.Count(s => s.Flags.Contains("NotClosedAsPerSP")), stories.Count(s => s.Flags.Contains("TasksExceedSP")),
            stories.Count(s => s.Flags.Contains("TaskEffortOvershoot")), stories.Count(s => s.Flags.Contains("AtRisk")),
            stories.Sum(s => s.TasksAddedMidSprint), stories.Count(s => s.AdhocPulledIn),
            tasks.Count(t => t.AtRisk && !t.IsClosed), tasks.Count(t => t.IsNewlyAssigned), tasks.Count(t => t.IsStale));

        var assumptions = new Dictionary<string, string>
        {
            ["Working days"] = "Monday to Friday between sprint start and finish, minus public holidays (" +
                               (sprintHolidays.Count == 0 ? "none in this sprint" : string.Join(", ", sprintHolidays.Select(h => $"{h.Date:dd MMM} {h.Name}"))) + ")",
            ["Planning window"] = day2 is null ? "n/a (sprint dates unknown)" : $"First {Opt.PlanningDays} working days (up to {day2:yyyy-MM-dd}); later additions are flagged",
            ["Hours per available day"] = $"{Fmt(Opt.HoursPerDay)} (a resource can have its own value on the Resources page)",
            ["Hours per story point"] = Fmt(Opt.HoursPerStoryPoint),
            ["Available days"] = "Days entered for the resource minus public holidays in the sprint. Without an entry: every working day of the sprint",
            ["Total available hours"] = "Available days x hours per day",
            ["Net capacity"] = "Total available hours - adhoc leave hours (all leave in the sprint)",
            ["Capacity left (original)"] = "Net capacity - planned work (sum of the ORIGINAL estimates of the person's tasks)",
            ["Capacity left (re-calculated)"] = "Net capacity - current work (hours done + hours remaining on the person's tasks)",
            ["Time-left capacity"] = "Available days x (working days left / working days in sprint) - upcoming adhoc leave, in hours; compared with open work to flag tasks at risk",
            ["Stale item"] = $"In-progress task not modified for {Opt.StaleDays}+ days",
            ["Newly assigned"] = $"Assigned (or created) within the last {Opt.NewAssignmentDays} days"
        };

        var lastSynced = rows.Select(r => r.SyncedOn).Where(d => d is not null).DefaultIfEmpty(null).Max();
        return new SprintMonitorDto(info, summary, stories, tasks, loadList, lastSynced, assumptions, loads.Select(l => l.Name).ToList());
    }

    private List<ResourceLoadDto> BuildResourceLoads(
        List<WorkItemRow> taskRows, List<CapacityRaw> capacityRows, List<LeaveDto> leaves,
        SprintDto sprint, int totalDays, int remainingDays, int holidayDays, DateOnly today, Dictionary<int, string> taskRisk)
    {
        // team members (registered resources), people with tasks in the sprint, and anybody with leave
        var names = taskRows.Where(t => t.AssignedToName is not null).Select(t => t.AssignedToName!)
            .Concat(capacityRows.Select(c => c.DisplayName))
            .Concat(leaves.Select(l => l.ResourceName))
            .Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(n => n).ToList();

        var fraction = totalDays > 0 ? (decimal)remainingDays / totalDays : 1m;
        var windowStart = sprint.StartDate is { } sd && sd > today ? sd : today;
        var result = new List<ResourceLoadDto>();

        foreach (var name in names)
        {
            var cap = capacityRows.FirstOrDefault(c => string.Equals(c.DisplayName, name, StringComparison.OrdinalIgnoreCase));
            var hoursPerDay = cap?.HoursPerDay ?? Opt.HoursPerDay;

            // days entered for the sprint (or every weekday), minus public holidays that fall in the sprint
            var isDefault = cap?.AvailableDays is null;
            var weekdays = totalDays + holidayDays;
            var entered = cap?.AvailableDays ?? weekdays;
            var effective = Math.Max(0m, entered - holidayDays);

            var myLeaves = leaves.Where(l => string.Equals(l.ResourceName, name, StringComparison.OrdinalIgnoreCase)).ToList();
            var leaveDays = myLeaves.Sum(l => l.Days);
            var upcoming = myLeaves.Where(l => l.LeaveDate >= windowStart).Sum(l => l.Days);

            // whole-sprint view
            var totalHours = effective * hoursPerDay;
            var leaveHours = leaveDays * hoursPerDay;
            var net = Math.Max(0m, totalHours - leaveHours);

            var mine = taskRows.Where(t => string.Equals(t.AssignedToName, name, StringComparison.OrdinalIgnoreCase)).ToList();
            var planned = mine.Sum(t => t.OriginalEstimate ?? Forecast(t, IsDone(t)));     // original estimates
            var current = mine.Sum(t => Forecast(t, IsDone(t)));                           // done + remaining

            // time-based view for the days still ahead (drives the risk flags)
            var remHours = Math.Max(0m, effective * fraction - upcoming) * hoursPerDay;
            var open = mine.Where(t => !IsDone(t)).ToList();
            var work = open.Sum(t => t.RemainingWork ?? 0m);
            var completed = mine.Sum(t => t.CompletedWork ?? 0m);

            // Work the tasks in the order the person would: in-progress first, then priority.
            var running = 0m;
            var atRiskCount = 0;
            foreach (var t in open.OrderByDescending(t => Is(t.State, Opt.InProgressStates)).ThenBy(t => t.Priority ?? 99).ThenBy(t => t.WorkItemId))
            {
                var rem = t.RemainingWork ?? 0m;
                running += rem;
                if (rem > 0 && running > remHours + 0.01m)
                {
                    atRiskCount++;
                    taskRisk[t.WorkItemId] = remainingDays == 0
                        ? "No working days left in the sprint"
                        : $"{name} has {Fmt(remHours)}h capacity left but {Fmt(work)}h open work" +
                          (upcoming > 0 ? $" (incl. {Fmt(upcoming)} day(s) upcoming leave)" : "");
                }
            }

            var load = remHours > 0 ? Math.Round(work / remHours * 100m, 0) : (work > 0 ? 999m : 0m);
            result.Add(new ResourceLoadDto(
                name, hoursPerDay, entered, holidayDays, effective, isDefault, leaveDays, upcoming,
                Math.Round(totalHours, 1), Math.Round(leaveHours, 1), Math.Round(net, 1),
                Math.Round(planned, 1), Math.Round(current, 1), Math.Round(net - planned, 1), Math.Round(net - current, 1),
                Math.Round(remHours, 1), work, completed, open.Count, atRiskCount, work > remHours + 0.01m, Math.Min(load, 999m)));
        }
        return result;
    }

    // ------------------------------------------------------------------ hierarchy tree
    public async Task<TreeResultDto?> GetTreeAsync(int rootId, CancellationToken ct)
    {
        var rows = (await items.GetTreeAsync(rootId, ct)).Where(w => !IsRemoved(w) || w.WorkItemId == rootId).ToList();
        if (rows.Count == 0) return null;

        var monitored = (await items.GetMonitoredAsync(ct)).Select(m => m.WorkItemId).ToHashSet();
        var childrenOf = rows.Where(r => r.ParentId is not null).ToLookup(r => r.ParentId!.Value);
        var ids = rows.Select(r => r.WorkItemId).ToHashSet();

        TreeNodeDto Build(WorkItemRow w, int guard)
        {
            var kids = guard > 12 ? [] : childrenOf[w.WorkItemId].Where(k => ids.Contains(k.WorkItemId))
                .OrderBy(k => k.WorkItemType).ThenBy(k => k.WorkItemId).Select(k => Build(k, guard + 1)).ToList();
            return new TreeNodeDto
            {
                Item = w, IsClosed = IsDone(w), Monitored = monitored.Contains(w.WorkItemId),
                DaysToTarget = w.TargetDate is { } td ? LocalDate(td).DayNumber - Today.DayNumber : null,
                Rollup = Rollup(w, kids.Select(k => k.Rollup)), Children = kids
            };
        }

        var root = Build(rows.First(r => r.WorkItemId == rootId), 0);
        return new TreeResultDto(root, Contributions(rows), rows.Select(r => r.SyncedOn).Max());
    }

    private RollupDto Rollup(WorkItemRow self, IEnumerable<RollupDto> children)
    {
        var done = IsDone(self);
        decimal sp = 0, closedSp = 0, completed = 0, remaining = 0;
        int stories = 0, closedStories = 0, tasks = 0, closedTasks = 0;
        if (IsTask(self))
        {
            tasks = 1; closedTasks = done ? 1 : 0;
            completed = self.CompletedWork ?? 0m;
            remaining = done ? 0m : self.RemainingWork ?? 0m;
        }
        else if (IsStory(self))
        {
            stories = 1; closedStories = done ? 1 : 0;
            sp = self.StoryPoints ?? 0m; closedSp = done ? sp : 0m;
        }

        foreach (var c in children)
        {
            sp += c.StoryPoints; closedSp += c.ClosedStoryPoints; stories += c.StoryCount; closedStories += c.ClosedStoryCount;
            tasks += c.TaskCount; closedTasks += c.ClosedTaskCount; completed += c.CompletedHours; remaining += c.RemainingHours;
        }

        // Epic / Feature that carry their own story points (Effort) but have no pointed stories below: use their own value
        if (IsContainer(self) && sp == 0 && self.StoryPoints is > 0)
        {
            sp = self.StoryPoints.Value;
            closedSp = done ? sp : 0m;
        }

        decimal pct;
        var hours = completed + remaining;
        if (!IsContainer(self) && done) pct = 100m;
        else if (IsContainer(self) && sp > 0) pct = closedSp / sp * 100m;
        else if (IsContainer(self) && stories > 0) pct = (decimal)closedStories / stories * 100m;
        else if (hours > 0) pct = completed / hours * 100m;
        else if (sp > 0) pct = closedSp / sp * 100m;
        else pct = 0m;

        return new RollupDto(sp, closedSp, stories, closedStories, tasks, closedTasks, completed, remaining, Math.Round(pct, 0));
    }

    private List<ContributionDto> Contributions(List<WorkItemRow> rows)
    {
        var map = new Dictionary<string, (int Tasks, int Closed, decimal Done, decimal Left, decimal Sp, decimal ClosedSp)>(StringComparer.OrdinalIgnoreCase);
        foreach (var w in rows)
        {
            var who = w.AssignedToName ?? "Unassigned";
            map.TryGetValue(who, out var c);
            if (IsTask(w))
            {
                var done = IsDone(w);
                c.Tasks++; if (done) c.Closed++;
                c.Done += w.CompletedWork ?? 0m; c.Left += done ? 0m : w.RemainingWork ?? 0m;
            }
            else if (IsStory(w))
            {
                c.Sp += w.StoryPoints ?? 0m; if (IsDone(w)) c.ClosedSp += w.StoryPoints ?? 0m;
            }
            else continue;
            map[who] = c;
        }
        return map.Select(kv => new ContributionDto(kv.Key, kv.Value.Tasks, kv.Value.Closed, kv.Value.Done, kv.Value.Left, kv.Value.Sp, kv.Value.ClosedSp))
                  .OrderByDescending(c => c.CompletedHours).ThenBy(c => c.Person).ToList();
    }

    // ------------------------------------------------------------------ monitored items
    public async Task<List<MonitoredItemDto>> GetMonitoredAsync(CancellationToken ct)
    {
        var refs = await items.GetMonitoredAsync(ct);
        if (refs.Count == 0) return [];
        var roots = (await items.GetByIdsAsync(refs.Select(r => r.WorkItemId), ct)).ToDictionary(r => r.WorkItemId);
        var unread = await changes.UnreadByRootAsync(ct);
        var monitoredIds = refs.Select(r => r.WorkItemId).ToHashSet();
        var known = roots.ToDictionary(k => k.Key, k => k.Value);   // roots plus every parent found below
        var tried = new HashSet<int>(known.Keys);
        var pending = known.Values.Where(w => w.ParentId is not null).Select(w => w.ParentId!.Value).Where(tried.Add).ToList();
        for (var depth = 0; depth < 8 && pending.Count > 0; depth++)
        {
            var rows = await items.GetByIdsAsync(pending, ct);
            foreach (var r in rows) known[r.WorkItemId] = r;
            pending = rows.Where(r => r.ParentId is not null).Select(r => r.ParentId!.Value).Where(tried.Add).ToList();
        }
        List<AncestorDto> AncestorsOf(WorkItemRow w)
        {
            var list = new List<AncestorDto>();
            var next = w.ParentId;
            while (next is { } id && list.Count < 8)
            {
                if (known.TryGetValue(id, out var p))
                {
                    list.Add(new AncestorDto(id, p.WorkItemType, p.Title, p.State, true, monitoredIds.Contains(id)));
                    next = p.ParentId;
                }
                else { list.Add(new AncestorDto(id, null, null, null, false, monitoredIds.Contains(id))); break; }
            }
            return list;
        }
        var now = NowUtc;
        var result = new List<MonitoredItemDto>();

        foreach (var m in refs)
        {
            if (!roots.TryGetValue(m.WorkItemId, out var root)) continue;
            var tree = (await items.GetTreeAsync(m.WorkItemId, ct)).Where(w => w.WorkItemId == m.WorkItemId || !IsRemoved(w)).ToList();
            if (tree.Count == 0) tree.Add(root);   // never empty: even a removed item is listed
            var childrenOf = tree.Where(r => r.ParentId is not null).ToLookup(r => r.ParentId!.Value);
            RollupDto Roll(WorkItemRow w, int g) => Rollup(w, g > 12 ? [] : childrenOf[w.WorkItemId].Select(k => Roll(k, g + 1)));

            var descendants = tree.Where(w => w.WorkItemId != m.WorkItemId).ToList();
            var lastChange = tree.Max(w => w.ChangedDate);
            result.Add(new MonitoredItemDto(
                root, m.Note, m.AddedOn, Roll(root, 0), descendants.Count,
                descendants.Count(d => d.CreatedDate >= now.AddDays(-7)),
                descendants.Count(d => IsTask(d) && !IsDone(d) && d.AssignedToName is not null
                                       && (d.AssignedDate ?? d.CreatedDate) >= now.AddDays(-Opt.NewAssignmentDays)),
                root.TargetDate is { } td ? LocalDate(td).DayNumber - Today.DayNumber : null,
                (int)(now - lastChange).TotalDays, IsDone(root) || IsRemoved(root),
                await planService.SummarizeAsync(m.WorkItemId, ct),
                unread.GetValueOrDefault(m.WorkItemId), AncestorsOf(root)));
        }
        return result.OrderBy(r => r.IsClosed).ThenBy(r => r.DaysToTarget ?? int.MaxValue).ToList();
    }

    // ------------------------------------------------------------------ velocity
    public async Task<VelocityDto> GetVelocityAsync(int teamId, int sprintCount, CancellationToken ct)
    {
        var all = await teams.GetSprintsAsync(teamId, ct);
        var today = Today;
        var started = all.Where(s => s.StartDate is not null && s.StartDate <= today)
                         .OrderByDescending(s => s.StartDate).Take(Math.Clamp(sprintCount, 1, 20)).OrderBy(s => s.StartDate).ToList();

        var points = new List<VelocityPointDto>();
        foreach (var s in started)
        {
            var stories = (await items.GetBySprintAsync(s.SprintId, ct))
                .Where(w => IsStory(w) && !IsRemoved(w) && string.Equals(w.IterationPath, s.IterationPath, StringComparison.OrdinalIgnoreCase)).ToList();
            points.Add(new VelocityPointDto(s.SprintId, s.Name, s.StartDate, s.FinishDate,
                stories.Sum(w => w.StoryPoints ?? 0m), stories.Where(IsDone).Sum(w => w.StoryPoints ?? 0m),
                stories.Count, stories.Count(IsDone)));
        }

        var finished = points.Where(p => p.Finish is { } f && f < today && p.StoryCount > 0).ToList();
        var avg = finished.Count > 0 ? Math.Round(finished.Average(p => p.CompletedPoints), 1) : 0m;
        var last3 = finished.TakeLast(3).ToList();
        var avg3 = last3.Count > 0 ? Math.Round(last3.Average(p => p.CompletedPoints), 1) : 0m;
        return new VelocityDto(points, avg, avg3);
    }
}
