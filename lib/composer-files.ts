import { MAX_ATTACHMENTS_PER_ISSUE } from "./attachment-files";

export function collectFiles(previous: File[], incoming: File[]) {
  const files = [...previous];
  const errors: string[] = [];

  for (const file of incoming) {
    if (file.size > 10 * 1024 * 1024) {
      errors.push(file.name + " exceeds 10 MB");
      continue;
    }
    if (files.length >= MAX_ATTACHMENTS_PER_ISSUE) {
      errors.push("At most " + MAX_ATTACHMENTS_PER_ISSUE + " files per issue");
      break;
    }
    files.push(file);
  }

  return { files, errors };
}

export async function uploadIssueFiles(
  teamId: string,
  issueId: string,
  files: File[],
) {
  const failed: File[] = [];
  const errors: string[] = [];

  for (const file of files) {
    try {
      const body = new FormData();

      body.append("file", file);
      const res = await fetch(
        `/api/teams/${teamId}/issues/${issueId}/attachments`,
        { method: "POST", credentials: "same-origin", body },
      );

      if (!res.ok) {
        const problem = await res.json().catch(() => null);

        throw new Error(problem?.error || "Upload failed");
      }
    } catch (error) {
      failed.push(file);
      errors.push(
        file.name +
          " — " +
          (error instanceof Error ? error.message : "Upload failed"),
      );
    }
  }

  return { failed, errors };
}
