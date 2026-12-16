"use client";

/** The page as a .docx, generated in the browser from the Markdown already on screen. */
export function KnowledgeWordExport({
  title,
  body,
  label,
}: {
  title: string;
  body: string;
  label: string;
}) {
  return (
    <button
      className="mt-1 flex min-h-6 items-center text-[12px] font-medium text-accent hover:underline"
      type="button"
      onClick={async () => {
        const { docxFileName, markdownToDocx } =
          await import("@/lib/knowledge/docx");
        const url = URL.createObjectURL(
          new Blob([markdownToDocx(body, { title }) as BlobPart], {
            type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          }),
        );
        const link = document.createElement("a");

        link.href = url;
        link.download = docxFileName(title);
        link.click();
        URL.revokeObjectURL(url);
      }}
    >
      {label}
    </button>
  );
}
