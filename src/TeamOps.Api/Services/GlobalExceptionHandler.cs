using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;

namespace TeamOps.Api.Services;

/// <summary>Turns exceptions into ProblemDetails and writes them to the rolling log file.</summary>
public sealed class GlobalExceptionHandler(ILogger<GlobalExceptionHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext ctx, Exception ex, CancellationToken ct)
    {
        if (ex is OperationCanceledException && ctx.RequestAborted.IsCancellationRequested) return true;

        var (status, title) = ex switch
        {
            AppException a => (a.StatusCode, a.Message),
            Microsoft.Data.SqlClient.SqlException => (503, "The database is unavailable or rejected the request. See the log for details."),
            _ => (500, "An unexpected error occurred. See the log for details.")
        };

        if (status >= 500) logger.LogError(ex, "Unhandled error on {Method} {Path}", ctx.Request.Method, ctx.Request.Path);
        else logger.LogWarning("Request failed on {Method} {Path}: {Message}", ctx.Request.Method, ctx.Request.Path, ex.Message);

        ctx.Response.StatusCode = status;
        await ctx.Response.WriteAsJsonAsync(new ProblemDetails { Status = status, Title = title }, ct);
        return true;
    }
}
