using System.Net;
using System.Text.RegularExpressions;

namespace TeamOps.Api.Services;

/// <summary>One saved revision of a work item: the discussion text of that save (if any) and the fields used to spot other edits.</summary>
public record RevisionSnapshot(int Rev, DateTime ChangedDate, string? ChangedBy, string? History, IReadOnlyDictionary<string, string?> Fields);

/// <summary>What an update of a work item contained.</summary>
/// <param name="IsComment">True when at least one discussion comment was added.</param>
/// <param name="Text">The comment text (author: text), or "Changed: Description, Tags" for other edits, or empty when nothing more is known.</param>
public record UpdateSummary(bool IsComment, string Text, string? By);

/// <summary>Works out, from the revisions of a work item, what happened since TeamOps last saw it. Pure logic; no I/O.</summary>
public static partial class UpdateDetail
{
    /// <summary>Fields compared between revisions to name "other" edits. Fields already tracked on their own (state, assignee, ...) are left out.</summary>
    public static readonly IReadOnlyDictionary<string, string> WatchedFields = new Dictionary<string, string>
    {
        ["System.Description"] = "Description",
        ["Microsoft.VSTS.Common.AcceptanceCriteria"] = "Acceptance criteria",
        ["Microsoft.VSTS.TCM.ReproSteps"] = "Repro steps",
        ["System.Tags"] = "Tags",
        ["System.AreaPath"] = "Area path",
        ["Microsoft.VSTS.Common.Priority"] = "Priority",
        ["Microsoft.VSTS.Scheduling.OriginalEstimate"] = "Original estimate",
        ["Microsoft.VSTS.Scheduling.CompletedWork"] = "Completed hours",
        ["System.RelatedLinkCount"] = "Links",
        ["System.ExternalLinkCount"] = "External links",
        ["System.HyperLinkCount"] = "Hyperlinks",
        ["System.AttachedFileCount"] = "Attachments",
    };

    private const int MaxLength = 480;

    public static UpdateSummary Summarize(IReadOnlyList<RevisionSnapshot> revisions, DateTime? since)
    {
        var ordered = revisions.OrderBy(r => r.Rev).ToList();
        // The revision TeamOps already knows is at "since"; the stored date is rounded to the second, so allow one second.
        bool IsNew(RevisionSnapshot r) => since is null || r.ChangedDate > since.Value.AddSeconds(1);

        var comments = ordered.Where(r => IsNew(r) && !string.IsNullOrWhiteSpace(ToPlainText(r.History)))
            .OrderByDescending(r => r.Rev).Take(3)
            .Select(r => (By: r.ChangedBy, Text: ToPlainText(r.History))).ToList();
        if (comments.Count > 0)
        {
            var text = string.Join("  |  ", comments.Select(c => (string.IsNullOrWhiteSpace(c.By) ? "" : c.By + ": ") + c.Text));
            return new UpdateSummary(true, Cut(text), comments[0].By);
        }

        var changed = new List<string>();
        for (var i = 0; i < ordered.Count; i++)
        {
            if (i == 0 || !IsNew(ordered[i])) continue;
            foreach (var (field, label) in WatchedFields)
            {
                ordered[i].Fields.TryGetValue(field, out var now);
                ordered[i - 1].Fields.TryGetValue(field, out var before);
                if (!string.Equals(now ?? "", before ?? "", StringComparison.Ordinal) && !changed.Contains(label)) changed.Add(label);
            }
        }
        var by = ordered.LastOrDefault(IsNew)?.ChangedBy;
        return new UpdateSummary(false, changed.Count == 0 ? "" : "Changed: " + string.Join(", ", changed), by);
    }

    private static string Cut(string s) => s.Length <= MaxLength ? s : s[..(MaxLength - 1)] + "…";

    [GeneratedRegex(@"<a\s[^>]*?href\s*=\s*[""']([^""']+)[""'][^>]*>(.*?)</a>", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex Anchor();
    [GeneratedRegex(@"<(br|/p|/div|/li)[^>]*>", RegexOptions.IgnoreCase)]
    private static partial Regex BreakTag();
    [GeneratedRegex(@"<[^>]+>")]
    private static partial Regex AnyTag();
    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    /// <summary>Discussion text arrives as HTML. Links are kept: "text (https://…)", or just the address when the text is the address.</summary>
    public static string ToPlainText(string? html)
    {
        if (string.IsNullOrWhiteSpace(html)) return "";
        var t = Anchor().Replace(html, m =>
        {
            var href = WebUtility.HtmlDecode(m.Groups[1].Value);
            var label = WebUtility.HtmlDecode(AnyTag().Replace(m.Groups[2].Value, "")).Trim();
            return label.Length == 0 || label == href ? href : $"{label} ({href})";
        });
        t = BreakTag().Replace(t, " ");
        t = AnyTag().Replace(t, "");
        return Spaces().Replace(WebUtility.HtmlDecode(t), " ").Trim();
    }
}
