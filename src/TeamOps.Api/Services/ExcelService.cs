using System.Globalization;
using ClosedXML.Excel;
using TeamOps.Api.Models;

namespace TeamOps.Api.Services;

/// <summary>Reads the "resource name + available days" workbook and produces the downloadable template.</summary>
public sealed class ExcelService
{
    public const long MaxBytes = 2 * 1024 * 1024;

    public (List<(string Name, decimal Days)> Rows, List<string> Warnings, int RowsRead) ParseCapacity(Stream stream)
    {
        var warnings = new List<string>();
        var rows = new List<(string, decimal)>();
        var read = 0;

        XLWorkbook wb;
        try { wb = new XLWorkbook(stream); }
        catch (Exception) { throw new AppException(400, "The file is not a valid .xlsx workbook."); }

        using (wb)
        {
            var ws = wb.Worksheets.FirstOrDefault() ?? throw new AppException(400, "The workbook has no worksheet.");
            var used = ws.RangeUsed() ?? throw new AppException(400, "The worksheet is empty.");

            // Locate the columns by header text; fall back to columns A and B.
            int nameCol = 1, daysCol = 2, firstDataRow = used.FirstRow().RowNumber();
            var header = used.FirstRow();
            foreach (var c in header.Cells())
            {
                var h = c.GetString().Trim().ToLowerInvariant();
                if (h.Contains("name") || h.Contains("resource") || h.Contains("member")) nameCol = c.Address.ColumnNumber;
                else if (h.Contains("day")) daysCol = c.Address.ColumnNumber;
            }
            // If the "days" cell of the first row is not numeric, the first row is a header.
            var firstDaysCell = ws.Cell(firstDataRow, daysCol);
            if (!firstDaysCell.TryGetValue<decimal>(out _)) firstDataRow++;

            foreach (var row in ws.Rows(firstDataRow, used.LastRow().RowNumber()))
            {
                var name = row.Cell(nameCol).GetString().Trim();
                var rawDays = row.Cell(daysCol);
                if (string.IsNullOrWhiteSpace(name) && rawDays.IsEmpty()) continue;
                read++;

                if (string.IsNullOrWhiteSpace(name)) { warnings.Add($"Row {row.RowNumber()}: resource name is empty - skipped."); continue; }
                if (name.Length > 200) { warnings.Add($"Row {row.RowNumber()}: name too long - skipped."); continue; }

                decimal days;
                if (rawDays.TryGetValue<decimal>(out var d)) days = d;
                else if (!decimal.TryParse(rawDays.GetString(), NumberStyles.Any, CultureInfo.InvariantCulture, out days))
                { warnings.Add($"Row {row.RowNumber()} ({name}): '{rawDays.GetString()}' is not a number - skipped."); continue; }

                if (days < 0 || days > 60) { warnings.Add($"Row {row.RowNumber()} ({name}): {days} days is out of range 0-60 - skipped."); continue; }
                if (rows.Any(r => string.Equals(r.Item1, name, StringComparison.OrdinalIgnoreCase)))
                { warnings.Add($"Row {row.RowNumber()} ({name}): duplicate name - skipped."); continue; }

                rows.Add((name, Math.Round(days, 2)));
            }
        }
        return (rows, warnings, read);
    }

    public byte[] BuildTemplate()
    {
        using var wb = new XLWorkbook();
        var ws = wb.Worksheets.Add("Capacity");
        ws.Cell(1, 1).Value = "Resource Name";
        ws.Cell(1, 2).Value = "Available Days";
        ws.Range(1, 1, 1, 2).Style.Font.Bold = true;
        ws.Cell(2, 1).Value = "Jane Doe";   ws.Cell(2, 2).Value = 8;
        ws.Cell(3, 1).Value = "John Smith"; ws.Cell(3, 2).Value = 9.5;
        ws.Columns().AdjustToContents();
        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }
}
