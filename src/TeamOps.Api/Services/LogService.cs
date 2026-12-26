using System.Text;
using System.Text.RegularExpressions;
using TeamOps.Api.Models;

namespace TeamOps.Api.Services;

/// <summary>Lets the UI browse the rolling Serilog files. Read-only and restricted to the log directory.</summary>
public sealed partial class LogService(IWebHostEnvironment env)
{
    public string Directory => Path.Combine(env.ContentRootPath, "logs");

    // "2026-12-24 10:15:30.123 +01:00 [INF] message"
    [GeneratedRegex(@"^(?<ts>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} [+-]\d{2}:\d{2}) \[(?<lvl>[A-Z]{3})\] ")]
    private static partial Regex EntryStart();

    private static readonly Regex SafeName = new(@"^[A-Za-z0-9._-]+\.log$", RegexOptions.Compiled);

    public List<LogFileDto> ListFiles()
    {
        if (!System.IO.Directory.Exists(Directory)) return [];
        return new DirectoryInfo(Directory).GetFiles("*.log")
            .OrderByDescending(f => f.LastWriteTimeUtc)
            .Select(f => new LogFileDto(f.Name, f.Length, f.LastWriteTimeUtc)).ToList();
    }

    public LogResultDto Read(string name, int max, string? levels, string? search)
    {
        // Only plain file names inside the log directory - no separators, no traversal.
        if (!SafeName.IsMatch(name) || name.Contains("..")) throw new AppException(400, "Invalid log file name.");
        var path = Path.Combine(Directory, name);
        if (!File.Exists(path)) throw new AppException(404, "Log file not found.");

        var wanted = (levels ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                                   .Select(l => l.ToUpperInvariant()).ToHashSet();

        var entries = new List<LogEntryDto>();
        string? ts = null, lvl = null;
        var text = new StringBuilder();

        void Flush()
        {
            if (lvl is null) return;
            entries.Add(new LogEntryDto(ts, lvl, text.ToString().TrimEnd()));
            text.Clear();
        }

        // The file is being written by Serilog, so open it with shared access.
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var sr = new StreamReader(fs, Encoding.UTF8);
        string? line;
        while ((line = sr.ReadLine()) is not null)
        {
            var m = EntryStart().Match(line);
            if (m.Success)
            {
                Flush();
                ts = m.Groups["ts"].Value;
                lvl = m.Groups["lvl"].Value;
                text.Append(line.AsSpan(m.Length));
            }
            else if (lvl is not null) text.Append('\n').Append(line);
        }
        Flush();

        var total = entries.Count;
        var counts = entries.GroupBy(e => e.Level).ToDictionary(g => g.Key, g => g.Count());
        IEnumerable<LogEntryDto> q = entries;
        if (wanted.Count > 0) q = q.Where(e => wanted.Contains(e.Level));
        if (!string.IsNullOrWhiteSpace(search)) q = q.Where(e => e.Text.Contains(search, StringComparison.OrdinalIgnoreCase));

        // newest first, capped
        var result = q.Reverse().Take(Math.Clamp(max, 1, 5000)).ToList();
        return new LogResultDto(name, total, result.Count, result, counts);
    }
}
