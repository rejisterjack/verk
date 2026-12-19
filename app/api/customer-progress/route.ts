import { rateLimitShared } from "@/lib/rate-limit";
import { publishedProgress } from "@/lib/services/customer-requests";
import { jsonError } from "@/lib/api-auth";
export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const headers = {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  };
  if (!(await rateLimitShared("customer-progress:" + ip, 60)).ok)
    return Response.json(
      { error: "Try again later" },
      { status: 429, headers },
    );
  const data = await request.json().catch(() => null);
  if (typeof data?.token !== "string")
    return Response.json({ error: "Missing link" }, { status: 400, headers });
  try {
    return Response.json(await publishedProgress(data.token), { headers });
  } catch (error) {
    return jsonError(error);
  }
}
