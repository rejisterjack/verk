/**
 * Rich editing building blocks shared by every editor surface (knowledge pages,
 * issue descriptions). The extension set stays defined once, next to the Markdown
 * round-trip suite that pins it; this module is the surface-neutral entry point.
 */
export {
  buildKnowledgeExtensions as buildRichExtensions,
} from "@/lib/knowledge/editor-extensions";
