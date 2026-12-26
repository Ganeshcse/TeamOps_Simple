namespace TeamOps.Api.Options;

/// <summary>Azure DevOps connection. Keep the PAT in dotnet user-secrets, never in source control.</summary>
public class AdoOptions
{
    public const string Section = "Ado";
    public string OrganizationUrl { get; set; } = "";

    private string _project = "";

    /// <summary>
    /// Project name. A name copied from a browser URL (e.g. "ECG%20Solutions") is accepted and stored
    /// un-escaped ("ECG Solutions"), so it is never percent-encoded twice when URLs are built.
    /// </summary>
    public string Project
    {
        get => _project;
        set
        {
            var v = (value ?? "").Trim();
            try { v = Uri.UnescapeDataString(v); } catch (UriFormatException) { /* keep as typed */ }
            _project = v;
        }
    }

    public string Pat { get; set; } = "";
    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(OrganizationUrl) && !string.IsNullOrWhiteSpace(Project) && !string.IsNullOrWhiteSpace(Pat);
}

/// <summary>Rules used to derive risks and highlights.</summary>
public class MonitorOptions
{
    public const string Section = "Monitor";

    /// <summary>Productive hours per available day, for everybody without a personal value (Resources page).</summary>
    public decimal HoursPerDay { get; set; } = 6.5m;

    /// <summary>Hours of effort that one story point is expected to cost (budget = SP x this). 1 SP = 1 day = 6.5 h.</summary>
    public decimal HoursPerStoryPoint { get; set; } = 6.5m;

    /// <summary>Work done on sprint days 1..N is treated as "planned"; later additions are flagged.</summary>
    public int PlanningDays { get; set; } = 2;

    /// <summary>An open item not touched for this many days is "stale".</summary>
    public int StaleDays { get; set; } = 3;

    /// <summary>Tasks assigned within this many days are "newly assigned".</summary>
    public int NewAssignmentDays { get; set; } = 2;

    /// <summary>A story that has not started with less than this share of the sprint left is at risk.</summary>
    public decimal NotStartedRiskRemainingShare { get; set; } = 0.4m;

    /// <summary>Share of a person's sprint capacity assumed to go to a planned feature when none is chosen (the rest: tech debt, support, unplanned work).</summary>
    public decimal DefaultAllocationPct { get; set; } = 60m;

    /// <summary>An assigned, open story whose tasks were not touched for this many days "is not progressing" in the planner.</summary>
    public int StoryStaleDays { get; set; } = 7;

    /// <summary>Capacity until the target must exceed the remaining work by this factor, else the plan is "at risk".</summary>
    public decimal PlanRiskBuffer { get; set; } = 1.15m;

    /// <summary>Refresh every monitored item from Azure DevOps on this interval (minutes) so that changes show up in the Changes page without clicking Refresh. 0 = off; the minimum when on is 5.</summary>
    public int AutoRefreshMinutes { get; set; } = 0;

    /// <summary>Change feed entries older than this many days are deleted.</summary>
    public int ChangeRetentionDays { get; set; } = 120;

    public string[] DoneStates { get; set; } = ["Closed", "Done", "Completed", "Resolved"];
    public string[] RemovedStates { get; set; } = ["Removed"];
    public string[] InProgressStates { get; set; } = ["Active", "In Progress", "Committed", "Doing"];
    public string[] ContainerTypes { get; set; } = ["Epic", "Feature"];
    public string[] TaskTypes { get; set; } = ["Task"];
}
