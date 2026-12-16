"use client";

import { Button, Checkbox, Input, Label, TextField } from "@heroui/react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import {
  deleteInsightReportAction,
  saveInsightReportAction,
} from "@/lib/actions/insight-reports";

const compactInput = "!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none";

type Report = {
  id: string;
  name: string;
  measure: string;
  dimension: string;
  filter: string;
  shared: boolean;
  mine: boolean;
};

/** Saved reports for the insights builder: click one to run it, save the current query as a new one. */
export function InsightReports({
  teamSlug,
  reports,
  current,
  canSave,
  isAdmin,
}: {
  teamSlug: string;
  reports: Report[];
  current: { measure: string; dimension: string; filter: string };
  canSave: boolean;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function hrefFor(report: Pick<Report, "measure" | "dimension" | "filter">) {
    const params = new URLSearchParams({
      measure: report.measure,
      dimension: report.dimension,
    });

    if (report.filter) params.set("filter", report.filter);

    return `/t/${teamSlug}/insights/builder?${params}`;
  }

  return (
    <section className="space-y-3 rounded-xl border border-separator bg-overlay p-4 text-[12px] shadow-sm">
      <h2 className="text-[13px] font-semibold text-foreground">
        Saved reports
      </h2>
      {reports.length === 0 ? (
        <p className="text-muted">None yet. Run a query, then save it below.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {reports.map((report) => (
            <li
              key={report.id}
              className="inline-flex items-center gap-1 rounded-md border border-separator bg-surface px-2 py-1"
            >
              <NextLink
                className="font-medium hover:text-accent"
                href={hrefFor(report)}
              >
                {report.name}
              </NextLink>
              {!report.shared ? (
                <span className="text-[11px] text-muted">private</span>
              ) : null}
              {report.mine || isAdmin ? (
                <Button
                  isIconOnly
                  aria-label={`Delete ${report.name}`}
                  className="h-6 w-6 min-w-0 text-muted hover:text-danger"
                  isDisabled={pending}
                  size="sm"
                  variant="ghost"
                  onPress={() =>
                    startTransition(async () => {
                      const result = await deleteInsightReportAction(
                        teamSlug,
                        report.id,
                      );

                      if ("error" in result) setError(result.error ?? null);
                      else router.refresh();
                    })
                  }
                >
                  ×
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canSave ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = new FormData(form);

            data.set("measure", current.measure);
            data.set("dimension", current.dimension);
            data.set("filter", current.filter);
            setError(null);
            startTransition(async () => {
              const result = await saveInsightReportAction(teamSlug, data);

              if ("error" in result) setError(result.error ?? null);
              else {
                form.reset();
                router.refresh();
              }
            });
          }}
        >
          <TextField isRequired className="w-44" name="name">
            <Label className="sr-only">Name this report</Label>
            <Input
              className={compactInput}
              maxLength={80}
              placeholder="Name this report"
            />
          </TextField>
          <Checkbox
            defaultSelected
            className="inline-flex flex-row items-center gap-2"
            name="shared"
            value="on"
          >
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Label className="!text-[12px] !font-medium text-muted">
                Share with the team
              </Label>
            </Checkbox.Content>
          </Checkbox>
          <Button
            className="h-7 px-2 text-[12px]"
            isDisabled={pending}
            size="sm"
            type="submit"
            variant="outline"
          >
            Save this query
          </Button>
        </form>
      ) : null}
      {error ? (
        <p className="text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
