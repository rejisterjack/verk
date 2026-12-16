"use client";

import {
  onlineManager,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Button, Label, TextArea, TextField, toast } from "@heroui/react";
import { useState } from "react";

import { ReactionBar } from "@/components/reaction-bar";
import { QueryView } from "@/components/ui/states";
import { MAX_COMMENT_DEPTH } from "@/lib/comment-depth";
import { apiFetch, describeError } from "@/lib/api-fetch";
import { issueKeys } from "@/lib/query-keys";

type Comment = {
  id: string;
  body: string;
  createdAt: string;
  parentId?: string | null;
  author: { id: string; name: string | null; email: string };
  reactions?: { userId: string; emoji: string }[];
};

type CommentsResponse = { comments: Comment[] };

/** Either handed to the offline outbox (shown at once, sent later) or posted. */
type Posted = { queued: false } | { queued: true; comment: Comment };

export function IssueComments({
  teamId,
  issueId,
  currentUserId,
}: {
  teamId: string;
  issueId: string;
  currentUserId?: string;
}) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const path = `/api/teams/${teamId}/issues/${issueId}/comments`;
  const key = issueKeys.comments(teamId, issueId);

  const query = useQuery({
    queryKey: key,
    queryFn: () => apiFetch<CommentsResponse>(path),
  });
  const comments = query.data?.comments ?? [];

  const post = useMutation({
    mutationFn: async (input: {
      text: string;
      parentId?: string;
    }): Promise<Posted> => {
      const { isOfflineEnabled } = await import("@/lib/offline/feature");

      if (isOfflineEnabled()) {
        const { queueCommentLocal } =
          await import("@/lib/offline/issue-repository");

        await queueCommentLocal(
          teamId,
          issueId,
          input.text,
          input.parentId ?? null,
        );

        return {
          queued: true,
          comment: {
            id: `tmp-${Date.now()}`,
            parentId: input.parentId ?? null,
            body: input.text,
            createdAt: new Date().toISOString(),
            author: { id: "", name: "You", email: "" },
          },
        };
      }

      await apiFetch(path, {
        method: "POST",
        json: { body: input.text, parentId: input.parentId ?? null },
      });

      return { queued: false };
    },
    onSuccess: async (result) => {
      // The box is only cleared once the comment is stored or sent.
      setBody("");
      setReplyBody("");
      setReplyTo(null);

      if (result.queued) {
        queryClient.setQueryData<CommentsResponse>(key, (current) =>
          current
            ? { comments: [...current.comments, result.comment] }
            : current,
        );
        // The outbox sends it from here: right away when online, later when not.
        toast.success("Comment added", {
          description: onlineManager.isOnline()
            ? "Syncing to the server."
            : "You're offline, so it will be sent when you reconnect.",
        });

        return;
      }

      toast.success("Comment posted");
      await queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (error) =>
      // A failed post used to clear the box anyway, losing what was typed.
      toast.danger("Comment wasn't posted", {
        description: `${describeError(error)} Your text is still in the box.`,
      }),
  });

  const remove = useMutation({
    mutationFn: (commentId: string) =>
      apiFetch(path, { method: "DELETE", json: { commentId } }),
    onSuccess: async () => {
      toast.success("Comment deleted");
      await queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (error) =>
      toast.danger("Comment wasn't deleted", {
        description: describeError(error),
      }),
  });

  async function toggleReaction(comment: Comment, emoji: string) {
    const active = !(comment.reactions ?? []).some(
      (reaction) =>
        reaction.userId === currentUserId && reaction.emoji === emoji,
    );
    const withToggled = (list: Comment[]) =>
      list.map((item) =>
        item.id !== comment.id
          ? item
          : {
              ...item,
              reactions: active
                ? [
                    ...(item.reactions ?? []),
                    { userId: currentUserId ?? "current-user", emoji },
                  ]
                : (item.reactions ?? []).filter(
                    (reaction) =>
                      !(
                        reaction.userId === currentUserId &&
                        reaction.emoji === emoji
                      ),
                  ),
            },
      );
    const previous = queryClient.getQueryData<CommentsResponse>(key);

    // The bar flips at once and is put back if the request fails.
    queryClient.setQueryData<CommentsResponse>(key, (current) =>
      current ? { comments: withToggled(current.comments) } : current,
    );

    try {
      const { queueReactionState } =
        await import("@/lib/offline/resource-repository");
      const queued = await queueReactionState({
        teamId,
        issueId,
        commentId: comment.id,
        emoji,
        active,
      });

      if (!queued) {
        await apiFetch(`/api/teams/${teamId}/issues/${issueId}/reactions`, {
          method: "POST",
          json: { commentId: comment.id, emoji, active },
        });
        await queryClient.invalidateQueries({ queryKey: key });
      }
    } catch (error) {
      queryClient.setQueryData(key, previous);
      toast.danger("Reaction wasn't saved", {
        description: describeError(error),
      });
    }
  }

  function renderReplies(parentId: string, depth: number) {
    const replies = comments.filter((reply) => reply.parentId === parentId);

    if (!replies.length) return null;

    return (
      <ul className="mt-3 space-y-2 border-l border-separator pl-3">
        {replies.map((reply) => (
          <li key={reply.id}>
            <p className="text-xs text-muted">
              {reply.author.name ?? reply.author.email}
            </p>
            <p className="whitespace-pre-wrap">{reply.body}</p>
            {!reply.id.startsWith("tmp-") && depth < MAX_COMMENT_DEPTH ? (
              <Button
                className="mt-1 h-5 px-1 text-xs text-muted hover:text-foreground"
                size="sm"
                variant="ghost"
                onPress={() =>
                  setReplyTo((current) =>
                    current === reply.id ? null : reply.id,
                  )
                }
              >
                Reply
              </Button>
            ) : null}
            {replyTo === reply.id && depth < MAX_COMMENT_DEPTH ? (
              <div className="mt-2 flex flex-col gap-2">
                <TextField
                  name="nested-reply"
                  value={replyBody}
                  onChange={setReplyBody}
                >
                  <Label>Reply</Label>
                  <TextArea placeholder="Reply…" rows={2} />
                </TextField>
                <Button
                  isDisabled={post.isPending || !replyBody.trim()}
                  size="sm"
                  type="button"
                  onPress={() =>
                    post.mutate({ text: replyBody, parentId: reply.id })
                  }
                >
                  {post.isPending ? "Posting…" : "Reply"}
                </Button>
              </div>
            ) : null}
            {renderReplies(reply.id, depth + 1)}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section className="mt-6 border-t border-separator pt-5">
      <h2 className="text-[13px] font-semibold text-foreground">Comments</h2>
      <QueryView
        empty={<p className="mt-2 text-[12px] text-muted">No comments yet.</p>}
        isEmpty={(data) => data.comments.length === 0}
        loading={{ label: "Loading comments", rows: 2 }}
        query={query}
      >
        {(data) => (
          <ul className="mt-3 space-y-3">
            {data.comments
              .filter((comment) => !comment.parentId)
              .map((c) => (
                <li
                  key={c.id}
                  className="rounded-lg border border-separator p-3 text-sm"
                >
                  <p className="text-xs text-muted">
                    {c.author.name ?? c.author.email} ·{" "}
                    {new Date(c.createdAt).toLocaleString()}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap">{c.body}</p>
                  <ReactionBar
                    currentUserId={currentUserId}
                    disabled={c.id.startsWith("tmp-")}
                    reactions={c.reactions ?? []}
                    onToggle={(emoji) => void toggleReaction(c, emoji)}
                  />
                  {!c.id.startsWith("tmp-") ? (
                    <div className="mt-2 flex gap-3">
                      <Button
                        className="h-5 px-1 text-xs text-muted hover:text-foreground"
                        size="sm"
                        variant="ghost"
                        onPress={() =>
                          setReplyTo((current) =>
                            current === c.id ? null : c.id,
                          )
                        }
                      >
                        Reply
                      </Button>
                      <Button
                        className="h-5 px-1 text-xs text-danger"
                        isDisabled={remove.isPending}
                        size="sm"
                        variant="ghost"
                        onPress={() => remove.mutate(c.id)}
                      >
                        {remove.isPending && remove.variables === c.id
                          ? "Deleting…"
                          : "Delete"}
                      </Button>
                    </div>
                  ) : null}
                  {renderReplies(c.id, 2)}
                  {replyTo === c.id ? (
                    <div className="mt-3 flex flex-col gap-2">
                      <TextField
                        name="reply"
                        value={replyBody}
                        onChange={setReplyBody}
                      >
                        <Label className="!text-[12px] !font-medium !text-muted">
                          Reply
                        </Label>
                        <TextArea
                          className="!text-[13px]"
                          placeholder="Reply…"
                          rows={2}
                        />
                      </TextField>
                      <div>
                        <Button
                          className="h-7 px-2.5 text-[12px] font-medium"
                          isDisabled={post.isPending}
                          size="sm"
                          type="button"
                          onPress={() =>
                            post.mutate({ text: replyBody, parentId: c.id })
                          }
                        >
                          {post.isPending ? "Posting…" : "Reply"}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              ))}
          </ul>
        )}
      </QueryView>
      <div className="mt-4 flex flex-col gap-2">
        <TextField name="body" value={body} onChange={setBody}>
          <Label className="!text-[12px] !font-medium !text-muted">
            Comment
          </Label>
          <TextArea
            className="!text-[13px]"
            placeholder="Leave a comment…"
            rows={3}
          />
        </TextField>
        <div>
          <Button
            className="h-7 px-3 text-[12px] font-medium"
            isDisabled={post.isPending || !body.trim()}
            size="sm"
            type="button"
            onPress={() => post.mutate({ text: body })}
          >
            {post.isPending ? "Posting…" : "Comment"}
          </Button>
        </div>
      </div>
    </section>
  );
}
