import { Markdown } from "@tiptap/markdown";
import { Placeholder } from "@tiptap/extension-placeholder";
import StarterKit from "@tiptap/starter-kit";
import { Table } from "@tiptap/extension-table";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableRow } from "@tiptap/extension-table-row";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";

/**
 * The one extension set every editor surface uses: the Tiptap editor component
 * AND the Markdown round-trip test suite. Keeping it in a DOM-free module means
 * the tests construct exactly the schema the product runs — a regression in the
 * pinned Tiptap release fails CI before users see it.
 *
 * `undoRedo: false` is passed only when realtime collaboration is live (the Yjs
 * doc brings its own shared history; local undo would diverge).
 */
export function buildKnowledgeExtensions(options: { undoRedo?: false } = {}) {
  return [
    StarterKit.configure({
      link: { openOnClick: false },
      heading: { levels: [1, 2, 3, 4] },
      undoRedo: options.undoRedo,
    }),
    Markdown,
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({
      placeholder: "Write in Markdown — or switch to Source for commands.",
    }),
  ];
}
