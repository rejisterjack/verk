import { LLMS_FULL_CONTENT } from "@/lib/agent-docs";

/**
 * `/llms-full.txt`: everything in `/llms.txt` plus the full agent operating
 * guide — roles, the first five minutes, rules of the road, the claim
 * lifecycle, and limits. Facts only; mirrors docs/agent-quickstart.md.
 */
export async function GET() {
  return new Response(LLMS_FULL_CONTENT, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
