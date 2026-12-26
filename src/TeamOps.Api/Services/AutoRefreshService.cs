using Microsoft.Extensions.Options;
using TeamOps.Api.Data;
using TeamOps.Api.Options;

namespace TeamOps.Api.Services;

/// <summary>
/// Optional background refresh of all monitored items (Monitor:AutoRefreshMinutes, 0 = off).
/// Only reads from Azure DevOps; the changes it finds appear in the Changes page.
/// </summary>
public sealed class AutoRefreshService(IServiceScopeFactory scopes, IOptionsMonitor<MonitorOptions> opts, ILogger<AutoRefreshService> log)
    : BackgroundService
{
    public static int EffectiveMinutes(int configured) => configured <= 0 ? 0 : Math.Max(5, configured);

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        // Let the host finish starting before the first check.
        try { await Task.Delay(TimeSpan.FromSeconds(30), stop); } catch (OperationCanceledException) { return; }
        DateTime? lastRun = null;
        var loaded = false;

        while (!stop.IsCancellationRequested)
        {
            try
            {
                var minutes = EffectiveMinutes(opts.CurrentValue.AutoRefreshMinutes);
                if (minutes > 0)
                {
                    await using var scope = scopes.CreateAsyncScope();
                    var changes = scope.ServiceProvider.GetRequiredService<ChangeRepository>();
                    if (!loaded)
                    {
                        lastRun = (await changes.GetAutoRefreshAsync(stop))?.LastRunOn;   // survive restarts without refreshing twice
                        loaded = true;
                    }
                    if (lastRun is null || DateTime.UtcNow - lastRun >= TimeSpan.FromMinutes(minutes))
                    {
                        await RunOnceAsync(scope.ServiceProvider, changes, stop);
                        lastRun = DateTime.UtcNow;
                    }
                }
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { return; }
            catch (Exception ex)
            {
                log.LogError(ex, "Automatic refresh check failed");
            }

            try { await Task.Delay(TimeSpan.FromSeconds(60), stop); } catch (OperationCanceledException) { return; }
        }
    }

    private async Task RunOnceAsync(IServiceProvider sp, ChangeRepository changes, CancellationToken stop)
    {
        var ado = sp.GetRequiredService<AdoClient>();
        if (!ado.Options.IsConfigured)
        {
            log.LogWarning("Automatic refresh skipped: Azure DevOps is not configured");
            await changes.SetAutoRefreshAsync(false, "Skipped: Azure DevOps is not configured.", CancellationToken.None);
            return;
        }

        try
        {
            log.LogInformation("Automatic refresh started");
            var result = await sp.GetRequiredService<SyncService>().RefreshAllMonitoredAsync(stop);
            var message = $"{result.Monitored} monitored item(s), {result.ItemsRefreshed} work item(s) fetched, {result.NewChanges} new change(s)"
                          + (result.Failed > 0 ? $", {result.Failed} item(s) failed" : "") + ".";
            log.LogInformation("Automatic refresh finished: {Message}", message);
            await changes.SetAutoRefreshAsync(result.Failed == 0, message, CancellationToken.None);
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested) { throw; }
        catch (Exception ex)
        {
            log.LogError(ex, "Automatic refresh failed");
            await changes.SetAutoRefreshAsync(false, ex.Message, CancellationToken.None);
        }
    }
}
