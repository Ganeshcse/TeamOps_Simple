using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Caching.Memory;
using TeamOps.Api.Data;
using TeamOps.Api.Models;

namespace TeamOps.Api.Services;

/// <summary>
/// Checks resource names against the names Azure DevOps really uses (team members + people seen as
/// assignees of fetched work items) and suggests the exact spelling, e.g. "Kiran Patil" -> "Patil, Kiran".
/// </summary>
public sealed partial class DirectoryService(
    AdoClient ado, TeamRepository teams, ResourceRepository resources, IMemoryCache cache, ILogger<DirectoryService> log)
{
    private static readonly TimeSpan CacheFor = TimeSpan.FromMinutes(30);

    // raw identity ids such as "712020:55cdaa14-..." are not names
    [GeneratedRegex(@"^\d+:[0-9a-fA-F-]{20,}$")]
    private static partial Regex RawIdentity();

    // ---------------------------------------------------------------- pools
    private async Task<List<PersonDto>> LocalPoolAsync(CancellationToken ct) =>
        (await resources.GetKnownAssigneesAsync(ct)).Where(p => !RawIdentity().IsMatch(p.DisplayName)).ToList();

    private async Task<List<PersonDto>> TeamPoolAsync(int teamId, CancellationToken ct)
    {
        if (!ado.Options.IsConfigured) return [];
        return await cache.GetOrCreateAsync($"members:{teamId}", async e =>
        {
            e.AbsoluteExpirationRelativeToNow = CacheFor;
            var team = await teams.GetTeamAsync(teamId, ct);
            return team is null ? [] : await ado.GetTeamMembersAsync(team.Value.Team.AdoTeamId, ct);
        }) ?? [];
    }

    /// <summary>Members of every stored team. Slow the first time (one call per team), then cached.</summary>
    private async Task<List<PersonDto>> AllTeamsPoolAsync(CancellationToken ct)
    {
        if (!ado.Options.IsConfigured) return [];
        return await cache.GetOrCreateAsync("members:all", async e =>
        {
            e.AbsoluteExpirationRelativeToNow = CacheFor;
            var bag = new System.Collections.Concurrent.ConcurrentBag<PersonDto>();
            await Parallel.ForEachAsync(await teams.GetTeamsAsync(ct), new ParallelOptions { MaxDegreeOfParallelism = 6, CancellationToken = ct },
                async (t, token) =>
                {
                    try { foreach (var p in await ado.GetTeamMembersAsync(t.AdoTeamId, token)) bag.Add(p); }
                    catch (Exception ex) when (ex is not OperationCanceledException) { log.LogWarning(ex, "Could not read members of team {Team}", t.Name); }
                });
            return bag.ToList();
        }) ?? [];
    }

    private static List<PersonDto> Merge(params IEnumerable<PersonDto>[] pools) =>
        pools.SelectMany(p => p).Where(p => !RawIdentity().IsMatch(p.DisplayName))
             .GroupBy(p => p.DisplayName, StringComparer.OrdinalIgnoreCase).Select(g => g.First()).ToList();

    // ---------------------------------------------------------------- matching
    internal static string[] Tokens(string s)
    {
        var formD = s.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder();
        foreach (var c in formD)
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) sb.Append(c);
        return Regex.Split(sb.ToString().ToLowerInvariant(), "[^a-z0-9]+").Where(t => t.Length > 0).ToArray();
    }

    /// <summary>1 = same words in any order, 0.9 = one name contains all words of the other, otherwise Jaccard.</summary>
    internal static double Score(string[] typed, string[] candidate)
    {
        if (typed.Length == 0 || candidate.Length == 0) return 0;
        var a = typed.ToHashSet();
        var b = candidate.ToHashSet();
        var inter = a.Intersect(b).Count();
        if (inter == 0) return 0;
        if (a.SetEquals(b)) return 1;
        if (a.IsSubsetOf(b) || b.IsSubsetOf(a)) return 0.9;
        return (double)inter / a.Union(b).Count();
    }

    private static bool IsExact(string typed, PersonDto p) =>
        string.Equals(typed.Trim(), p.DisplayName, StringComparison.OrdinalIgnoreCase)
        || (p.UniqueName is not null && string.Equals(typed.Trim(), p.UniqueName, StringComparison.OrdinalIgnoreCase));

    private static (PersonDto? Exact, List<PersonDto> Suggestions) Match(string typed, List<PersonDto> pool)
    {
        var exact = pool.FirstOrDefault(p => IsExact(typed, p));
        if (exact is not null) return (exact, []);
        var t = Tokens(typed);
        var suggestions = pool.Select(p => (Person: p, Score: Score(t, Tokens(p.DisplayName))))
            .Where(x => x.Score >= 0.5)
            .OrderByDescending(x => x.Score).ThenBy(x => x.Person.DisplayName)
            .Take(5).Select(x => x.Person).ToList();
        return (null, suggestions);
    }

    // ---------------------------------------------------------------- public API
    /// <summary>Checks one typed name. Falls back to searching all teams when the selected team does not know the person.</summary>
    public async Task<NameCheckDto> CheckAsync(string typed, int? teamId, CancellationToken ct)
    {
        typed = typed.Trim();
        var liveChecked = false;
        var pool = await LocalPoolAsync(ct);

        if (teamId is not null)
        {
            try { var members = await TeamPoolAsync(teamId.Value, ct); liveChecked = members.Count > 0; pool = Merge(members, pool); }
            catch (AppException ex) { log.LogWarning("Team members unavailable: {Message}", ex.Message); }
        }

        var (exact, suggestions) = Match(typed, pool);
        if (exact is null && suggestions.Count == 0 && ado.Options.IsConfigured)
        {
            try { var all = await AllTeamsPoolAsync(ct); liveChecked |= all.Count > 0; (exact, suggestions) = Match(typed, Merge(all, pool)); }
            catch (AppException ex) { log.LogWarning("All-team members unavailable: {Message}", ex.Message); }
        }

        if (exact is not null)
            return new NameCheckDto(typed, "Verified", exact, [], liveChecked, $"'{exact.DisplayName}' exists in Azure DevOps.");
        if (suggestions.Count > 0)
            return new NameCheckDto(typed, "Suggested", null, suggestions, liveChecked,
                "No exact match. Azure DevOps knows similar name(s) - use the exact name so work items are matched to this person.");
        return new NameCheckDto(typed, "NotFound", null, [], liveChecked,
            liveChecked ? "No such person in Azure DevOps team members or fetched work items."
                        : "Azure DevOps is not reachable or configured, and no fetched work item has this assignee - cannot verify.");
    }

    /// <summary>Verifies every resource of a team (selected team + known assignees; all teams only on request).</summary>
    public async Task<List<ResourceVerificationDto>> VerifyTeamAsync(int teamId, bool allTeams, CancellationToken ct)
    {
        var pool = await LocalPoolAsync(ct);
        try { pool = Merge(await TeamPoolAsync(teamId, ct), pool); }
        catch (AppException ex) { log.LogWarning("Team members unavailable: {Message}", ex.Message); }
        if (allTeams)
        {
            try { pool = Merge(await AllTeamsPoolAsync(ct), pool); }
            catch (AppException ex) { log.LogWarning("All-team members unavailable: {Message}", ex.Message); }
        }

        var result = new List<ResourceVerificationDto>();
        foreach (var r in await resources.GetByTeamAsync(teamId, ct))
        {
            var (exact, sug) = Match(r.DisplayName, pool);
            result.Add(exact is not null ? new ResourceVerificationDto(r.ResourceId, r.DisplayName, "Verified", exact)
                : sug.Count > 0 ? new ResourceVerificationDto(r.ResourceId, r.DisplayName, "Suggested", sug[0])
                : new ResourceVerificationDto(r.ResourceId, r.DisplayName, "NotFound", null));
        }
        return result;
    }
}
