# Desktop workflows

## Move issues into Verk

Open **Settings / Import and export** for the destination team as an administrator.

### CSV

Paste CSV into **CSV data**. Select **Use custom column names** if your headers differ. Map a title and, when available, a stable source ID, description, status and priority. Use a source ID that is unique across imports into the same team.

```csv
Title,Status,Priority,ID
Review release notes,TODO,HIGH,release-01
Verify installer,TODO,NORMAL,release-02
```

Choose **Preview CSV** and fix any reported rows before selecting **Import issues**. The service limits input to 5 MiB, 5,000 rows and 64 columns. Replaying a mapped source ID skips the existing issue and preserves local edits.

### Linear

Sign in as an administrator of both the workspace and destination team. Under **Import from Linear**, enter a personal API key with read access. Choose **List teams** and select the source, or enter its ID. Discovery and import contact Linear. Verk retains the encrypted key until the run completes or is cancelled.

Each committed page has a checkpoint. Pause or resume a run, retry a failed page or cancel the run. Cancellation retains already imported issues. Open **Scope and reconciliation** to review source coverage, checkpoints and notices.

On replay, Verk checks the source team, source timestamp and local issue revision. A newer source issue can update the title, description, workflow category and priority. An archived or trashed source can archive the local issue. Verk skips older snapshots and reports missing baselines, local edits and deletions for review. Check creator attribution, embedded media and relationships in the destination before retiring the original workspace.

### GitHub

Use a connected repository mapped to the destination team. Preview the import to check the issue count and excluded pull requests. Each successful import saves the issue with its source mapping. A retry skips that repository and issue number, preserving changes made in Verk. Importing does not write to the repository.

## Save a team archive

Choose **Prepare ZIP** under **Export team data**. Keep the app running while the background job completes. Use **Download ZIP** from the same administrator account within 24 hours. The local file limit is 25 MiB.

To restore a version 2 ZIP, sign in as owner of an empty team. Select **Restore a team archive** and **Preview restore**. Check issue, comment, relation, label, project, cycle, document and attachment counts. Review unresolved links, skipped external files and the SHA-256 digest before applying the same archive. Restored documents use a restricted space and cycles start inactive. Assignments, permissions and external files are excluded.

Use [encrypted PostgreSQL and object backups](cloud.md) for disaster recovery. The CLI restores a trusted backup to a new database and private bucket. A team ZIP cannot restore a device or its credentials.

## Review workspace usage

In the workspace directory, owners and administrators can review member, team, issue and attachment byte totals. Leave a field blank to remove its limit. Use **Review limits** to check which resources would have no remaining capacity, then **Confirm limits**. Disabling enforcement preserves data. Monthly additions cover recorded events since limits were configured. Deleting an item frees capacity while its original addition remains in the monthly history.

## Reuse project phases

Open a project in **Projects**. Workspace administrators can select **New template**, enter a name and define the ordered phases and goals. Select a saved template and choose **Append phases** to add independent copies to the project. Editing or deleting the template preserves existing project phases.

## Schedule an issue

Open the issue drawer. Set a personal reminder and optionally add a note. You can reschedule or cancel it before delivery. To repeat a team-visible issue, select the frequency, interval and first occurrence, then choose **Start series**.

Each occurrence creates a new to-do issue with the source title, description, priority, project, labels and eligible assignee. Pause, resume or stop the series from the source issue. Archiving or transferring the source clears its reminders and pauses recurrence. Jobs run while the local service is open.

## Work with coding agents

Open **Coding agents**. Set **Token limit** between 256 and 128,000, then select **Create team brief**. The brief includes up to 50 accessible issues. Review the estimated token count and number of shortened sources. Use the raw view to inspect the Markdown before sharing it. A saved snapshot retains its original content when an issue is edited.

**Issue proposals** lists up to 100 changes for the selected status. Review the current issue, the reason for the change and the proposed fields. A team administrator can choose **Approve and apply** or **Reject proposal**. If the issue has changed, reject the stale proposal and ask the agent for a fresh one. Check the **Failed** filter if an update could not be applied.
