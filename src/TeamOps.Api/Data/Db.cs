using System.Data;
using Microsoft.Data.SqlClient;

namespace TeamOps.Api.Data;

/// <summary>
/// Thin ADO.NET wrapper. Every data operation is a stored procedure call - no inline SQL anywhere in the app.
/// </summary>
public sealed class Db(IConfiguration configuration, ILogger<Db> logger)
{
    private readonly string _connectionString =
        configuration.GetConnectionString("TeamOps")
        ?? throw new InvalidOperationException("Connection string 'TeamOps' is missing.");

    public static SqlParameter P(string name, object? value) =>
        new(name.StartsWith('@') ? name : "@" + name, value ?? DBNull.Value);

    public static SqlParameter Tvp(string name, string typeName, DataTable table) =>
        new(name.StartsWith('@') ? name : "@" + name, SqlDbType.Structured) { TypeName = typeName, Value = table };

    /// <summary>One-column (Id) table for dbo.IntListTvp.</summary>
    public static DataTable IdTable(IEnumerable<int> ids)
    {
        var dt = new DataTable();
        dt.Columns.Add("Id", typeof(int));
        foreach (var id in ids.Distinct()) dt.Rows.Add(id);
        return dt;
    }

    private async Task<SqlConnection> OpenAsync(CancellationToken ct)
    {
        var conn = new SqlConnection(_connectionString);
        await conn.OpenAsync(ct);
        return conn;
    }

    private static SqlCommand Cmd(SqlConnection conn, string proc, SqlParameter[] prm)
    {
        var cmd = new SqlCommand(proc, conn) { CommandType = CommandType.StoredProcedure, CommandTimeout = 120 };
        cmd.Parameters.AddRange(prm);
        return cmd;
    }

    /// <summary>Executes a procedure that returns one result set.</summary>
    public async Task<List<T>> QueryAsync<T>(string proc, Func<SqlDataReader, T> map, CancellationToken ct, params SqlParameter[] prm)
    {
        logger.LogDebug("EXEC {Proc}", proc);
        await using var conn = await OpenAsync(ct);
        await using var cmd = Cmd(conn, proc, prm);
        await using var rd = await cmd.ExecuteReaderAsync(ct);
        var list = new List<T>();
        while (await rd.ReadAsync(ct)) list.Add(map(rd));
        return list;
    }

    /// <summary>Executes a procedure that returns two result sets.</summary>
    public async Task<(List<A>, List<B>)> Query2Async<A, B>(
        string proc, Func<SqlDataReader, A> mapA, Func<SqlDataReader, B> mapB, CancellationToken ct, params SqlParameter[] prm)
    {
        logger.LogDebug("EXEC {Proc}", proc);
        await using var conn = await OpenAsync(ct);
        await using var cmd = Cmd(conn, proc, prm);
        await using var rd = await cmd.ExecuteReaderAsync(ct);
        var a = new List<A>();
        while (await rd.ReadAsync(ct)) a.Add(mapA(rd));
        await rd.NextResultAsync(ct);
        var b = new List<B>();
        while (await rd.ReadAsync(ct)) b.Add(mapB(rd));
        return (a, b);
    }

    public async Task<T?> SingleAsync<T>(string proc, Func<SqlDataReader, T> map, CancellationToken ct, params SqlParameter[] prm)
    {
        var rows = await QueryAsync(proc, map, ct, prm);
        return rows.Count == 0 ? default : rows[0];
    }

    /// <summary>Executes a procedure and returns the first column of the first row (or default).</summary>
    public async Task<T?> ScalarAsync<T>(string proc, CancellationToken ct, params SqlParameter[] prm)
    {
        logger.LogDebug("EXEC {Proc}", proc);
        await using var conn = await OpenAsync(ct);
        await using var cmd = Cmd(conn, proc, prm);
        var v = await cmd.ExecuteScalarAsync(ct);
        return v is null or DBNull ? default : (T)Convert.ChangeType(v, Nullable.GetUnderlyingType(typeof(T)) ?? typeof(T));
    }

    public async Task ExecuteAsync(string proc, CancellationToken ct, params SqlParameter[] prm)
    {
        logger.LogDebug("EXEC {Proc}", proc);
        await using var conn = await OpenAsync(ct);
        await using var cmd = Cmd(conn, proc, prm);
        await cmd.ExecuteNonQueryAsync(ct);
    }
}

/// <summary>Null-safe column readers.</summary>
public static class ReaderExtensions
{
    public static string? Str(this SqlDataReader r, string col)
    {
        var i = r.GetOrdinal(col);
        return r.IsDBNull(i) ? null : r.GetString(i);
    }

    public static int Int(this SqlDataReader r, string col) => r.GetInt32(r.GetOrdinal(col));

    public static int? IntN(this SqlDataReader r, string col)
    {
        var i = r.GetOrdinal(col);
        return r.IsDBNull(i) ? null : r.GetInt32(i);
    }

    public static decimal? Dec(this SqlDataReader r, string col)
    {
        var i = r.GetOrdinal(col);
        return r.IsDBNull(i) ? null : r.GetDecimal(i);
    }

    public static bool Bool(this SqlDataReader r, string col) => r.GetBoolean(r.GetOrdinal(col));

    public static long Long(this SqlDataReader r, string col) => r.GetInt64(r.GetOrdinal(col));

    public static bool? BoolN(this SqlDataReader r, string col)
    {
        var i = r.GetOrdinal(col);
        return r.IsDBNull(i) ? null : r.GetBoolean(i);
    }

    public static Guid Guid(this SqlDataReader r, string col) => r.GetGuid(r.GetOrdinal(col));

    /// <summary>datetime2 columns hold UTC; mark them so the JSON serializer emits a 'Z' suffix.</summary>
    public static DateTime? Utc(this SqlDataReader r, string col)
    {
        var i = r.GetOrdinal(col);
        return r.IsDBNull(i) ? null : DateTime.SpecifyKind(r.GetDateTime(i), DateTimeKind.Utc);
    }

    public static DateOnly? Date(this SqlDataReader r, string col)
    {
        var i = r.GetOrdinal(col);
        return r.IsDBNull(i) ? null : r.GetFieldValue<DateOnly>(i);
    }
}
