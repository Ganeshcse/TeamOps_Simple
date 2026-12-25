using Microsoft.Extensions.Options;
using TeamOps.Api.Data;
using TeamOps.Api.Models;
using TeamOps.Api.Options;

namespace TeamOps.Api.Services;

/// <summary>
/// Plans how an Epic / Feature / Story can be completed by a target date.
/// Everything is calculated from the local database; the plan itself is stored locally and is NEVER written to Azure DevOps.
///
/// Capacity model: for each working day (Mon-Fri minus public holidays) a person gives
///   hours per day x sprint factor x allocation % ,  reduced by adhoc leave on that date.
/// The sprint factor is (days entered for the sprint - holidays) / (working days of the sprint), capped at 1; it is 1 when nothing is entered.
/// The projected completion is the first day on which the cumulated capacity of the plan covers the remaining effort.
/// </summary>
public sealed class PlanService(
    PlanRepository plans, ResourceRepository resources, TeamRepository teams, WorkItemRepository items,
    IOptionsMonitor<MonitorOptions> monitorOpts, TimeProvider clock, ILogger<PlanService> log)
{
    private const int HorizonDays = 366;
    private const int MaxColumns = 12;
    private const int MaxMembers = 50;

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
    private static string Fmt(decimal v) => v.ToString("0.#");

    /// <summary>Hours still to do on an open task: remaining work, else original estimate minus done.</summary>
    private static decimal TaskRemaining(WorkItemRow t, out bool unestimated)
    {
        unestimated = t.RemainingWork is null && t.OriginalEstimate is null;
        return t.RemainingWork ?? Math.Max(0m, (t.OriginalEstimate ?? 0m) - (t.CompletedWork ?? 0m));
    }

    private static decimal Forecast(WorkItemRow t, bool done) => EffortMath.Forecast(t, done);

    // ------------------------------------------------------------------ stored plan
    public async Task<PlanStoredDto> GetAsync(int id, CancellationToken ct)
    {
        var (header, members) = await plans.GetAsync(id, ct);
        return header is null
            ? new PlanStoredDto(false, new PlanInput(null, null, null, Opt.DefaultAllocationPct, []), null)
            : new PlanStoredDto(true, new PlanInput(header.TeamId, header.TargetDate, header.StartDate, header.DefaultAllocationPct, members), header.UpdatedOn);
    }

    private async Task EnsureItemExistsAsync(int id, CancellationToken ct)
    {
        if (id <= 0) throw new AppException(400, "Work item id must be a positive number.");
        if ((await items.GetByIdsAsync([id], ct)).Count == 0)
            throw new AppException(404, $"Work item {id} is not in the local database. Fetch it first (Work Items page).");
    }

    public async Task SaveAsync(int id, PlanInput input, CancellationToken ct)
    {
        Validate(input);
        await EnsureItemExistsAsync(id, ct);
        if (input.TeamId is { } tid && await teams.GetTeamAsync(tid, ct) is null) throw new AppException(400, "The selected team does not exist.");
        if (input.Resources.Count > 0)
        {
            var found = (await resources.GetByIdsAsync(input.Resources.Select(r => r.ResourceId), ct)).Select(r => r.ResourceId).ToHashSet();
            var missing = input.Resources.Where(r => !found.Contains(r.ResourceId)).Select(r => r.ResourceId).ToList();
            if (missing.Count > 0) throw new AppException(400, $"Unknown resource id(s): {string.Join(", ", missing)}.");
        }
        await plans.SaveAsync(id, input, ct);
        log.LogInformation("Plan for work item {Id} saved: target {Target}, {Count} resource(s)", id, input.TargetDate, input.Resources.Count);
    }

    public async Task SetTargetAsync(int id, PlanTargetRequest req, CancellationToken ct)
    {
        await EnsureItemExistsAsync(id, ct);
        if (req.TargetDate is { } d && (d.Year < 2000 || d.Year > 2100)) throw new AppException(400, "The target date is out of range.");
        await plans.SetTargetAsync(id, req.TargetDate, req.TeamId, ct);
        log.LogInformation("Target date of work item {Id} set to {Target}", id, req.TargetDate);
    }

    public async Task<bool> DeleteAsync(int id, CancellationToken ct) => await plans.DeleteAsync(id, ct);

    private static void Validate(PlanInput input)
    {
        if (input.DefaultAllocationPct is <= 0 or > 100) throw new AppException(400, "The default allocation must be above 0 and at most 100 %.");
        if (input.Resources is null) throw new AppException(400, "Resources are required (use an empty list for none).");
        if (input.Resources.Count > MaxMembers) throw new AppException(400, $"A plan can have at most {MaxMembers} resources.");
        if (input.Resources.Any(r => r.AllocationPct is <= 0 or > 100)) throw new AppException(400, "Every allocation must be above 0 and at most 100 %.");
        if (input.Resources.GroupBy(r => r.ResourceId).Any(g => g.Count() > 1)) throw new AppException(400, "A resource can be added to a plan only once.");
        if (input.TargetDate is { } t && (t.Year < 2000 || t.Year > 2100)) throw new AppException(400, "The target date is out of range.");
        if (input.TargetDate is { } t2 && input.StartDate is { } s && t2 < s) throw new AppException(400, "The target date is before the start date.");
    }

    // ------------------------------------------------------------------ monitored list summary
    public async Task<PlanSummaryDto?> SummarizeAsync(int id, CancellationToken ct)
    {
        try
        {
            var stored = await GetAsync(id, ct);
            var r = await CalculateAsync(id, stored.Input, includeWhatIf: false, ct);
            return new PlanSummaryDto(stored.Exists, r.TargetDate, r.TargetSource, r.ProjectedCompletion, r.DaysVsTarget, r.Status,
                r.Effort.OpenStories, r.Attention.NeedingAttention, r.Attention.NotAssigned, r.AdditionalResourcesNeeded,
                r.Effort.RemainingHours, r.Members.Count);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning(ex, "Could not summarise the plan of work item {Id}", id);
            return null;
        }
    }

    // ------------------------------------------------------------------ calculation
    public async Task<PlanResultDto> CalculateAsync(int id, PlanInput input, bool includeWhatIf, CancellationToken ct)
    {
        Validate(input);
        var tree = (await items.GetTreeAsync(id, ct)).Where(w => !IsRemoved(w) || w.WorkItemId == id).ToList();
        var root = tree.FirstOrDefault(w => w.WorkItemId == id)
                   ?? throw new AppException(404, $"Work item {id} is not in the local database. Fetch it first (Work Items page).");

        var today = Today;
        var allSprints = await teams.GetAllSprintsAsync(ct);
        var notes = new List<string>();

        // ----- effort and stories needing attention -----
        var (effort, attention, attentionStories) = Analyse(root, tree, allSprints, today);
        if (effort.UnestimatedTasks > 0)
            notes.Add($"{effort.UnestimatedTasks} open task(s) have no estimate and count as 0 hours.");
        if (effort.StoriesEstimatedFromPoints > 0)
            notes.Add($"{effort.StoriesEstimatedFromPoints} open item(s) without tasks are estimated from story points (x {Fmt(Opt.HoursPerStoryPoint)} h).");
        if (attention.NoStoryPoints > 0)
            notes.Add($"{attention.NoStoryPoints} open story(ies) have no story points and no estimated tasks, so they add 0 hours.");

        // ----- dates -----
        var start = input.StartDate is { } sd && sd > today ? sd : today;
        DateOnly? adoTarget = root.TargetDate is { } td ? LocalDate(td) : null;
        var target = input.TargetDate ?? adoTarget;
        var targetSource = input.TargetDate is not null ? "Plan" : adoTarget is not null ? "Azure DevOps" : null;
        if (target is null) notes.Add("No target date. Enter one to see the gap and the number of resources needed.");
        else if (target < start) notes.Add("The target date is already in the past.");

        // ----- calendar -----
        var holidays = await resources.GetHolidaysAsync(ct);
        var holidaySet = holidays.Select(h => h.Date).ToHashSet();
        var teamSprints = input.TeamId is { } tid
            ? allSprints.Where(s => s.TeamId == tid && s.StartDate is not null && s.FinishDate is not null).OrderBy(s => s.StartDate).ToList()
            : [];
        if (input.TeamId is null) notes.Add("No team selected: sprint columns are not available and capacity assumes every working day.");
        else if (teamSprints.Count == 0) notes.Add("The team has no synchronised sprints (Sync page).");

        var days = SprintCalendar.WorkingDays(start, start.AddDays(HorizonDays), holidaySet);
        var sprintOfDay = new int[days.Count];
        for (var i = 0; i < days.Count; i++)
            sprintOfDay[i] = teamSprints.FindIndex(s => days[i] >= s.StartDate && days[i] <= s.FinishDate);
        var sprintWeekdays = teamSprints.Select(s => SprintCalendar.Weekdays(s.StartDate, s.FinishDate).Count).ToList();
        var sprintHolidays = teamSprints.Select(s => SprintCalendar.HolidaysIn(s.StartDate, s.FinishDate, holidays).Count).ToList();

        // ----- people -----
        var candidates = includeWhatIf && input.TeamId is { } team
            ? (await resources.GetByTeamAsync(team, ct)).Where(r => r.IsActive).ToList()
            : [];
        var allIds = input.Resources.Select(r => r.ResourceId).Concat(candidates.Select(c => c.ResourceId)).Distinct().ToList();
        var people = (await resources.GetByIdsAsync(allIds, ct)).ToDictionary(r => r.ResourceId);
        var capacity = (await resources.GetCapacityForResourcesAsync(allIds, ct))
            .ToDictionary(c => (c.ResourceId, c.SprintId), c => c.AvailableDays);
        var leave = (await resources.GetLeavesForResourcesAsync(allIds, start, ct))
            .GroupBy(l => (l.ResourceId, l.LeaveDate)).ToDictionary(g => g.Key, g => g.Sum(x => x.Days));

        var members = input.Resources.Where(m => people.ContainsKey(m.ResourceId)).ToList();
        if (members.Count < input.Resources.Count) notes.Add("Some resources of the plan no longer exist and were ignored.");

        // hours per day of one person at 100 % allocation (sprint factor and leave applied)
        var unitCache = new Dictionary<int, decimal[]>();
        decimal[] Unit(int rid)
        {
            if (unitCache.TryGetValue(rid, out var cached)) return cached;
            var person = people[rid];
            var hpd = person.HoursPerDay ?? Opt.HoursPerDay;
            var unit = new decimal[days.Count];
            for (var i = 0; i < days.Count; i++)
            {
                var factor = 1m;
                var si = sprintOfDay[i];
                if (si >= 0 && capacity.TryGetValue((rid, teamSprints[si].SprintId), out var entered))
                    factor = SprintCalendar.AvailabilityFactor(entered, sprintWeekdays[si], sprintHolidays[si]);
                var away = leave.TryGetValue((rid, days[i]), out var l) ? l : 0m;
                unit[i] = hpd * Math.Max(0m, factor - away);
            }
            return unitCache[rid] = unit;
        }

        var remaining = effort.RemainingHours;
        var openWork = effort.OpenStories > 0 || effort.OpenTasks > 0 || (IsContainer(root) && !IsDone(root) && remaining > 0);

        (DateOnly? Projected, decimal UntilTarget) Simulate(IEnumerable<PlanMemberInput> team)
        {
            var list = team.Select(m => (Unit: Unit(m.ResourceId), Share: m.AllocationPct / 100m)).ToList();
            decimal cum = 0m, until = 0m;
            DateOnly? projected = null;
            for (var i = 0; i < days.Count; i++)
            {
                var h = 0m;
                foreach (var (unit, share) in list) h += unit[i] * share;
                cum += h;
                if (target is { } tg && days[i] <= tg) until += h;
                if (projected is null && remaining > 0 && list.Count > 0 && cum >= remaining - 0.005m) projected = days[i];
            }
            return (projected, until);
        }

        var (projected, untilTarget) = Simulate(members);
        var status = StatusOf(openWork, remaining, members.Count > 0, target, projected, untilTarget);

        // a generic extra person: default hours per day x default allocation, every working day, no leave
        decimal? perExtra = null;
        int? additional = null;
        if (target is { } t)
        {
            perExtra = Math.Round(days.Where(d => d <= t).Count() * Opt.HoursPerDay * input.DefaultAllocationPct / 100m, 1);
            var gap = remaining - untilTarget;
            additional = !openWork || remaining <= 0 || gap <= 0 ? 0 : perExtra > 0 ? (int)Math.Ceiling(gap / perExtra.Value) : null;
        }

        // ----- sprint columns -----
        var columnsEnd = projected is { } p && (target is null || p > target) ? p : target ?? projected ?? start.AddDays(90);
        if (columnsEnd < start) columnsEnd = start;
        var columns = new List<PlanSprintColumnDto>();
        var columnOfSprint = new Dictionary<int, int>();
        for (var si = 0; si < teamSprints.Count && columns.Count < MaxColumns; si++)
        {
            var s = teamSprints[si];
            if (s.FinishDate < start || s.StartDate > columnsEnd) continue;
            var from = s.StartDate > start ? s.StartDate!.Value : start;
            var to = s.FinishDate < columnsEnd ? s.FinishDate!.Value : columnsEnd;
            var workDays = days.Count(d => d >= from && d <= to);
            columnOfSprint[si] = columns.Count;
            columns.Add(new PlanSprintColumnDto(s.SprintId, s.Name, from, to, workDays));
        }
        var outsideColumn = -1;
        var outsideDays = Enumerable.Range(0, days.Count).Count(i => days[i] <= columnsEnd && !columnOfSprint.ContainsKey(sprintOfDay[i]));
        if (outsideDays > 0 && columns.Count < MaxColumns + 1)
        {
            outsideColumn = columns.Count;
            var first = Enumerable.Range(0, days.Count).First(i => days[i] <= columnsEnd && !columnOfSprint.ContainsKey(sprintOfDay[i]));
            columns.Add(new PlanSprintColumnDto(0, teamSprints.Count > 0 ? "Outside known sprints" : "Working days", days[first], columnsEnd, outsideDays));
        }

        var memberRows = new List<PlanMemberResultDto>();
        var totals = new decimal[columns.Count];
        foreach (var m in members)
        {
            var unit = Unit(m.ResourceId);
            var share = m.AllocationPct / 100m;
            var perColumn = new decimal[columns.Count];
            decimal untilT = 0m, total = 0m;
            for (var i = 0; i < days.Count && days[i] <= columnsEnd; i++)
            {
                var h = unit[i] * share;
                var col = columnOfSprint.TryGetValue(sprintOfDay[i], out var c) ? c : outsideColumn;
                if (col >= 0) { perColumn[col] += h; totals[col] += h; }
                total += h;
                if (target is { } tg && days[i] <= tg) untilT += h;
            }
            memberRows.Add(new PlanMemberResultDto(m.ResourceId, people[m.ResourceId].DisplayName, m.AllocationPct,
                people[m.ResourceId].HoursPerDay ?? Opt.HoursPerDay,
                perColumn.Select(v => Math.Round(v, 1)).ToList(), Math.Round(total, 1), Math.Round(untilT, 1)));
        }

        // ----- what if a person is removed from / added to the plan -----
        var whatIf = new List<PlanWhatIfDto>();
        if (includeWhatIf)
        {
            int? Change(DateOnly? after) => projected is { } cur && after is { } aft ? aft.DayNumber - cur.DayNumber : null;

            foreach (var m in members)
            {
                var (pr, ut) = Simulate(members.Where(x => x.ResourceId != m.ResourceId));
                whatIf.Add(new PlanWhatIfDto("Remove", m.ResourceId, people[m.ResourceId].DisplayName, m.AllocationPct, pr, Change(pr),
                    StatusOf(openWork, remaining, members.Count > 1, target, pr, ut), Math.Round(ut, 1)));
            }
            var inPlan = members.Select(m => m.ResourceId).ToHashSet();
            foreach (var c in candidates.Where(c => !inPlan.Contains(c.ResourceId) && people.ContainsKey(c.ResourceId)).OrderBy(c => c.DisplayName))
            {
                var added = members.Append(new PlanMemberInput(c.ResourceId, input.DefaultAllocationPct));
                var (pr, ut) = Simulate(added);
                whatIf.Add(new PlanWhatIfDto("Add", c.ResourceId, c.DisplayName, input.DefaultAllocationPct, pr, Change(pr),
                    StatusOf(openWork, remaining, true, target, pr, ut), Math.Round(ut, 1)));
            }
        }

        int? daysVsTarget = projected is { } pj && target is { } tt ? pj.DayNumber - tt.DayNumber : null;
        var neededWithBuffer = Math.Round(remaining * Opt.PlanRiskBuffer, 1);
        var recommendation = Recommend(status, remaining, untilTarget, projected, target, daysVsTarget, additional, input.DefaultAllocationPct);
        if (days.Count > 0 && projected is null && remaining > 0 && members.Count > 0)
            notes.Add($"The work does not complete within {HorizonDays} days at this allocation.");
        if (teamSprints.Count > 0 && days.Any(d => d <= columnsEnd && !teamSprints.Any(s => d >= s.StartDate && d <= s.FinishDate)))
            notes.Add("Days beyond the last synchronised sprint assume full availability (no capacity or leave data).");

        return new PlanResultDto(
            root.WorkItemId, root.Title, root.WorkItemType, root.State,
            start, target, targetSource, adoTarget, input.DefaultAllocationPct,
            effort, attention, attentionStories, columns, memberRows, totals.Select(v => Math.Round(v, 1)).ToList(),
            Math.Round(memberRows.Sum(m => m.TotalHours), 1), Math.Round(untilTarget, 1),
            projected, daysVsTarget, status, additional, perExtra, recommendation, whatIf, notes,
            neededWithBuffer, Math.Round((Opt.PlanRiskBuffer - 1) * 100m, 0));
    }

    private string StatusOf(bool openWork, decimal remaining, bool anyMember, DateOnly? target, DateOnly? projected, decimal untilTarget)
    {
        if (!openWork) return "Complete";
        if (remaining <= 0) return "NoEstimate";
        if (!anyMember) return "NoCapacity";
        if (target is null) return "NoTarget";
        if (projected is null || projected > target) return "Late";
        return untilTarget < remaining * Opt.PlanRiskBuffer ? "AtRisk" : "OnTrack";
    }

    private string Recommend(string status, decimal remaining, decimal untilTarget, DateOnly? projected, DateOnly? target,
                             int? daysVsTarget, int? additional, decimal pct)
    {
        string AddText() => additional is > 0
            ? $"Add about {additional} resource(s) at {Fmt(pct)} % allocation, or move the target date"
            : "Add resources or move the target date";
        return status switch
        {
            "Complete" => "All work items are closed.",
            "NoEstimate" => "Open work has no estimate yet: add story points or task hours to get a projection.",
            "NoCapacity" => additional is > 0
                ? $"No resource is planned. About {additional} resource(s) at {Fmt(pct)} % allocation would be needed for {Fmt(remaining)} h of work by the target date."
                : "No resource is planned. Add people to the plan to see when the work can complete.",
            "NoTarget" => $"At this allocation the work completes about {projected:dd MMM yyyy}. Enter a target date to compare.",
            "Late" => projected is null
                ? $"The work ({Fmt(remaining)} h) does not complete within a year at this allocation. {AddText()}."
                : $"Projected completion {projected:dd MMM yyyy} is {daysVsTarget} day(s) after the target. {AddText()}.",
            "AtRisk" => $"Capacity until the target ({Fmt(untilTarget)} h) covers the work ({Fmt(remaining)} h) but only by {Fmt(remaining > 0 ? (untilTarget / remaining - 1) * 100 : 0)} %. " +
                        $"Plans are rated At risk when the spare capacity is below {Fmt((Opt.PlanRiskBuffer - 1) * 100)} % (to absorb estimate errors), i.e. at least {Fmt(remaining * Opt.PlanRiskBuffer)} h is wanted: " +
                        $"{Fmt(Math.Max(0m, remaining * Opt.PlanRiskBuffer - untilTarget))} h more, for example by raising an allocation.",
            _ => $"On track: capacity until the target is {Fmt(untilTarget)} h for {Fmt(remaining)} h of work."
        };
    }

    // ------------------------------------------------------------------ effort + stories needing attention
    private (PlanEffortDto, PlanAttentionSummaryDto, List<PlanAttentionStoryDto>) Analyse(
        WorkItemRow root, List<WorkItemRow> tree, List<SprintDto> sprints, DateOnly today)
    {
        var now = NowUtc;
        var childrenOf = tree.Where(w => w.WorkItemId != root.WorkItemId && w.ParentId is not null).ToLookup(w => w.ParentId!.Value);

        // ----- effort -----
        decimal remaining = 0m, completed = 0m;
        int openTasks = 0, unestimated = 0, fromPoints = 0;
        foreach (var t in tree.Where(IsTask))
        {
            completed += t.CompletedWork ?? 0m;
            if (IsDone(t)) continue;
            openTasks++;
            remaining += TaskRemaining(t, out var unest);
            if (unest) unestimated++;
        }

        var stories = tree.Where(IsStory).ToList();
        var openStories = stories.Where(s => !IsDone(s)).ToList();
        foreach (var s in openStories.Where(s => !childrenOf[s.WorkItemId].Any(IsTask)))
            if (s.StoryPoints is > 0) { remaining += s.StoryPoints.Value * Opt.HoursPerStoryPoint; fromPoints++; }

        // Epic / Feature without any child that carry their own points
        foreach (var c in tree.Where(w => IsContainer(w) && !IsDone(w) && !childrenOf[w.WorkItemId].Any()))
            if (c.StoryPoints is > 0) { remaining += c.StoryPoints.Value * Opt.HoursPerStoryPoint; fromPoints++; }

        var totalSp = stories.Sum(s => s.StoryPoints ?? 0m);
        if (totalSp == 0m && IsContainer(root) && root.StoryPoints is > 0) totalSp = root.StoryPoints.Value;
        var openSp = openStories.Sum(s => s.StoryPoints ?? 0m);
        var hours = completed + remaining;
        var pct = hours > 0 ? completed / hours * 100m
                : stories.Count > 0 ? (decimal)(stories.Count - openStories.Count) / stories.Count * 100m
                : IsDone(root) ? 100m : 0m;
        var effort = new PlanEffortDto(Math.Round(remaining, 1), Math.Round(completed, 1), Math.Round(pct, 0),
            stories.Count, openStories.Count, openTasks, totalSp, openSp, unestimated, fromPoints);

        // ----- stories needing attention -----
        var list = new List<PlanAttentionStoryDto>();
        int notAssigned = 0, notClosed = 0, notStarted = 0, notProgressing = 0, carried = 0, overshoot = 0, noSp = 0, noTasks = 0, needing = 0;

        foreach (var s in openStories)
        {
            var kids = childrenOf[s.WorkItemId].Where(IsTask).ToList();
            var openKids = kids.Where(k => !IsDone(k)).ToList();
            var assigned = s.AssignedToName is not null || openKids.Any(k => k.AssignedToName is not null);
            var done = kids.Sum(k => k.CompletedWork ?? 0m);
            var forecast = kids.Sum(k => Forecast(k, IsDone(k)));
            decimal? budget = s.StoryPoints is > 0 ? s.StoryPoints * Opt.HoursPerStoryPoint : null;
            var storyRemaining = kids.Count > 0
                ? openKids.Sum(k => TaskRemaining(k, out _))
                : budget ?? 0m;
            var sprint = sprints.FirstOrDefault(x => string.Equals(x.IterationPath, s.IterationPath, StringComparison.OrdinalIgnoreCase));

            var flags = new List<string>();
            var details = new List<string>();
            var main = false;

            if (!assigned)
            {
                flags.Add("NotAssigned"); notAssigned++; main = true;
                details.Add("Nobody is assigned to the story or its open tasks");
            }
            else
            {
                var allTasksDone = kids.Count > 0 && openKids.Count == 0;
                var effortReached = budget is not null && done > 0 && done >= budget;
                if (allTasksDone || effortReached)
                {
                    flags.Add("NotClosedAsPerSP"); notClosed++; main = true;
                    details.Add(allTasksDone ? "All tasks are closed but the story is still open"
                                             : $"{Fmt(done)} h done reaches the {Fmt(budget!.Value)} h budget ({Fmt(s.StoryPoints!.Value)} SP) but the story is open");
                }
                if (budget is not null && kids.Count > 0 && forecast > budget + 0.01m)
                {
                    flags.Add("EffortOvershoot"); overshoot++; main = true;
                    details.Add($"Tasks forecast {Fmt(forecast)} h against a {Fmt(budget.Value)} h budget ({Fmt(s.StoryPoints!.Value)} SP)");
                }

                var touched = kids.Count > 0 ? kids.Max(k => k.ChangedDate) : s.ChangedDate;
                if (s.ChangedDate > touched) touched = s.ChangedDate;
                var started = Is(s.State, Opt.InProgressStates) || done > 0 || openKids.Any(k => Is(k.State, Opt.InProgressStates));
                var sprintStarted = sprint?.StartDate is not { } ss || ss <= today;
                if (!started && sprintStarted && !flags.Contains("NotClosedAsPerSP"))
                {
                    flags.Add("NotStarted"); notStarted++; main = true;
                    details.Add("Assigned but nothing has started or been logged");
                }
                else if (started && touched < now.AddDays(-Opt.StoryStaleDays) && !flags.Contains("NotClosedAsPerSP"))
                {
                    flags.Add("NotProgressing"); notProgressing++; main = true;
                    details.Add($"No update for {(int)(now - touched).TotalDays} days");
                }
            }

            if (sprint?.FinishDate is { } fin && fin < today)
            {
                flags.Add("CarriedOver"); carried++; main = true;
                details.Add($"Sprint '{sprint.Name}' ended on {fin:dd MMM} and the story is still open");
            }
            if (s.StoryPoints is null or 0) { flags.Add("NoStoryPoints"); noSp++; }
            if (kids.Count == 0) { flags.Add("NoTasks"); noTasks++; }

            if (main) needing++;
            if (flags.Count > 0)
                list.Add(new PlanAttentionStoryDto(s.WorkItemId, s.Title, s.State, s.AssignedToName, s.StoryPoints,
                    Math.Round(storyRemaining, 1), sprint?.Name, flags, details));
        }

        var summary = new PlanAttentionSummaryDto(needing, notAssigned, notClosed, notStarted, notProgressing, carried, overshoot, noSp, noTasks);
        var ordered = list.OrderByDescending(a => a.Flags.Count(f => f is not ("NoStoryPoints" or "NoTasks"))).ThenBy(a => a.Id).ToList();
        return (effort, summary, ordered);
    }
}
