import { attack } from "@/lib/attack";
import { check, isLive } from "@/lib/server";

export const maxDuration = 120;

/** Streams one JSON line per question while the agent attacks a vault on testnet. */
export async function GET(req: Request) {
  if (!isLive()) return Response.json({ error: "live mode is not configured" }, { status: 503 });
  const vault = new URL(req.url).searchParams.get("vault") === "sealed" ? "sealed" : "starter";
  const steps = attack((cents) => check(vault, cents));
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await steps.next();
        if (done) return controller.close();
        controller.enqueue(encoder.encode(JSON.stringify(value) + "\n"));
      } catch (err) {
        const status = (err as { status?: number }).status ?? "network error";
        controller.enqueue(encoder.encode(JSON.stringify({ error: `Terminal 3 testnet: ${status}` }) + "\n"));
        controller.close();
      }
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
}
