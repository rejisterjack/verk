/**
 * Query keys. Every key for one issue starts with the same prefix, so one
 * invalidation refreshes each of its panels after the editor saves.
 */
export const issueKeys = {
  all: (issueId: string) => ["issue", issueId] as const,
  activity: (teamId: string, issueId: string) =>
    ["issue", issueId, "activity", teamId] as const,
  comments: (teamId: string, issueId: string) =>
    ["issue", issueId, "comments", teamId] as const,
  links: (teamId: string, issueId: string) =>
    ["issue", issueId, "links", teamId] as const,
};
