using Microsoft.AspNetCore.Mvc;
using TeamOps.Api.Data;
using TeamOps.Api.Models;
using TeamOps.Api.Services;

namespace TeamOps.Api.Controllers;

/// <summary>Linked work items (fetched on demand from Azure DevOps, read-only).</summary>
[ApiController]
[Route("api/workitems/{id:int}/links")]
public class LinksController(SyncService sync, WorkItemLinkRepository links) : ControllerBase
{
    /// <summary>Live list of the item's links in Azure DevOps so the user can pick what to fetch.</summary>
    [HttpGet("available")]
    public Task<List<LinkCandidateDto>> Available(int id, CancellationToken ct) =>
        id > 0 ? sync.GetAvailableLinksAsync(id, ct) : throw new AppException(400, "Work item id must be a positive number.");

    /// <summary>Links already fetched and stored locally.</summary>
    [HttpGet]
    public async Task<List<LinkedItemDto>> Stored(int id, CancellationToken ct) =>
        (await links.GetBySourceAsync(id, ct))
            .Select(l => new LinkedItemDto(l.LinkType, AdoClient.LinkLabel(l.LinkType), l.FetchedOn, l.Item)).ToList();

    [HttpPost("fetch")]
    public Task<LinkFetchResult> Fetch(int id, LinkFetchRequest req, CancellationToken ct) =>
        id > 0 ? sync.FetchLinksAsync(id, req, ct) : throw new AppException(400, "Work item id must be a positive number.");

    /// <summary>Forgets a stored link (the work item itself stays in the local database).</summary>
    [HttpDelete("{targetId:int}")]
    public async Task<IActionResult> Remove(int id, int targetId, [FromQuery] string linkType, CancellationToken ct) =>
        await links.DeleteAsync(id, targetId, linkType, ct) ? NoContent() : NotFound();
}

/// <summary>Target dates and resource plans for an Epic / Feature / Story. Local only: nothing is written to Azure DevOps.</summary>
[ApiController]
[Route("api/plans/{id:int}")]
public class PlansController(PlanService plans) : ControllerBase
{
    [HttpGet]
    public Task<PlanStoredDto> Get(int id, CancellationToken ct) => plans.GetAsync(id, ct);

    [HttpPut]
    public async Task<IActionResult> Save(int id, PlanInput input, CancellationToken ct)
    {
        await plans.SaveAsync(id, input, ct);
        return NoContent();
    }

    [HttpDelete]
    public async Task<IActionResult> Delete(int id, CancellationToken ct) =>
        await plans.DeleteAsync(id, ct) ? NoContent() : NotFound();

    /// <summary>Quick edit of the target date only.</summary>
    [HttpPut("target")]
    public async Task<IActionResult> SetTarget(int id, PlanTargetRequest req, CancellationToken ct)
    {
        await plans.SetTargetAsync(id, req, ct);
        return NoContent();
    }

    /// <summary>What-if: calculates a plan from the posted (possibly unsaved) input.</summary>
    [HttpPost("calculate")]
    public Task<PlanResultDto> Calculate(int id, PlanInput input, CancellationToken ct) =>
        plans.CalculateAsync(id, input, includeWhatIf: true, ct);
}

/// <summary>Per person and sprint: what is really assigned next to what the saved Feature Planner plans add. Read-only.</summary>
[ApiController]
[Route("api/sprints/{sprintId:int}/planned-load")]
public class PlannedLoadController(PlannedLoadService load) : ControllerBase
{
    [HttpGet]
    public Task<PlannedLoadDto> Get(int sprintId, CancellationToken ct) => load.GetAsync(sprintId, ct);
}
