import { Ratelimit } from "@upstash/ratelimit";
import { redis } from "./redis.js";

const ratelimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(10, "60 s"),
  analytics: false,
});

const getClientIp = (req: Request): string => {
  const forwarded = req.headers.get("x-forwarded-for");
  if (!forwarded) {
    return "anonymous";
  }

  const firstIp = forwarded.split(",")[0]?.trim();
  return firstIp && firstIp.length > 0 ? firstIp : "anonymous";
};

export async function checkRateLimit(req: Request): Promise<Response | null> {
  const ip = getClientIp(req);
  const result = await ratelimit.limit(ip);

  if (!result.success) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }

  return null;
}
