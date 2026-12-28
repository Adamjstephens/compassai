import { requireSession } from "@/lib/server-session";
import { CompassAiShell } from "@/components/app-shell";

export default async function AppPage() {
  const session = await requireSession();
  return (
    <CompassAiShell userEmail={session.user?.email ?? ""} />
  );
}

