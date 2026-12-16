"use client";

import type { Key } from "@heroui/react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Label, TextField, toast } from "@heroui/react";
import { useState } from "react";

import { SelectField } from "@/components/ui/select-field";
import { QueryView } from "@/components/ui/states";
import { apiFetch, describeError } from "@/lib/api-fetch";
import { issueKeys } from "@/lib/query-keys";

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

type Link = {
  id: string;
  kind: string;
  url: string;
  title?: string;
  description?: string;
  checkName?: string;
  checkStatus?: string;
  checkUrl?: string;
  deployEnvironment?: string;
  deployStatus?: string;
  deployUrl?: string;
};

type LinksResponse = { links: Link[] };

export function IssueLinks({
  teamId,
  issueId,
}: {
  teamId: string;
  issueId: string;
}) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<Key>("figma");
  const [url, setUrl] = useState("");
  const path = `/api/teams/${teamId}/issues/${issueId}/links`;
  const key = issueKeys.links(teamId, issueId);

  const query = useQuery({
    queryKey: key,
    queryFn: () => apiFetch<LinksResponse>(path),
  });

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: key });
  }

  // Adding and removing each report how they went; a failure used to look
  // exactly like success, and a failed add still cleared the URL.
  const add = useMutation({
    mutationFn: () =>
      apiFetch(path, { method: "POST", json: { kind: String(kind), url } }),
    onSuccess: async () => {
      setUrl("");
      toast.success("Link added");
      await refresh();
    },
    onError: (error) =>
      toast.danger("Link wasn't added", { description: describeError(error) }),
  });

  const remove = useMutation({
    mutationFn: (id: string) =>
      apiFetch(path, { method: "DELETE", json: { id } }),
    onSuccess: async () => {
      toast.success("Link removed");
      await refresh();
    },
    onError: (error) =>
      toast.danger("Link wasn't removed", {
        description: describeError(error),
      }),
  });

  return (
    <section className="mt-6 border-t border-separator pt-5">
      <h2 className="text-[13px] font-semibold text-foreground">Links</h2>
      <div className="mt-2">
        <QueryView
          empty={<p className="text-[12px] text-muted">No links yet.</p>}
          isEmpty={(data) => data.links.length === 0}
          loading={{ label: "Loading links", rows: 2 }}
          query={query}
        >
          {(data) => (
            <ul className="space-y-1 text-sm">
              {data.links.map((link) => (
                <li
                  key={link.id}
                  className="rounded-lg border border-separator px-3 py-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <a
                      className="min-w-0"
                      href={link.url}
                      rel="noreferrer"
                      target="_blank"
                    >
                      <p className="text-[11px] uppercase tracking-wide text-muted">
                        {link.kind} · {hostOf(link.url)}
                      </p>
                      <p className="font-medium text-accent">
                        {link.title || link.url}
                      </p>
                      {link.description ? (
                        <p className="text-[12px] text-muted">
                          {link.description}
                        </p>
                      ) : null}
                      {link.checkStatus ? (
                        <p className="text-[12px] text-muted">
                          Check {link.checkName}: {link.checkStatus}
                        </p>
                      ) : null}
                      {link.deployStatus ? (
                        <p className="text-[12px] text-muted">
                          Deploy {link.deployEnvironment}: {link.deployStatus}
                        </p>
                      ) : null}
                    </a>
                    <Button
                      isDisabled={remove.isPending}
                      size="sm"
                      variant="danger"
                      onPress={() => remove.mutate(link.id)}
                    >
                      {remove.isPending && remove.variables === link.id
                        ? "Removing…"
                        : "Remove"}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </QueryView>
      </div>
      <div className="mt-3 grid grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(7rem,9rem)_minmax(0,1fr)_auto]">
        <SelectField
          fullWidth
          label="Kind"
          name="linkKind"
          options={[
            { id: "figma", label: "Figma" },
            { id: "sentry", label: "Sentry" },
            { id: "link", label: "Link" },
          ]}
          size="sm"
          value={kind}
          onChange={(selected) => setKind(selected ?? "figma")}
        />
        <TextField fullWidth name="url" value={url} onChange={setUrl}>
          <Label className="!text-[12px] !font-medium !text-muted">URL</Label>
          <Input
            className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none"
            placeholder="https://"
          />
        </TextField>
        <Button
          className="h-7 px-2.5 text-[12px] font-medium"
          isDisabled={add.isPending || !url.trim()}
          size="sm"
          type="button"
          variant="secondary"
          onPress={() => add.mutate()}
        >
          {add.isPending ? "Adding…" : "Add"}
        </Button>
      </div>
    </section>
  );
}
