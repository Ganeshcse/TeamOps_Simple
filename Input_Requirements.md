# Team Operations Simple – Requirements

## 1. Objective

Team Operations Simple monitors Epics, Features, Stories and Tasks of Azure DevOps (ADO) teams, tracks team capacity and leave, highlights delivery risks, and plans whether a feature can finish by its target date.

| # | Original requirement | Where it is delivered |
|---|---|---|
| 1 | Epic, Feature, Story and Task monitoring | Work Items, Monitored Items |
| 2 | Fetch all child items of an Epic, Feature or Story and monitor them | Work Items, Monitored Items |
| 3 | Add/select a resource and monitor the items assigned to them by sprint and team board | Sprint Monitor, Resources & Capacity |
| 4 | Select sprint, team and resource to monitor work items | Sprint Monitor |
| 5 | Insights: last modified, last updated, newly assigned tasks | Sprint Monitor, Monitored Items |
| 6 | Available days per sprint per resource, entered manually or uploaded from Excel | Resources & Capacity |
| 7 | Adhoc leave per resource per sprint, tasks at risk highlighted, easy per-person view | Adhoc Leaves, Sprint Monitor |
| 8 | Highlights a–e (see Sprint Monitor) | Sprint Monitor |
| 9 | Monitor burn-down towards a feature target date; contribution to a feature; velocity | Feature Planner, Monitored Items, Work Items, Velocity |
| 10 | Fetch all linked items and choose which to fetch | Work Items (Linked items) |
| 11 | Target date per feature, stories needing attention, resources to add, what-if planning, % effort allotted per resource per sprint | Feature Planner, Monitored Items |
| 12 | View logs inside the application | Logs |
| 13 | Risk stories for spill-over, by remaining capacity of the story and leftover capacity of the resource | Sprint Monitor (highlight c, capacity tab); story-level view is future scope |
| 14 | See what is really assigned to a resource in a sprint next to what Feature Planner plans would add (planned load by sprint dates and allocation %) | Planned vs Assigned |

### Process – How to do

The objective of Team Operations contains many small features for monitoring of features, epics that are assigned to team members and monitor daily burn down and ensure that the feature is be able to complete before the target end date.

## Monitoring 

### Work Item Monitoring, Fetching Details, Fetching Child Items, Fetching Selected Items, Monitoring Selected Items

### Team Member Monitoring, Adhoc Leave Planner Monitoring, Assigned Work Item Monitoring, Contribution to a Feature, Velocity Calculation

### Work Item Monitoring By Resource, By Sprint, Risk Stories for Spill-overs (By remaining capacity for story, available left over capacity for resource)

| Process area | Tab |
|---|---|
| Work item monitoring, fetching details, child items, selected items, monitoring selected items | Work Items, Monitored Items |
| Team member monitoring, assigned work items, contribution to a feature | Sprint Monitor, Work Items |
| Adhoc leave planner monitoring | Adhoc Leaves |
| Velocity calculation | Velocity |
| Monitoring by resource and by sprint; spill-over risk by remaining capacity of the story and leftover capacity of the resource | Sprint Monitor |
| Daily burn-down and completion before the target end date | Feature Planner, Monitored Items |
| Planned (Feature Planner) load next to real assignment per sprint | Planned vs Assigned |

## 2. Tech Stack

| Layer | Choice |
|---|---|
| Backend | ASP.NET Core Web API (controllers), .NET 11 |
| Frontend | Angular 22 (standalone components, signals, zoneless, lazy-loaded routes), TypeScript 6 |
| Database | SQL Server (local `.\SQLEXPRESS`, database `TeamOpsSimple`), created and managed with SSMS |
| Data access | ADO.NET (`Microsoft.Data.SqlClient`); **stored procedures only**, table-valued parameters for bulk writes; no inline SQL |
| Azure DevOps | REST API 7.1, **read-only**, PAT (Basic) authentication |
| Logging | Serilog: console + rolling daily file (`logs/teamops-.log`, 10 MB roll, 30 files kept); viewer in the app |
| Excel | ClosedXML (.xlsx read and template download) |
| Secrets/config | `appsettings.json` (rules, connection string); ADO URL, project and PAT in `dotnet user-secrets` |
| Source control | All DB objects saved as `.sql` under `database/` (tables, types, stored procedures, triggers, optional demo seed); `Deploy-Database.ps1` is idempotent |
| Dev setup | API `http://localhost:5011`, UI `http://localhost:4200` with `/api` proxied to the API |
| Background job | `AutoRefreshService` (hosted service): optional refresh of all monitored items every `Monitor:AutoRefreshMinutes` (0 = off, minimum 5); relies on the IIS app pool being always running |
| Hosting | IIS: one site serving API (in-process ASP.NET Core Module, app pool without managed code, always running) and the built Angular app from `wwwroot`; deployed and updated with `deploy/Deploy-IIS.ps1`; ADO settings as app pool environment variables; Windows authentication to SQL through the app pool identity with `EXECUTE` rights only |

Tech-stack rules: latest stable Angular and ASP.NET; the database is hosted locally; DB scripts are re-runnable (`IF NOT EXISTS` / `CREATE OR ALTER`).

## 3. Shared Rules (apply to every tab)

### 3.1 Calculation rules
- **Working days** = Monday–Friday minus public holidays (Resources & Capacity).
- **Hours per day**: 6.5 by default (`Monitor:HoursPerDay`); a resource can have its own value (e.g. 5.6).
- **Hours per story point**: 1 SP = 1 day = 6.5 h (`Monitor:HoursPerStoryPoint`). Story points are read from the work item itself (Epic, Feature, Story); any number is allowed.
- **Item classes**: Task = type `Task`; Container = `Epic`/`Feature`; Story = any other type. Done states: Closed, Done, Completed, Resolved. `Removed` items are ignored.
- **Planning window**: the first 2 working days of a sprint (`PlanningDays`). Work added later is flagged.
- Other thresholds (`appsettings.json → Monitor`): `StaleDays` 3, `NewAssignmentDays` 2, `NotStartedRiskRemainingShare` 0.4, `DefaultAllocationPct` 60, `StoryStaleDays` 7, `PlanRiskBuffer` 1.15, `AutoRefreshMinutes` 0 (off), `ChangeRetentionDays` 120.

### 3.2 Constraints
- ADO is **read-only**. Nothing (including plans and target dates) is ever written to ADO.
- The UI reads the **local database**. ADO is called only by explicit actions (Fetch, Sync, Refresh, Find linked items, name verification, Test connection). There are no notifications; data changes only when the user refreshes.
- The PAT stays in user-secrets and is never returned by the API, logged or committed.
- Single-user, local deployment; no authentication.
- Dates: sprint and plan dates are calendar dates; timestamps are stored in UTC.

### 3.3 Error handling (all tabs)
- API errors use `ProblemDetails`; the UI shows `title` as a toast.
- 400 invalid input · 404 not found · 409 ADO not configured · 502 ADO rejected the call (401 bad/expired PAT, 403 missing scope, other ADO error) · 503 database unavailable · 500 unexpected. All are written to the log (5xx as errors, 4xx as warnings).
- Network failure to the API shows "Cannot reach the TeamOps API".
- Required PAT scopes: Work Items (Read); Project & Team (Read).

### 3.4 Data stores
| Store | Contents | Written by |
|---|---|---|
| `Team`, `TeamAreaPath`, `Sprint` | Teams, area paths, iterations | Sync |
| `WorkItem` | Copy of fetched ADO items plus derived dates (sprint entry, assignment, parent link) | Sync, Work Items fetch, Linked items |
| `WorkItemLink` | Linked items the user chose to fetch | Linked items |
| `MonitoredItem` | Items the user monitors | Monitored Items |
| `WorkItemPlan`, `WorkItemPlanResource` | Target date, start, default %, people and % per item | Feature Planner, Monitored Items (read by Planned vs Assigned) |
| `Resource`, `ResourceTeam`, `ResourceSprintCapacity`, `PublicHoliday` | People, team membership, available days, holidays | Resources & Capacity |
| `AdhocLeave` | Leave per person, sprint and date | Adhoc Leaves |
| `AuditLog` | Insert/update/delete history of leave and capacity (triggers) | Database triggers |
| `SyncLog` | History of every ADO fetch | Sync service |
| `WorkItemChange` | Change feed: one row per detected change (what, old, new, who, when, read flag) | `usp_WorkItem_BulkUpsert` (every sync path), Changes (mark read) |
| `AutoRefreshState` | Result of the last scheduled refresh | Background refresh |
| Browser `localStorage` | Selected team and sprint | UI |

### 3.5 Cross-cutting future scope
Multi-user access with sign-in; scheduled background sync and change notifications (email/Teams); export of any table to Excel/PDF; configurable thresholds in the UI; support for other work-item templates through settings.

---

## 4. Sprint Monitor

### Features
- Select team, sprint and (optionally) a resource; see stories, tasks and resource capacity for that sprint.
- Highlight tiles (click to filter):
  - **a** Stories not closed as per SP, or task count above SP.
  - **b** Stories whose tasks overshoot the SP.
  - **c** Stories at risk of not completing by sprint end.
  - **d** Tasks added to a story after the planning window.
  - **e** Adhoc stories pulled in after the planning window.
  - Also: tasks at risk, newly assigned, stale.
- Stories / Tasks / Capacity tabs, each row showing its flags and the reason. Insights per row: last modified, modified by, assigned date.
- **Spill-over risk** (highlight c) combines the remaining work of a story's tasks with the leftover capacity of the assignee; the Capacity tab shows each resource's leftover capacity.
- Capacity per resource: total available hours, adhoc leave, net capacity, planned, current load, capacity left (original), capacity left (re-calculated), load %.

### Constraints
- Shows only what was last synced; the "last synced" time is displayed.
- The resource list belongs to the selected team; people with tasks or leave in the sprint are also listed.

### Logic
- **a** Story open and ((SP budget > 0 and hours done ≥ SP × 6.5) or (it has tasks and all are closed)); additionally tasks count > SP.
- **b** Forecast hours (done + remaining) of its tasks > SP × 6.5.
- **c** Story open and any of: sprint over; a task that does not fit the assignee's time-left capacity; no tasks and ≤ 40 % of the sprint left; not started and ≤ 40 % left.
- **d** Task linked to a story of this sprint after the planning window (parent-link date from revision history, else creation date).
- **e** Story entered the sprint after the planning window (sprint-entry date from revision history, else creation date).
- **Newly assigned**: assigned within 2 days. **Stale**: in-progress, not modified for 3+ days.
- **Capacity**: effective days = (days entered, else all weekdays) − holidays; total hours = effective days × hours/day; net = total − all adhoc leave hours; left (original) = net − Σ original estimates; left (re-calculated) = net − Σ (done + remaining).
- **Time-left capacity** = effective days × (working days left ÷ working days in sprint) − upcoming leave, in hours. Tasks are taken in-progress first, then by priority; a task is at risk when the running remaining work exceeds that capacity.

### Validations
- Sprint must exist (404). Resource filter is matched case-insensitively against assignee names.

### Failure modes
- Sprint never synced → empty lists; sync first.
- Revision history not synced → creation date is used for d and e, which can raise false flags.
- Sprint without dates → planning-window and time-left checks are skipped.
- Assignee name differs from the registered resource name → capacity is not matched (use the name verification on Resources & Capacity).

### Data save operations
None (calculated on read). Team/sprint choice is kept in the browser.

### Future scope
Dedicated spill-over view per story (remaining hours of the story against the combined leftover capacity of everyone assigned, today it is judged per task and per assignee); daily burn-down chart per sprint; snapshot of sprint scope on day 2 for exact scope-creep reporting; drill-down to the field changes of an item.

---

## 5. Work Items

### Features
- Enter an Epic, Feature or Story id → fetch it and **all descendants** from ADO; or show the stored copy without calling ADO.
- Hierarchy table: type, state, assignee, own SP and Σ story SP, hours done/left, progress, target date, link to ADO, ☆ add to monitoring.
- **Contribution** per person: tasks closed/total, hours done and left, SP owned/closed.
- **Linked items**: *Find linked items in Azure DevOps* lists the item's links (Related, Predecessor, Successor, Tested By, Duplicate, Parent, Child …) grouped by relationship with select-all per group; the user ticks what to fetch, optionally including children; fetched links are shown in a table (☆ add to monitoring per row, **Add all to monitoring** in the Item header, open tree, plan, forget).
- Shortcut to the Feature Planner.

### Constraints
- Only link types that point to work items are listed (attachments, hyperlinks, commits are excluded).
- At most 200 selected links per fetch and 500 items including children.
- Items outside the PAT's access are shown as "not accessible" and cannot be selected.

### Logic
- Fetch = WIQL recursive query on `Hierarchy-Forward` from the root, then batch read (200 per call), then upsert.
- **Roll-up**: stories contribute SP; tasks contribute hours; an Epic/Feature without pointed stories uses its own SP. Progress % = closed SP ÷ SP for containers, else closed stories ÷ stories, else hours done ÷ (done + left); a closed story/task = 100 %.
- Days to target is computed from the item's ADO target date.
- Fetching links: selected links are re-checked against the item's live links before saving.

### Validations
- Id is a positive integer. At least one link selected; selected links must exist on the item; limits above.

### Failure modes
- Id not found in ADO → 404; ADO not configured → 409; bad PAT/scope → 502.
- "Show stored copy" on an item never fetched → 404 "Fetch it first".
- Very large trees or the ADO WIQL limit (20 000 results) → incomplete fetch.

### Data save operations
`WorkItem` upsert (merge by id); `WorkItemLink` upsert; `MonitoredItem` insert when a fetched link is added to monitoring (one or all; items already monitored are skipped); forgetting a link deletes only the link row (the item stays); every fetch is recorded in `SyncLog`.

### Future scope
Fetch by WIQL query or area path; show link graph; include linked items in roll-ups and plans; compare two fetches to show what changed.

---

## 6. Monitored Items

### Features
- List of selected Epics/Features/Stories: state, owner, progress, SP (own and Σ stories), tasks and hours left, target date, plan status, insights, last activity.
- Everything below a monitored item is monitored with it; expand a row to see the child hierarchy (same table as Work Items) and refresh that item.
- **Target date** editable inline; **Plan** column shows status, projected finish, days vs target, stories needing attention, unassigned stories, resources to add, and a link to the planner.
- Insights: new child items in the last 7 days, newly assigned children, no change for 7+ days; overdue rows are highlighted.
- **Summary tiles** on top (All, Open, Closed, At risk, Late, Overdue, Unread changes, Not planned); a click filters the list by that tile, a second click removes it.
- **Four views** (remembered in the browser): *Table* (all columns), *Compact* (one short line per item, details on expand), *Cards* (a card per item with progress, target, plan result; "Children" opens the item in the table) and *Timeline* (bar from start – or the day monitoring began – to the target date, filled by progress, ◇ projected finish, red line = today, colour by plan result; items without a target date are listed below).
- **Sortable columns** (Item, State, Progress, Target date, Plan, Last activity): click once ascending, again descending, a third time back to the default order. Items without a value are always last. Sorting works inside groups.
- **Paging** (25 / 50 / 100 / All, default 50) with Prev/Next, "↑ Top", sticky table header and sticky group headers; the list scrolls inside its own panel. *Collapse all / Expand all* for groups.
- **Text search** (at least 2 characters) over the title, ID, note, assignee and tags of the monitored item **and of every fetched child item below it**. Matching words are highlighted and the matching children are listed under their monitored item.
- **Group by parent** (No grouping / Feature / Epic; remembered in the browser): one header row per Epic or Feature with the number of monitored items under it, collapsible. A parent that is **not monitored** is shown with a hollow ☆ and a "not monitored" tag; clicking ☆ fetches it (with its children) from Azure DevOps and adds it to monitoring. Items without such a parent are listed under "No Feature/Epic above these items"; items whose parent was never fetched under "Parent not fetched yet".
- **Filters** (applied in the browser): work item type, work item number (partial match), plan (planned = a saved plan with at least one person; not planned), plan result (On track, At risk, Late, No resources planned, No target date, No estimate, Complete), target date from/to. Shows "n of m shown"; one button clears all.
- A red **🔔 n change(s)** badge on a row opens the Changes page for that item (section 7).
- *Refresh all from Azure DevOps* (reports how many new changes it found); stop monitoring.

### Constraints
- Monitoring is per root item; children need not be added individually (a child may be added too).
- The target date set here belongs to TeamOps and does not change ADO.

### Logic
- Plan summary = the Feature Planner calculation of the saved plan, without what-if.
- Target shown = plan target, else the ADO target date (labelled "from Azure DevOps").
- Sorted: open items first, then by days to target.
- Parent of an item = the item itself if it is of the grouped type, else its nearest stored ancestor of that type (parents are read from the stored `ParentId` chain, up to 8 levels). Groups are sorted by title, unknown/none last. Filters apply first, so a group only counts the items that pass them.
- Target-date filter uses the target in use (plan target, else ADO); items without a target are excluded while a date filter is active.
- Search runs in the database on the stored copy (`usp_Monitored_Search`, case-insensitive, `%` and `_` are taken literally); results below the nearest monitored ancestor are attached to it. Paging is applied after filtering, grouping and sorting; changing any of them returns to page 1.
- Tiles count all monitored items (not only the filtered ones). "Not planned" = open and without a saved plan with people.

### Validations
- Only an item already fetched can be added (404 for a single add; counted as "not fetched" in a bulk add of at most 500 ids). Target date must be between years 2000 and 2100.

### Failure modes
- Search or Azure DevOps problems never block the list: a failed search request just stops the "searching…" indicator and the previous result stays; the search text is limited to 200 characters (400 above that or below 2).
- Plan summary cannot be calculated → the plan column stays empty and the error is logged; the list still loads.
- Refresh all runs item by item; an item that fails is counted and logged and the others continue; only if every item fails is the error shown.
- Removed or unreachable items in ADO keep their last stored data. A monitored item in state Removed is still listed (as closed).

### Data save operations
`MonitoredItem` (add/remove, optional note); `WorkItemPlan.TargetDate` through "set target"; refresh updates `WorkItem` and `SyncLog`.

### Future scope
Alert rules (e.g. no update for N days); grouping by feature/epic; note editing.

---

## 7. Changes

### Features
- Feed of what changed in the monitored items and everything below them: **state**, **assignee**, **story points**, **remaining hours**, **target date** (ADO), **sprint moved**, **title**, **moved to another parent**, **new child items**, **comment** (text added in the Discussion box, including links, with author) and **update** (any other edit such as description, links, tags or attachments, naming the fields that changed).
- Each entry shows the old → new value, the item, who changed it in Azure DevOps and when, when TeamOps detected it, and under which monitored item it falls. Grouped by day, newest first; unread entries have a blue dot.
- **Unread badge** on the sidebar item (refreshes every minute) and per monitored item on the Monitored Items page.
- Filters: unread only / all, monitored item (also reachable from the badge on Monitored Items), kind of change.
- **Read / unread**: a button on every row toggles that entry; *Mark all shown as read* and *Mark all shown as unread* at the top act on exactly the rows listed (so the filters count). A row you just changed stays in the list (greyed when read) until you reload or change a filter, so it can be undone. The sidebar badge updates at once.
- *Refresh from Azure DevOps* runs the same refresh as Monitored Items. Optional **automatic refresh** (`Monitor:AutoRefreshMinutes`); the page shows the last run and its result.

### Constraints
- Read-only toward Azure DevOps. Changes are found by comparing a fetch with what was stored, so only changes seen at a refresh are listed; several edits between two refreshes appear as one change (first value → last value).
- Not tracked as a field on purpose: completed hours, original estimate, priority, tags (too noisy). Such an edit still appears as a *Comment / update* entry when it is the only change.
- The item's state does not matter: Closed, Resolved, Done, Removed and open items are all refreshed and reported the same way.
- A comment added together with a tracked-field change in the same save (e.g. state and comment) is shown as the field change only.
- Only items under a monitored item are shown, and only changes detected after the item was added to monitoring.

### Logic
- Detection runs inside `usp_WorkItem_BulkUpsert` before the update, so every path (sprint sync, hierarchy fetch, refresh, linked items) records changes. Null-safe compare per tracked field.
- *New item*: not stored before, parent already stored, created within 14 days, and created after the monitored item was added. The first fetch of a whole tree therefore does not flood the feed.
- *Comment / update*: when an item's last-changed date moved but none of the tracked fields differ, an entry is stored with the previous date. During a monitored-item refresh the app reads the item's **revisions** (stable API 7.1, read-only) saved since then. New discussion text (`System.History`, HTML reduced to plain text, links kept) becomes a **Comment** entry with up to three comments (author and text, newest first); otherwise the entry stays an **Update** and names the changed fields ("Changed: Description, Links"). The lookup is limited to 40 items per refresh and is retried at the next refresh when it fails. Until it has run the entry reads "details are loaded at the next Refresh".
- Feed = changes joined to the monitored tree (nearest monitored ancestor is the "root"); an item under two monitored items is shown under the nearest one.
- Old entries are deleted after `ChangeRetentionDays` (120) at each refresh.
- Automatic refresh: checks every minute whether the interval has passed (the last run time is stored, so restarts do not refresh twice), skips when ADO is not configured, never stops on an error.

### Validations
- `top` is limited to 1–1000; mark-read accepts an optional change id and monitored item id.

### Failure modes
- ADO unreachable or PAT wrong: manual refresh shows the error; automatic refresh logs it and stores it as the last result. Unread count keeps its last value when the API is not reachable (no repeated error toasts).
- An item that cannot be refreshed does not stop the others (counted and logged).
- Revisions cannot be read (PAT without Work Items (Read), network) → the entry is still listed, shows "details are loaded at the next Refresh (check the Logs)" and the lookup is retried; a warning "Could not read the revisions of work item …" is logged.
- Items moved out from under a monitored item stop appearing in its feed (their "moved" entry shows under the new parent if that is monitored).

### Data save operations
`WorkItemChange` (insert by sync, `IsRead` update, purge), `AutoRefreshState` (last scheduled run).

### Future scope
Alert by e-mail or Teams message; notification rules (e.g. only state changes of Features); per-person digest; which fields changed in an update (from the revisions), attachments as a change kind.

---

## 8. Feature Planner

### Features
- Pick any fetched item (id or monitored list) and a team.
- Inputs: **target date**, start date (default today), **default allocation %**, and the people on the plan with an **allocation %** each (share of their sprint that goes to this work; the rest covers tech debt, production support, unplanned work).
- Output:
  - Remaining effort, capacity until target, projected completion, status, **resources to add**, recommendation sentence.
  - Table of **hours per sprint per person** with totals.
  - **What if**: each row is an independent experiment on the current plan (rows are not combined): the effect of removing one plan member or adding one other team member at the default %, compared with the current completion date; applied with one click. Removing the only person leaves nobody: no date, no change, 0 h capacity.
  - **Stories needing attention** with reasons.
  - Notes on assumptions.
- Save, discard, delete plan. A banner states the plan is local only.

### Constraints
- Nothing is written to ADO.
- Max 50 people per plan; horizon 366 days; 12 sprint columns plus one "outside known sprints" column.
- Plans of different items do not see each other: the same person can be fully allocated in several plans.

### Logic
- **Effort**: open tasks' remaining hours (else original − done); open stories without tasks and Epics/Features without children = SP × 6.5 h; unestimated tasks count as 0 and are reported.
- **Capacity per working day** = hours/day × allocation % × sprint factor − adhoc leave that day (scaled by allocation). Sprint factor = (days entered − sprint holidays) ÷ (working days), capped at 1; 1 when nothing is entered.
- **Projected completion** = first working day when cumulative capacity ≥ remaining effort. Days after the last synced sprint assume full availability.
- **Resources to add** = ⌈(remaining − capacity until target) ÷ hours one extra person gives until target at the default % ⌉ (default 6.5 h/day, no leave).
- **Status**: Complete · No estimate · No resources planned · No target date · Late (projection after target or none within a year) · At risk · On track.
- **Buffer rule**: capacity until the target must be at least remaining effort × `PlanRiskBuffer` (1.15, i.e. 15 % spare for estimate errors); below that the plan is **At risk** even though capacity covers the work (e.g. 19.5 h for 18 h = 8 % spare, 20.7 h wanted). Set `Monitor:PlanRiskBuffer` to 1.0 for no buffer. The tile and the recommendation show the hours wanted.
- **Needs attention** (open stories): Not assigned (no assignee on story or open tasks); Not closed as per SP (all tasks closed, or hours done ≥ SP budget); Not started; Not progressing (no update for 7 days); Tasks overshoot SP; Carried over (its sprint has ended). Informational: no story points, no tasks.
- Target in use = plan target, else ADO target date.

### Validations
- Default and per-person allocation: above 0 and at most 100; person only once; target not before start; dates in 2000–2100; team and people must exist; item must be fetched locally.

### Failure modes
- Item or children not fetched → 404.
- No team or no synced sprints → no sprint columns; all working days assumed.
- A planned person was deleted → ignored with a note.
- No estimates → status "No estimate"; no one planned → "No resources planned" with a suggested head-count.
- Not completing within 366 days → "not within a year".

### Data save operations
Save replaces the plan header and its people in one transaction (`WorkItemPlan`, `WorkItemPlanResource`). Calculation (what-if) saves nothing. Delete removes the plan and its people. Removing a resource deletes it from all plans (cascade).

### Future scope
Allocation that varies per sprint; one view of a person's load across all plans; saved baselines to track slippage over time; burn-up of actual vs planned; skill/role constraints; export of the plan.

---

## 9. Planned vs Assigned

### Features
- For the selected team and sprint, per person: **capacity**, **assigned** (real tasks), **planned** (Feature Planner), **to come** (planned and not yet assigned), combined load, free hours, and a bar showing assigned + to come against capacity.
- Expand a person to see the stories their tasks belong to (done / left hours) and the planned items (window, allocation %, days in the sprint, planned hours, already assigned, to come) with a link to the planner.
- Tiles: capacity, assigned, planned still to come, people over capacity, people over-booked on a day.
- A separate view: it does not change Sprint Monitor, Resources & Capacity or any data.

### Constraints
- Uses only saved plans with at least one person; closed items and plans without any target date (plan or ADO) are skipped and counted in a note.
- A plan is taken into account for a sprint only when its window overlaps the sprint dates.
- People of other teams appear only when they have tasks or planned hours in the sprint.

### Logic
- **Plan window** = start (plan start, else ADO start date, else today) to target (plan target, else ADO target date).
- **Planned hours** in a sprint = allocation % × the person's capacity on the sprint working days inside the window (hours per day × availability factor − adhoc leave on that day). A plan that starts in this sprint and ends in the next therefore contributes only the days that fall in each sprint.
- **Assigned** = done + remaining hours of the person's tasks in the sprint (same scope rules as Sprint Monitor).
- **To come** = planned − hours of the person's tasks under the same planned item (avoids double counting), at least 0. Combined = assigned + to come.
- **Capacity** = (days entered, else all weekdays − holidays) × hours per day − adhoc leave hours.
- **Peak day** = highest sum of allocation % of the plans that cover the same day; above 100 % the person is over-booked on that day even when the sprint total looks fine.

### Validations
- Sprint must exist (404) and have start and finish dates (400).

### Failure modes
- Capacity 0 (no days entered, holidays) with work or plans → shown as "no capacity in this sprint".
- Plans without start date assume they start today, so past sprints show no planned hours for them.
- A person not registered on Resources & Capacity is listed as "not registered" with default hours and no leave or plans.
- Same person in several plans with overlapping windows shows a peak above 100 %.

### Data save operations
None (read-only calculation).

### Future scope
Weekly/daily heat-map; per-story planned effort (not just per plan item); filter by person or plan; planner-side warning when a person is over-booked by other plans.

---

## 10. Resources & Capacity

### Features
- **Team members**: add (name verified against ADO), edit hours/day, remove from team, delete.
- **Name verification**: each name shows Verified, Suggested (with the exact ADO name to adopt in one click) or Not found.
- **Public holidays**: add/delete; deducted from everyone's available days.
- **Available days per sprint**: manual entry per person, or **Excel upload** (template download); shows entered days, holiday deduction, effective days and total hours.
- Unregistered assignees found in the sprint can be added to the team.

### Constraints
- Resources belong to teams (a person can be in several teams); capacity is per person per sprint.
- Resource names are unique (an existing name is re-used).
- Excel: `.xlsx` only, ≤ 2 MB, first sheet; columns found by header text (name/resource/member, days) else columns A and B.
- Entered days are before the holiday deduction.

### Logic
- Name match: token-based score (same words = 1, subset = 0.9, otherwise overlap); sources are people seen on synced work items and members of the team in ADO (cached 30 min; falls back to all teams on request). Raw identity ids are ignored.
- Effective days = entered (else all weekdays) − holidays on weekdays in the sprint; weekend holidays are ignored. Hours = effective days × hours/day (personal value, else 6.5).

### Validations
- Name required, ≤ 200 characters; hours/day above 0 and ≤ 24; available days 0–60; holiday name required, ≤ 200; sprint and team must exist.
- Excel row is skipped with a warning when the name is empty or too long, days are not a number or outside 0–60, or the name is duplicated in the file.

### Failure modes
- ADO not configured or unreachable → names are checked against local data only and the result says it was not live-checked.
- Invalid or empty workbook → 400 with reason; row-level problems are listed as warnings while valid rows are saved.
- Deleting a resource removes its capacity, leave and plan membership; the UI asks for confirmation and mentions capacity and leaves.
- Typed name differs from the ADO name → the person's items do not match their capacity until the name is corrected.

### Data save operations
`Resource`, `ResourceTeam`, `PublicHoliday` (add/update/delete); `ResourceSprintCapacity` (upsert, source Manual or Excel; Excel import creates unknown resources and adds them to the team); changes to capacity are written to `AuditLog` by triggers.

### Future scope
Per-day or per-week availability; recurring holidays and country calendars; import of leave/capacity from ADO capacity API; part-time percentages; bulk name correction.

---

## 11. Adhoc Leaves

### Features
- Add leave for a resource on a date in a sprint (full or half day, optional reason).
- Per-sprint **calendar** and list; **per-person** list across sprints; delete.
- Leave feeds capacity and risk in Sprint Monitor and Feature Planner.

### Constraints
- Follows the selected team's members and sprint.
- Leave is stored per date; there is no limit on entries per person per day.

### Logic
- Leave hours = days × the person's hours/day.
- Sprint Monitor: net capacity subtracts all leave in the sprint; time-left capacity subtracts leave from today onward, which marks tasks at risk.
- Feature Planner: leave on a date reduces that day's contribution (scaled by allocation).

### Validations
- Days above 0 and at most 1 (0.5 = half day); date inside the sprint; sprint and resource must exist; reason ≤ 500.

### Failure modes
- Two entries for the same person and date add up and can exceed one day (not blocked).
- Leave on a weekend or public holiday is accepted and still deducted in the sprint total.
- Deleting a resource deletes its leaves.

### Data save operations
`AdhocLeave` insert/delete; every change is recorded in `AuditLog` by triggers.

### Future scope
Block duplicate/overlapping leave and weekend/holiday dates; leave ranges and recurring leave; planned (non-adhoc) leave categories; import from an HR calendar.

---

## 12. Velocity

### Features
- For the selected team: committed vs completed story points for the last N sprints (default 6, 1–20), average of finished sprints and average of the last three, with chart and table.

### Constraints
- Based on current sprint membership of stories (iteration path), so "committed" is the scope as of the last sync, not on day 1.
- Only sprints that have started are used; averages use finished sprints that contain stories.

### Logic
- Committed = Σ SP of stories in the sprint; completed = Σ SP of those in a done state.

### Validations
- Sprint count is clamped to 1–20; team must have synced sprints.

### Failure modes
- Sprints not synced → empty chart; stories without SP count as 0 and lower the velocity.

### Data save operations
None.

### Future scope
Scope snapshot at sprint start; velocity per person; forecast of completion dates from velocity; trend and confidence range.

---

## 13. Sync & Settings

### Features
- Connection status (organization, project, whether a PAT is set; the PAT is never shown); **Test connection**.
- Sync teams; sync a team's sprints and area paths; sync a sprint's work items (with or without revision history); recent sync history; the log folder path.
- Setup help for user-secrets.

### Constraints
- Configuration: `Ado:OrganizationUrl`, `Ado:Project`, `Ado:Pat` (project may be pasted URL-encoded; it is normalised).
- ADO calls time out after 100 s; WIQL returns at most 20 000 items.

### Logic
- Sprint sync: items in the sprint's iteration within the team's area paths (excluding Removed) → child tasks in other iterations → two levels of parents (task → story → feature) → revision history (6 in parallel) to derive sprint-entry, assignment and parent-link dates (start of the current unbroken value).

### Validations
- Team and sprint ids must exist (404); ADO must be configured (409).

### Failure modes
- Bad/expired PAT or missing scope → 401/403 shown as 502 with an explanation.
- A revision call fails → that item is skipped with a warning, others continue; the sync still succeeds.
- Whole sync fails → recorded as Failed in the history with the message.
- Wrong project name → no teams are found.

### Data save operations
`Team`, `TeamAreaPath`, `Sprint` (upsert); `WorkItem` (bulk merge via table-valued parameter) and derived dates; `SyncLog` (start, finish, status, count, message).

### Future scope
Incremental sync using changed-date; scheduled sync; sync progress indicator; connection through OAuth instead of a PAT.

---

## 14. Logs

### Features
- List the rolling log files; view one with newest entries first; filter by level (Verbose to Fatal) and text; choose how many entries to show; multi-line entries (stack traces) stay together.
- Each level shows how many entries the **selected file** holds, e.g. *Error (4) · Warning (10) · Info (1326)*; the numbers change when another file is selected.

### Constraints
- Read-only; only files named `*.log` inside the application's `logs` folder can be opened; the file is read while Serilog is still writing to it.
- Daily rolling, 10 MB size roll, 30 files retained. Entries are capped at 5 000 per request.

### Logic
- Each entry starts with a timestamp and level; following lines belong to the same entry.
- Level counts cover the whole file and ignore the level, text and "show" filters (so they stay a stable overview); they are returned with every read of the file.

### Validations
- File name must match letters, digits, `.`, `_`, `-` and end in `.log`; no path separators or `..` (400). Missing file → 404.

### Failure modes
- No logs folder yet → empty list. Very large files load slowly (the whole file is parsed).

### Data save operations
None in the database; log files are written by Serilog.

### Future scope
Live tail; download; link from a toast error to its log entry; configurable retention.
