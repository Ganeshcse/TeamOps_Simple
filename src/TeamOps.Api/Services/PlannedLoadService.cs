using Microsoft.Extensions.Options;
using TeamOps.Api.Data;
using TeamOps.Api.Models;
using TeamOps.Api.Options;

namespace TeamOps.Api.Services;

/// <summary>
/// "Planned vs Assigned": for one sprint, shows per person what is REALLY assigned (tasks in Azure DevOps data)
/// next to what the saved Feature Planner plans would ADD. Read-only; it changes nothing and does not use the Sprint Monitor.
///
/// Planned hours of a plan in a sprint = allocation % x the person's capacity (hours per day, sprint availability, minus adhoc leave)
/// on the sprint working days that fall between the plan's start and target date. The plan window is
///   start  = plan start date, else the item's Azure DevOps start date, else today;
///   target = plan target date, else the item's Azure DevOps target date (plans without a target are skipped).
/// Hours already covered by the person's tasks under the planned item are not counted twice.
/// </summary>
public sealed class PlannedLoadService(
    TeamRepository teams, ResourceRepository resources, WorkItemRepository items, PlanRepository plans,
    IOptionsMonitor<MonitorOptions> monitorOpts, TimeProvider clock)
{
    private MonitorOptions Opt => monitorOpts.CurrentValue;
    private bool Is(string value, string[] set) => set.Contains(value, StringComparer.OrdinalIgnoreCase);
    private bool IsDone(WorkItemRow w) => Is(w.State, Opt.DoneStates);
    private bool IsRemoved(WorkItemRow w) => Is(w.State, Opt.RemovedStates);
    private bool IsTask(WorkItemRow w) => Is(w.WorkItemType, Opt.TaskTypes);
    private bool IsContainer(WorkItemRow w) => Is(w.WorkItemType, Opt.ContainerTypes);
    private bool IsStory(WorkItemRow w) => !IsTask(w) && !IsContainer(w);

    private static DateOnly LocalDate(DateTime utc) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), TimeZoneInfo.Local));

    private sealed class Person
    {
        public required string Name { get; init; }
        public int? ResourceId { get; init; }
        public decimal HoursPerDay { get; init; }
        public decimal? EnteredDays { get; init; }
        public Dictionary<DateOnly, decimal> Leave { get; } = new();
    }

    public async Task<PlannedLoadDto> GetAsync(int sprintId, CancellationToken ct)
    {
        var found = await teams.GetSprintAsync(sprintId, ct) ?? throw new AppException(404, "Sprint not found.");
        var sprint = found.Sprint;
        if (sprint.StartDate is not { } sStart || sprint.FinishDate is not { } sEnd)
            throw new AppException(400, "The sprint has no start and finish date. Sync the team's sprints first.");

        var today = LocalDate(clock.GetUtcNow().UtcDateTime);
        var notes = new List<string>();

        // ----- calendar -----
        var holidays = await resources.GetHolidaysAsync(ct);
        var holidaySet = holidays.Select(h => h.Date).ToHashSet();
        var sprintDays = SprintCalendar.WorkingDays(sStart, sEnd, holidaySet);
        var weekdays = SprintCalendar.Weekdays(sStart, sEnd).Count;
        var holidayCount = SprintCalendar.HolidaysIn(sStart, sEnd, holidays).Count;

        // ----- what is really assigned: same scope rules as the sprint monitor (read from the local copy) -----
        var rows = (await items.GetBySprintAsync(sprintId, ct)).Where(w => !IsRemoved(w)).ToList();
        bool InSprint(WorkItemRow w) => string.Equals(w.IterationPath, sprint.IterationPath, StringComparison.OrdinalIgnoreCase);
        var storyRows = rows.Where(w => IsStory(w) && InSprint(w)).ToList();
        var storyById = storyRows.ToDictionary(s => s.WorkItemId);
        var taskRows = rows.Where(w => IsTask(w) && (InSprint(w) || (w.ParentId is { } p && storyById.ContainsKey(p)))).ToList();

        // ----- plans that touch this sprint -----
        var allPlans = await plans.GetAllAsync(ct);
        var planItems = allPlans.Count == 0
            ? new Dictionary<int, WorkItemRow>()
            : (await items.GetByIdsAsync(allPlans.Select(p => p.WorkItemId), ct)).ToDictionary(w => w.WorkItemId);

        var windows = new List<(PlanFull Plan, WorkItemRow Item, DateOnly From, DateOnly To, DateOnly Start, DateOnly End, string Source)>();
        int noTarget = 0, closed = 0;
        foreach (var plan in allPlans.Where(p => p.Members.Count > 0))
        {
            if (!planItems.TryGetValue(plan.WorkItemId, out var item)) continue;
            if (IsDone(item) || IsRemoved(item)) { closed++; continue; }
            DateOnly? target = plan.Header.TargetDate ?? (item.TargetDate is { } t ? LocalDate(t) : null);
            if (target is null) { noTarget++; continue; }
            var start = plan.Header.StartDate ?? (item.StartDate is { } sd ? LocalDate(sd) : today);
            var from = start > sStart ? start : sStart;
            var to = target.Value < sEnd ? target.Value : sEnd;
            if (from > to) continue;
            windows.Add((plan, item, from, to, start, target.Value, plan.Header.TargetDate is not null ? "Plan" : "Azure DevOps"));
        }

        // ----- people: team members, people with planned hours, people with tasks -----
        var teamPeople = await resources.GetByTeamAsync(sprint.TeamId, ct);
        var teamIds = teamPeople.Select(r => r.ResourceId).ToHashSet();
        var ids = teamPeople.Select(r => r.ResourceId).Concat(windows.SelectMany(w => w.Plan.Members.Select(m => m.ResourceId))).Distinct().ToList();
        var known = (await resources.GetByIdsAsync(ids, ct)).ToDictionary(r => r.ResourceId);
        var capacity = (await resources.GetCapacityForResourcesAsync(ids, ct))
            .Where(c => c.SprintId == sprintId).ToDictionary(c => c.ResourceId, c => c.AvailableDays);
        var leaves = (await resources.GetLeavesForResourcesAsync(ids, sStart, ct)).Where(l => l.LeaveDate <= sEnd).ToList();

        var people = new Dictionary<string, Person>(StringComparer.OrdinalIgnoreCase);
        Person Make(string name, ResourceDto? r)
        {
            var person = new Person
            {
                Name = name, ResourceId = r?.ResourceId, HoursPerDay = r?.HoursPerDay ?? Opt.HoursPerDay,
                EnteredDays = r is not null && capacity.TryGetValue(r.ResourceId, out var d) ? d : null
            };
            if (r is not null)
                foreach (var l in leaves.Where(l => l.ResourceId == r.ResourceId))
                    person.Leave[l.LeaveDate] = person.Leave.GetValueOrDefault(l.LeaveDate) + l.Days;
            return person;
        }
        foreach (var r in known.Values) people[r.DisplayName] = Make(r.DisplayName, r);
        foreach (var name in taskRows.Where(t => t.AssignedToName is not null).Select(t => t.AssignedToName!).Distinct(StringComparer.OrdinalIgnoreCase))
            if (!people.ContainsKey(name)) people[name] = Make(name, null);
        foreach (var s in storyRows.Where(s => s.AssignedToName is not null))
            if (!people.ContainsKey(s.AssignedToName!)) people[s.AssignedToName!] = Make(s.AssignedToName!, null);
        var byId = people.Values.Where(p => p.ResourceId is not null).ToDictionary(p => p.ResourceId!.Value);

        // subtree of every planned item (to avoid double counting tasks already assigned under it)
        var subtree = new Dictionary<int, HashSet<int>>();
        foreach (var w in windows)
            subtree[w.Item.WorkItemId] = (await items.GetTreeAsync(w.Item.WorkItemId, ct)).Select(x => x.WorkItemId).ToHashSet();

        // ----- result per person -----
        var result = new List<ResourcePlannedLoadDto>();
        foreach (var person in people.Values.OrderBy(p => p.Name, StringComparer.OrdinalIgnoreCase))
        {
            var effective = Math.Max(0m, (person.EnteredDays ?? weekdays) - holidayCount);
            var capacityHours = effective * person.HoursPerDay;
            var leaveHours = person.Leave.Values.Sum() * person.HoursPerDay;
            var net = Math.Max(0m, capacityHours - leaveHours);

            // assigned (real)
            var mine = taskRows.Where(t => string.Equals(t.AssignedToName, person.Name, StringComparison.OrdinalIgnoreCase)).ToList();
            var assigned = mine.Sum(t => EffortMath.Forecast(t, IsDone(t)));
            var remaining = mine.Where(t => !IsDone(t)).Sum(t => t.RemainingWork ?? 0m);
            var stories = mine.GroupBy(t => t.ParentId is { } p && storyById.ContainsKey(p) ? p : 0)
                .Select(g =>
                {
                    storyById.TryGetValue(g.Key, out var s);
                    return new AssignedStoryDto(g.Key, s?.Title ?? "Tasks without a story in this sprint", s?.State ?? "–", s?.StoryPoints,
                        g.Count(), g.Sum(t => t.CompletedWork ?? 0m), g.Where(t => !IsDone(t)).Sum(t => t.RemainingWork ?? 0m));
                }).ToList();
            // stories owned by the person that have no tasks at all yet
            var withTasks = taskRows.Where(t => t.ParentId is not null).Select(t => t.ParentId!.Value).ToHashSet();
            foreach (var s in storyRows.Where(s => string.Equals(s.AssignedToName, person.Name, StringComparison.OrdinalIgnoreCase)
                                                   && !withTasks.Contains(s.WorkItemId) && stories.All(x => x.StoryId != s.WorkItemId)))
                stories.Add(new AssignedStoryDto(s.WorkItemId, s.Title, s.State, s.StoryPoints, 0, 0m, 0m));
            stories = stories.OrderBy(s => s.StoryId == 0).ThenByDescending(s => s.MyRemainingHours).ThenBy(s => s.StoryId).ToList();

            // planned (Feature Planner)
            var planned = new List<PlannedItemDto>();
            if (person.ResourceId is { } rid)
                foreach (var w in windows)
                {
                    var member = w.Plan.Members.FirstOrDefault(m => m.ResourceId == rid);
                    if (member is null) continue;
                    var days = sprintDays.Where(d => d >= w.From && d <= w.To).ToList();
                    var factor = SprintCalendar.AvailabilityFactor(person.EnteredDays, weekdays, holidayCount);
                    var hours = days.Sum(d => person.HoursPerDay * Math.Max(0m, factor - person.Leave.GetValueOrDefault(d)))
                                * member.AllocationPct / 100m;
                    var covered = mine.Where(t => subtree[w.Item.WorkItemId].Contains(t.WorkItemId)).Sum(t => EffortMath.Forecast(t, IsDone(t)));
                    planned.Add(new PlannedItemDto(w.Item.WorkItemId, w.Item.WorkItemType, w.Item.Title, w.Item.State, w.Start, w.End, w.Source,
                        member.AllocationPct, days.Count, Math.Round(hours, 1), Math.Round(covered, 1),
                        Math.Round(Math.Max(0m, hours - covered), 1)));
                }
            planned = planned.Where(p => p.WorkingDays > 0).OrderByDescending(p => p.PlannedHours).ThenBy(p => p.WorkItemId).ToList();

            // highest share of a single day that the plans together ask from this person (above 100 % = over-booked on that day)
            var peak = 0m;
            if (person.ResourceId is { } prid)
                foreach (var d in sprintDays)
                    peak = Math.Max(peak, windows.Where(w => d >= w.From && d <= w.To)
                        .Sum(w => w.Plan.Members.FirstOrDefault(m => m.ResourceId == prid)?.AllocationPct ?? 0m));

            var plannedHours = planned.Sum(p => p.PlannedHours);
            var extra = planned.Sum(p => p.ExtraHours);
            var combined = assigned + extra;
            decimal Pct(decimal h) => net > 0 ? Math.Round(h / net * 100m, 0) : (h > 0 ? 999m : 0m);

            var inTeam = person.ResourceId is { } id && teamIds.Contains(id);
            if (!inTeam && mine.Count == 0 && planned.Count == 0 && stories.Count == 0) continue;   // other teams' people only when involved
            result.Add(new ResourcePlannedLoadDto(
                person.Name, person.ResourceId, person.HoursPerDay, Math.Round(net, 1), Math.Round(leaveHours, 1),
                Math.Round(assigned, 1), Math.Round(remaining, 1), mine.Count,
                Math.Round(plannedHours, 1), Math.Round(extra, 1), Math.Round(combined, 1),
                Math.Min(Pct(assigned), 999m), Math.Min(Pct(combined), 999m), Math.Round(net - combined, 1), stories, planned, peak));
        }

        if (windows.Count == 0) notes.Add("No saved Feature Planner plan overlaps this sprint, so only real assignments are shown.");
        if (noTarget > 0) notes.Add($"{noTarget} plan(s) have no target date (neither in the plan nor in Azure DevOps) and are not included.");
        if (closed > 0) notes.Add($"{closed} plan(s) are for closed items and are not included.");
        notes.Add("Capacity = available days (minus public holidays) x hours per day, minus adhoc leave, for the whole sprint.");
        notes.Add("Assigned = hours done + hours remaining of the person's tasks that belong to this sprint.");
        notes.Add("Planned = allocation % x the person's capacity on the sprint days between the plan's start and target date. " +
                  "Without a start date in the plan or Azure DevOps, the plan is assumed to start today.");
        notes.Add("Peak allocation = the most of one day that the plans together ask from a person (for example 60 % + 60 % + 45 % on the same days = 165 %). Above 100 % the person is over-booked on those days even if the sprint total looks fine.");
        notes.Add("Planned hours already covered by tasks assigned to the person under the same item are not counted twice; only the remainder (\"to come\") is added.");

        return new PlannedLoadDto(
            new PlannedLoadSprintDto(sprint.SprintId, sprint.Name, sprint.TeamName, sStart, sEnd, sprintDays.Count),
            result, notes);
    }
}
