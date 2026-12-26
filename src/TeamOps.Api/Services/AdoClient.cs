using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Options;
using TeamOps.Api.Models;
using TeamOps.Api.Options;

namespace TeamOps.Api.Services;

public class AppException(int statusCode, string message) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
}

public record AdoTeam(Guid Id, string Name);
public record AdoIteration(Guid Id, string Name, string Path, DateOnly? Start, DateOnly? Finish, string? TimeFrame);
public record AdoRelation(int TargetId, string Rel, string Label);
public record AdoRevision(DateTime ChangedDate, string? IterationPath, string? AssignedTo, string? Parent);

/// <summary>Azure DevOps REST client (PAT authentication). Read-only: it never writes to Azure DevOps.</summary>
public sealed class AdoClient
{
    private const string Api = "api-version=7.1";
    private readonly HttpClient _http;
    private readonly IOptionsMonitor<AdoOptions> _opts;
    private readonly ILogger<AdoClient> _log;

    private static readonly string[] Fields =
    [
        "System.Id", "System.WorkItemType", "System.Title", "System.State", "System.AssignedTo", "System.AreaPath",
        "System.IterationPath", "System.Parent", "System.Tags", "System.CreatedDate", "System.ChangedDate", "System.ChangedBy",
        "Microsoft.VSTS.Common.StateChangeDate", "Microsoft.VSTS.Common.ClosedDate", "Microsoft.VSTS.Common.Priority",
        "Microsoft.VSTS.Scheduling.StoryPoints", "Microsoft.VSTS.Scheduling.Effort",
        "Microsoft.VSTS.Scheduling.OriginalEstimate", "Microsoft.VSTS.Scheduling.RemainingWork",
        "Microsoft.VSTS.Scheduling.CompletedWork", "Microsoft.VSTS.Scheduling.StartDate", "Microsoft.VSTS.Scheduling.TargetDate"
    ];

    public AdoClient(HttpClient http, IOptionsMonitor<AdoOptions> opts, ILogger<AdoClient> log)
    {
        _http = http;
        _opts = opts;
        _log = log;
    }

    public AdoOptions Options => _opts.CurrentValue;

    private string Base
    {
        get
        {
            var o = Options;
            if (!o.IsConfigured)
                throw new AppException(409, "Azure DevOps is not configured. Set Ado:OrganizationUrl, Ado:Project and Ado:Pat (see README).");
            return o.OrganizationUrl.TrimEnd('/');
        }
    }

    private string ProjectSeg => Uri.EscapeDataString(Options.Project);

    private async Task<JsonDocument> SendAsync(HttpMethod method, string url, object? body, CancellationToken ct)
    {
        _ = Base; // validates configuration
        using var req = new HttpRequestMessage(method, url);
        req.Headers.Authorization = new AuthenticationHeaderValue("Basic",
            Convert.ToBase64String(Encoding.ASCII.GetBytes(":" + Options.Pat)));
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        if (body is not null) req.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");

        using var resp = await _http.SendAsync(req, ct);
        var text = await resp.Content.ReadAsStringAsync(ct);
        if (resp.IsSuccessStatusCode)
        {
            if (resp.Content.Headers.ContentType?.MediaType?.Contains("json") != true)
                throw new AppException(502, "Azure DevOps returned a non-JSON response. Check the organization URL and PAT.");
            return JsonDocument.Parse(text);
        }

        _log.LogWarning("ADO {Method} {Url} failed: {Status} {Body}", method, Redact(url), (int)resp.StatusCode, Truncate(text, 400));
        throw resp.StatusCode switch
        {
            HttpStatusCode.Unauthorized or HttpStatusCode.NonAuthoritativeInformation =>
                new AppException(502, "Azure DevOps rejected the PAT (401). Check that it is valid and not expired."),
            HttpStatusCode.Forbidden => new AppException(502, "The PAT lacks permission for this call (403). Needs Work Items (Read) scope."),
            HttpStatusCode.NotFound => new AppException(404, "Not found in Azure DevOps (404): " + ExtractMessage(text)),
            _ => new AppException(502, $"Azure DevOps error {(int)resp.StatusCode}: {ExtractMessage(text)}")
        };
    }

    private static string Redact(string url) => url;
    private static string Truncate(string s, int n) => s.Length <= n ? s : s[..n];

    private static string ExtractMessage(string body)
    {
        try
        {
            using var d = JsonDocument.Parse(body);
            if (d.RootElement.TryGetProperty("message", out var m)) return Truncate(m.GetString() ?? "", 300);
        }
        catch { /* not json */ }
        return Truncate(body, 200);
    }

    // ---------------- teams / sprints ----------------
    public async Task<List<AdoTeam>> GetTeamsAsync(CancellationToken ct)
    {
        var result = new List<AdoTeam>();
        for (var skip = 0; ; skip += 200)
        {
            using var doc = await SendAsync(HttpMethod.Get, $"{Base}/_apis/projects/{ProjectSeg}/teams?$top=200&$skip={skip}&{Api}", null, ct);
            var arr = doc.RootElement.GetProperty("value");
            foreach (var t in arr.EnumerateArray())
                result.Add(new AdoTeam(t.GetProperty("id").GetGuid(), t.GetProperty("name").GetString()!));
            if (arr.GetArrayLength() < 200) break;
        }
        return result;
    }

    public async Task<List<AdoIteration>> GetIterationsAsync(Guid teamId, CancellationToken ct)
    {
        using var doc = await SendAsync(HttpMethod.Get, $"{Base}/{ProjectSeg}/{teamId}/_apis/work/teamsettings/iterations?{Api}", null, ct);
        var list = new List<AdoIteration>();
        foreach (var it in doc.RootElement.GetProperty("value").EnumerateArray())
        {
            DateOnly? start = null, finish = null;
            string? timeFrame = null;
            if (it.TryGetProperty("attributes", out var a) && a.ValueKind == JsonValueKind.Object)
            {
                start = ParseDateOnly(a, "startDate");
                finish = ParseDateOnly(a, "finishDate");
                timeFrame = a.TryGetProperty("timeFrame", out var tf) ? tf.GetString() : null;
            }
            list.Add(new AdoIteration(it.GetProperty("id").GetGuid(), it.GetProperty("name").GetString()!,
                                      it.GetProperty("path").GetString()!, start, finish, timeFrame));
        }
        return list;
    }

    private static DateOnly? ParseDateOnly(JsonElement parent, string name)
    {
        if (!parent.TryGetProperty(name, out var p) || p.ValueKind != JsonValueKind.String) return null;
        // ADO sends midnight UTC of the configured sprint dates; the date part is what the team sees.
        return DateTime.TryParse(p.GetString(), CultureInfo.InvariantCulture,
            DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var d) ? DateOnly.FromDateTime(d) : null;
    }

    /// <summary>Members of a team as Azure DevOps knows them (the names that work items are assigned to).</summary>
    public async Task<List<PersonDto>> GetTeamMembersAsync(Guid teamId, CancellationToken ct)
    {
        var list = new List<PersonDto>();
        for (var skip = 0; ; skip += 100)
        {
            using var doc = await SendAsync(HttpMethod.Get,
                $"{Base}/_apis/projects/{ProjectSeg}/teams/{teamId}/members?$top=100&$skip={skip}&{Api}", null, ct);
            var arr = doc.RootElement.GetProperty("value");
            foreach (var m in arr.EnumerateArray())
            {
                if (!m.TryGetProperty("identity", out var id) || id.ValueKind != JsonValueKind.Object) continue;
                var name = id.TryGetProperty("displayName", out var dn) ? dn.GetString() : null;
                if (string.IsNullOrWhiteSpace(name)) continue;
                list.Add(new PersonDto(name!, id.TryGetProperty("uniqueName", out var un) ? un.GetString() : null, "ADO team"));
            }
            if (arr.GetArrayLength() < 100) break;
        }
        return list;
    }

    public async Task<List<AreaPathDto>> GetTeamAreasAsync(Guid teamId, CancellationToken ct)
    {
        using var doc = await SendAsync(HttpMethod.Get, $"{Base}/{ProjectSeg}/{teamId}/_apis/work/teamsettings/teamfieldvalues?{Api}", null, ct);
        var list = new List<AreaPathDto>();
        if (doc.RootElement.TryGetProperty("values", out var vals))
            foreach (var v in vals.EnumerateArray())
                list.Add(new AreaPathDto(v.GetProperty("value").GetString()!,
                    v.TryGetProperty("includeChildren", out var ic) && ic.GetBoolean()));
        return list;
    }

    // ---------------- WIQL ----------------
    public async Task<List<int>> QueryIdsAsync(string wiql, CancellationToken ct)
    {
        using var doc = await SendAsync(HttpMethod.Post, $"{Base}/{ProjectSeg}/_apis/wit/wiql?$top=20000&{Api}", new { query = wiql }, ct);
        return doc.RootElement.TryGetProperty("workItems", out var wi)
            ? wi.EnumerateArray().Select(w => w.GetProperty("id").GetInt32()).ToList()
            : [];
    }

    /// <summary>Runs a work-item-links WIQL query and returns the distinct target ids (source must be present).</summary>
    public async Task<List<int>> QueryLinkTargetsAsync(string wiql, CancellationToken ct)
    {
        using var doc = await SendAsync(HttpMethod.Post, $"{Base}/{ProjectSeg}/_apis/wit/wiql?$top=20000&{Api}", new { query = wiql }, ct);
        var ids = new HashSet<int>();
        if (doc.RootElement.TryGetProperty("workItemRelations", out var rels))
            foreach (var r in rels.EnumerateArray())
                if (r.TryGetProperty("source", out var s) && s.ValueKind == JsonValueKind.Object
                    && r.TryGetProperty("target", out var t) && t.ValueKind == JsonValueKind.Object)
                    ids.Add(t.GetProperty("id").GetInt32());
        return ids.ToList();
    }

    public Task<List<int>> GetDescendantIdsAsync(int rootId, CancellationToken ct) =>
        QueryLinkTargetsAsync(
            "SELECT [System.Id] FROM WorkItemLinks " +
            $"WHERE [Source].[System.Id] = {rootId} AND [System.Links.LinkType] = 'System.LinkTypes.Hierarchy-Forward' " +
            "MODE (Recursive)", ct);

    public async Task<List<int>> GetChildIdsAsync(IEnumerable<int> parentIds, CancellationToken ct)
    {
        var all = new HashSet<int>();
        foreach (var chunk in parentIds.Distinct().Chunk(100))
        {
            var ids = await QueryLinkTargetsAsync(
                "SELECT [System.Id] FROM WorkItemLinks " +
                $"WHERE [Source].[System.Id] IN ({string.Join(",", chunk)}) AND [System.Links.LinkType] = 'System.LinkTypes.Hierarchy-Forward' " +
                "MODE (MustContain)", ct);
            foreach (var id in ids) all.Add(id);
        }
        return all.ToList();
    }

    public static string WiqlQuote(string s) => s.Replace("'", "''");

    // ---------------- work items ----------------
    public async Task<List<WorkItemRow>> GetWorkItemsAsync(IEnumerable<int> ids, CancellationToken ct)
    {
        var rows = new List<WorkItemRow>();
        foreach (var chunk in ids.Distinct().Chunk(200))
        {
            using var doc = await SendAsync(HttpMethod.Post, $"{Base}/_apis/wit/workitemsbatch?{Api}",
                new { ids = chunk, fields = Fields, errorPolicy = "Omit" }, ct);
            foreach (var wi in doc.RootElement.GetProperty("value").EnumerateArray())
                if (wi.ValueKind == JsonValueKind.Object) rows.Add(ParseWorkItem(wi));
        }
        return rows;
    }

    private static WorkItemRow ParseWorkItem(JsonElement wi)
    {
        var f = wi.GetProperty("fields");
        string? S(string n) => f.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        decimal? D(string n) => f.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDecimal() : null;
        int? I(string n) => f.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : null;
        DateTime? T(string n) => ParseUtc(S(n));

        string? assignedName = null, assignedUnique = null;
        if (f.TryGetProperty("System.AssignedTo", out var at))
        {
            if (at.ValueKind == JsonValueKind.Object)
            {
                assignedName = at.TryGetProperty("displayName", out var dn) ? dn.GetString() : null;
                assignedUnique = at.TryGetProperty("uniqueName", out var un) ? un.GetString() : null;
            }
            else if (at.ValueKind == JsonValueKind.String) assignedName = at.GetString();
        }

        string? changedBy = null;
        if (f.TryGetProperty("System.ChangedBy", out var cb))
            changedBy = cb.ValueKind == JsonValueKind.Object && cb.TryGetProperty("displayName", out var cbn) ? cbn.GetString() : cb.ValueKind == JsonValueKind.String ? cb.GetString() : null;

        var created = T("System.CreatedDate") ?? DateTime.UtcNow;
        return new WorkItemRow(
            WorkItemId: wi.GetProperty("id").GetInt32(),
            WorkItemType: S("System.WorkItemType") ?? "Unknown",
            Title: S("System.Title") ?? "(no title)",
            State: S("System.State") ?? "Unknown",
            AssignedToName: assignedName, AssignedToUnique: assignedUnique,
            AreaPath: S("System.AreaPath"), IterationPath: S("System.IterationPath"), ParentId: I("System.Parent"),
            StoryPoints: D("Microsoft.VSTS.Scheduling.StoryPoints") ?? D("Microsoft.VSTS.Scheduling.Effort"),
            OriginalEstimate: D("Microsoft.VSTS.Scheduling.OriginalEstimate"),
            RemainingWork: D("Microsoft.VSTS.Scheduling.RemainingWork"),
            CompletedWork: D("Microsoft.VSTS.Scheduling.CompletedWork"),
            Priority: I("Microsoft.VSTS.Common.Priority"), Tags: S("System.Tags"),
            StartDate: T("Microsoft.VSTS.Scheduling.StartDate"), TargetDate: T("Microsoft.VSTS.Scheduling.TargetDate"),
            CreatedDate: created, ChangedDate: T("System.ChangedDate") ?? created, ChangedBy: changedBy,
            StateChangeDate: T("Microsoft.VSTS.Common.StateChangeDate"), ClosedDate: T("Microsoft.VSTS.Common.ClosedDate"));
    }

    private static DateTime? ParseUtc(string? s) =>
        s is not null && DateTime.TryParse(s, CultureInfo.InvariantCulture,
            DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var d)
            ? DateTime.SpecifyKind(d, DateTimeKind.Utc) : null;

    // ---------------- links (relations to other work items) ----------------
    private static readonly System.Text.RegularExpressions.Regex WorkItemUrl =
        new(@"/workItems/(\d+)$", System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.Compiled);

    /// <summary>Friendly name of a relation type (as shown by Azure DevOps).</summary>
    public static string LinkLabel(string rel, string? adoName = null) => rel switch
    {
        "System.LinkTypes.Hierarchy-Forward" => "Child",
        "System.LinkTypes.Hierarchy-Reverse" => "Parent",
        "System.LinkTypes.Related" => "Related",
        "System.LinkTypes.Dependency-Forward" => "Successor",
        "System.LinkTypes.Dependency-Reverse" => "Predecessor",
        "System.LinkTypes.Duplicate-Forward" => "Duplicate",
        "System.LinkTypes.Duplicate-Reverse" => "Duplicate Of",
        "Microsoft.VSTS.Common.TestedBy-Forward" => "Tested By",
        "Microsoft.VSTS.Common.TestedBy-Reverse" => "Tests",
        "Microsoft.VSTS.Common.Affects-Forward" => "Affects",
        "Microsoft.VSTS.Common.Affects-Reverse" => "Affected By",
        _ => !string.IsNullOrWhiteSpace(adoName) ? adoName! : rel.Split('.').Last()
    };

    /// <summary>All links of a work item that point to other work items (attachments, hyperlinks and commits are skipped).</summary>
    public async Task<List<AdoRelation>> GetRelationsAsync(int id, CancellationToken ct)
    {
        using var doc = await SendAsync(HttpMethod.Get, $"{Base}/_apis/wit/workitems/{id}?$expand=relations&{Api}", null, ct);
        var list = new List<AdoRelation>();
        if (!doc.RootElement.TryGetProperty("relations", out var rels) || rels.ValueKind != JsonValueKind.Array) return list;
        foreach (var r in rels.EnumerateArray())
        {
            var url = r.TryGetProperty("url", out var u) ? u.GetString() : null;
            var rel = r.TryGetProperty("rel", out var rr) ? rr.GetString() : null;
            if (url is null || rel is null) continue;
            var m = WorkItemUrl.Match(url);
            if (!m.Success) continue;
            string? friendly = r.TryGetProperty("attributes", out var a) && a.ValueKind == JsonValueKind.Object
                               && a.TryGetProperty("name", out var n) ? n.GetString() : null;
            list.Add(new AdoRelation(int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture), rel, LinkLabel(rel, friendly)));
        }
        return list;
    }

    // ---------------- revision details (discussion text and other edits) ----------------
    /// <summary>
    /// Every revision of a work item with its discussion text (System.History) and the fields used to name other edits.
    /// Uses the stable revisions API (read-only), so it needs no preview features.
    /// </summary>
    public async Task<List<RevisionSnapshot>> GetRevisionSnapshotsAsync(int id, CancellationToken ct)
    {
        var list = new List<RevisionSnapshot>();
        for (var skip = 0; skip < 2000; skip += 200)
        {
            using var doc = await SendAsync(HttpMethod.Get,
                $"{Base}/_apis/wit/workItems/{id}/revisions?$top=200&$skip={skip}&{Api}", null, ct);
            var arr = doc.RootElement.GetProperty("value");
            foreach (var rev in arr.EnumerateArray())
            {
                if (!rev.TryGetProperty("fields", out var f)) continue;
                var changed = f.TryGetProperty("System.ChangedDate", out var cd) ? ParseUtc(cd.GetString()) : null;
                if (changed is null) continue;
                string? By() => f.TryGetProperty("System.ChangedBy", out var cb)
                    ? (cb.ValueKind == JsonValueKind.Object && cb.TryGetProperty("displayName", out var dn) ? dn.GetString() : cb.ValueKind == JsonValueKind.String ? cb.GetString() : null)
                    : null;
                var fields = new Dictionary<string, string?>();
                foreach (var name in UpdateDetail.WatchedFields.Keys)
                    if (f.TryGetProperty(name, out var v))
                        fields[name] = v.ValueKind == JsonValueKind.String ? v.GetString() : v.ValueKind == JsonValueKind.Null ? null : v.GetRawText();
                var history = f.TryGetProperty("System.History", out var h) && h.ValueKind == JsonValueKind.String ? h.GetString() : null;
                list.Add(new RevisionSnapshot(rev.TryGetProperty("rev", out var rv) ? rv.GetInt32() : list.Count + 1, changed.Value, By(), history, fields));
            }
            if (arr.GetArrayLength() < 200) break;
        }
        return list;
    }

    // ---------------- revisions ----------------
    public async Task<List<AdoRevision>> GetRevisionsAsync(int id, CancellationToken ct)
    {
        var list = new List<AdoRevision>();
        for (var skip = 0; ; skip += 200)
        {
            using var doc = await SendAsync(HttpMethod.Get,
                $"{Base}/_apis/wit/workItems/{id}/revisions?$top=200&$skip={skip}&{Api}", null, ct);
            var arr = doc.RootElement.GetProperty("value");
            foreach (var rev in arr.EnumerateArray())
            {
                var f = rev.GetProperty("fields");
                var changed = f.TryGetProperty("System.ChangedDate", out var cd) ? ParseUtc(cd.GetString()) : null;
                if (changed is null) continue;
                string? assigned = null;
                if (f.TryGetProperty("System.AssignedTo", out var at))
                    assigned = at.ValueKind == JsonValueKind.Object
                        ? (at.TryGetProperty("uniqueName", out var un) ? un.GetString() : at.TryGetProperty("displayName", out var dn) ? dn.GetString() : null)
                        : at.ValueKind == JsonValueKind.String ? at.GetString() : null;
                var iter = f.TryGetProperty("System.IterationPath", out var ip) ? ip.GetString() : null;
                string? parent = f.TryGetProperty("System.Parent", out var pp) && pp.ValueKind == JsonValueKind.Number ? pp.GetInt32().ToString(CultureInfo.InvariantCulture) : null;
                list.Add(new AdoRevision(changed.Value, iter, assigned, parent));
            }
            if (arr.GetArrayLength() < 200) break;
        }
        return list;
    }
}
