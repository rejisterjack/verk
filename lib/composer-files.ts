/**
 * File handling for the issue composer. The pieces are shared with the rich
 * editor (`lib/rich-editor/attachments`); this module keeps the composer's
 * contract: collect files under the issue's limits, upload them to one issue
 * and report exactly which files failed so only those are retried.
 */
export { collectFiles } from "@/lib/rich-editor/attachments";
import { collectFiles, uploadWithProgress } from "@/lib/rich-editor/attachments";

export async function uploadIssueFiles(
  teamId: string,
  issueId: string,
  files: File[],
  onProgress?: (file: File, sent: number, total: number) => void,
) {
  const failed: File[] = [];
  const errors: string[] = [];

  for (const file of files) {
    const result = await uploadWithProgress(
      `/api/teams/${teamId}/issues/${issueId}/attachments`,
      file,
      {
        onProgress: (sent, total) => onProgress?.(file, sent, total),
      },
    );

    if (result.ok) continue;
    failed.push(file);
    errors.push(
      file.name + " — " + (result.message || "Upload failed"),
    );
  }

  return { failed, errors };
}

export { collectFiles as collectComposerFiles };
