import { formToDraftFields, isBlankDraft } from "./drafts";

// Each opening owns its save chain. Never let a late create response assign an id
// to another composer, or let a pending update recreate a published draft.
export class ComposerDraft {
  private timer?: ReturnType<typeof setTimeout>;
  private snapshot?: FormData;
  private saving: Promise<void> = Promise.resolve();
  private last = "";
  private pending = 0;
  constructor(public id?: string) {}

  change(data: FormData, write: DraftWrite) {
    clearTimeout(this.timer);
    this.snapshot = data;
    if (
      !this.pending &&
      JSON.stringify(formToDraftFields(data)) === this.last
    ) {
      this.snapshot = undefined;

      return true;
    }
    this.timer = setTimeout(() => {
      if (navigator.onLine) void this.flush(write);
    }, 1200);

    return false;
  }
  flush(write: DraftWrite) {
    clearTimeout(this.timer);
    const data = this.snapshot;

    this.snapshot = undefined;
    if (!data) return this.saving;
    const fields = formToDraftFields(data);

    if (isBlankDraft(fields)) return this.saving;
    const key = JSON.stringify(fields);

    this.pending++;
    this.saving = this.saving
      .then(async () => {
        if (key === this.last) return;
        const result = await write(data, this.id);

        if (result) {
          this.id = result.id;
          this.last = key;
        } else if (!this.snapshot) this.snapshot = data;
      })
      .finally(() => {
        this.pending--;
      });

    return this.saving;
  }
  async publish() {
    clearTimeout(this.timer);
    this.snapshot = undefined;
    await this.saving;
    this.snapshot = undefined;

    return this.id;
  }
}
type DraftWrite = (
  data: FormData,
  id?: string,
) => Promise<{ id?: string } | null>;
