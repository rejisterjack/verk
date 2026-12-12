import { translator, type MessageKey } from "@/lib/i18n";

/**
 * Every string the knowledge editor surfaces show, resolved once on the server
 * (a translator is a function, so it cannot cross into a client component —
 * this plain object can). English is the default so a caller that omits
 * `labels` keeps working.
 */
export type EditorLabels = {
  pageTitle: string;
  contentRich: string;
  contentSource: string;
  formatting: string;
  write: string;
  source: string;
  preview: string;
  word: string;
  words: string;
  saving: string;
  saved: string;
  unsaved: string;
  upToDate: string;
  reload: string;
  offlineQueued: string;
  saveRetry: string;
  someoneSaved: string;
  reloadToSee: string;
  couldNotResolve: string;
  keptTheirs: string;
  savedMerged: string;
  keptYours: string;
  imported: string;
  importFailed: string;
  importReplaceConfirm: string;
  importWord: string;
  exportWord: string;
  uploadingImage: string;
  imageUploadFailed: string;
  notEmbeddable: string;
  linkUrl: string;
  embedUrl: string;
  placeholder: string;
  toolbar: Record<
    | "h2"
    | "h3"
    | "bold"
    | "italic"
    | "strike"
    | "underline"
    | "code"
    | "bulletList"
    | "orderedList"
    | "taskList"
    | "quote"
    | "codeBlock"
    | "divider"
    | "table"
    | "link"
    | "image"
    | "embed"
    | "comment",
    string
  >;
  slash: Record<
    | "h2"
    | "h3"
    | "bulletList"
    | "taskList"
    | "codeBlock"
    | "table"
    | "divider"
    | "linkPage"
    | "mention"
    | "hintPage"
    | "hintMention"
    | "searchPages"
    | "searchPeople",
    string
  >;
};

type Translate = (key: MessageKey) => string;

export function editorLabels(t: Translate): EditorLabels {
  return {
    pageTitle: t("editor.pageTitle"),
    contentRich: t("editor.contentRich"),
    contentSource: t("editor.contentSource"),
    formatting: t("editor.formatting"),
    write: t("editor.write"),
    source: t("editor.source"),
    preview: t("editor.preview"),
    word: t("editor.word"),
    words: t("editor.words"),
    saving: t("editor.saving"),
    saved: t("editor.saved"),
    unsaved: t("editor.unsaved"),
    upToDate: t("editor.upToDate"),
    reload: t("editor.reload"),
    offlineQueued: t("editor.offlineQueued"),
    saveRetry: t("editor.saveRetry"),
    someoneSaved: t("editor.someoneSaved"),
    reloadToSee: t("editor.reloadToSee"),
    couldNotResolve: t("editor.couldNotResolve"),
    keptTheirs: t("editor.keptTheirs"),
    savedMerged: t("editor.savedMerged"),
    keptYours: t("editor.keptYours"),
    imported: t("editor.imported"),
    importFailed: t("editor.importFailed"),
    importReplaceConfirm: t("editor.importReplaceConfirm"),
    importWord: t("editor.importWord"),
    exportWord: t("editor.exportWord"),
    uploadingImage: t("editor.uploadingImage"),
    imageUploadFailed: t("editor.imageUploadFailed"),
    notEmbeddable: t("editor.notEmbeddable"),
    linkUrl: t("editor.linkUrl"),
    embedUrl: t("editor.embedUrl"),
    placeholder: t("editor.placeholder"),
    toolbar: {
      h2: t("editor.h2"),
      h3: t("editor.h3"),
      bold: t("editor.bold"),
      italic: t("editor.italic"),
      strike: t("editor.strike"),
      underline: t("editor.underline"),
      code: t("editor.code"),
      bulletList: t("editor.bulletList"),
      orderedList: t("editor.orderedList"),
      taskList: t("editor.taskList"),
      quote: t("editor.quote"),
      codeBlock: t("editor.codeBlock"),
      divider: t("editor.divider"),
      table: t("editor.table"),
      link: t("editor.link"),
      image: t("editor.image"),
      embed: t("editor.embed"),
      comment: t("editor.comment"),
    },
    slash: {
      h2: t("editor.h2"),
      h3: t("editor.h3"),
      bulletList: t("editor.bulletList"),
      taskList: t("editor.taskList"),
      codeBlock: t("editor.codeBlock"),
      table: t("editor.table"),
      divider: t("editor.divider"),
      linkPage: t("editor.linkPage"),
      mention: t("editor.mention"),
      hintPage: t("editor.hintPage"),
      hintMention: t("editor.hintMention"),
      searchPages: t("editor.searchPages"),
      searchPeople: t("editor.searchPeople"),
    },
  };
}

export const ENGLISH_EDITOR_LABELS: EditorLabels = editorLabels(
  translator("en"),
);
