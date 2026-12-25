using TeamOps.Api.Models;

namespace TeamOps.Api.Services;

/// <summary>Working-day arithmetic shared by the monitor and the capacity screens.</summary>
public static class SprintCalendar
{
    private static bool IsWeekend(DateOnly d) => d.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday;

    /// <summary>Monday-Friday days between start and finish (inclusive).</summary>
    public static List<DateOnly> Weekdays(DateOnly? start, DateOnly? finish)
    {
        var days = new List<DateOnly>();
        if (start is null || finish is null) return days;
        for (var d = start.Value; d <= finish.Value; d = d.AddDays(1))
            if (!IsWeekend(d)) days.Add(d);
        return days;
    }

    /// <summary>Weekdays minus public holidays.</summary>
    public static List<DateOnly> WorkingDays(DateOnly? start, DateOnly? finish, IReadOnlySet<DateOnly> holidays) =>
        Weekdays(start, finish).Where(d => !holidays.Contains(d)).ToList();

    /// <summary>Public holidays that fall on a weekday inside the sprint (weekend holidays cost nobody a day).</summary>
    public static List<HolidayDto> HolidaysIn(DateOnly? start, DateOnly? finish, IEnumerable<HolidayDto> all) =>
        start is null || finish is null
            ? []
            : all.Where(h => h.Date >= start && h.Date <= finish && !IsWeekend(h.Date)).OrderBy(h => h.Date).ToList();

    /// <summary>
    /// Share of a sprint's working days a person is available: (days entered - sprint holidays) / (working days), within 0..1.
    /// 1 when no days were entered.
    /// </summary>
    public static decimal AvailabilityFactor(decimal? enteredDays, int weekdays, int holidays)
    {
        if (enteredDays is null) return 1m;
        var working = weekdays - holidays;
        return working <= 0 ? 0m : Math.Clamp((enteredDays.Value - holidays) / working, 0m, 1m);
    }
}

/// <summary>Effort arithmetic shared by the planning views.</summary>
public static class EffortMath
{
    /// <summary>Hours a task is expected to cost in total: done + remaining, else the original estimate.</summary>
    public static decimal Forecast(WorkItemRow t, bool done)
    {
        var completed = t.CompletedWork ?? 0m;
        var remaining = done ? 0m : t.RemainingWork ?? 0m;
        var total = completed + remaining;
        return total == 0m && t.OriginalEstimate is > 0 && !done ? t.OriginalEstimate.Value : total;
    }
}
