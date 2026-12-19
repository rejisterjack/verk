import type { IssueTemplate } from "@/lib/generated/prisma/client";

export const templateInclude = {
  label: { select: { retiredAt: true, isGroup: true } },
  templateLabels: {
    where: { label: { retiredAt: null, isGroup: false } },
    select: { labelId: true },
    orderBy: { position: "asc" },
  },
} as const;
export function templateFields(
  row: IssueTemplate & {
    label?: { retiredAt: Date | null; isGroup: boolean } | null;
    templateLabels: { labelId: string }[];
  },
) {
  const { label, templateLabels, ...rest } = row;
  const labelIds = [
    ...new Set([
      ...(row.labelId && !label?.retiredAt && !label?.isGroup
        ? [row.labelId]
        : []),
      ...templateLabels.map((item) => item.labelId),
    ]),
  ];
  return { ...rest, labelId: labelIds[0] ?? null, labelIds };
}
export function templateLabels(ids: string[]) {
  const values = [...new Set(ids)];
  return {
    labelId: values[0] ?? null,
    templateLabels: {
      create: values
        .slice(1)
        .map((labelId, position) => ({ labelId, position })),
    },
  };
}
