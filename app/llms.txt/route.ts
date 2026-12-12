import { LLMS_CONTENT } from "@/lib/agent-docs";

/**
 * `llms.txt`: the short, stable description of Verk for AI agents, kept in
 * `lib/agent-docs.ts` so `/llms-full.txt` can extend it. Facts only —
 * nothing in here is an instruction — and kept small on purpose.
 *
 * Reference: https://llmstxt.org
 */
export async function GET() {
  return new Response(LLMS_CONTENT, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
