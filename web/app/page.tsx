import { Demo } from "@/components/Demo";
import { isLive } from "@/lib/server";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Demo live={isLive()} />;
}
