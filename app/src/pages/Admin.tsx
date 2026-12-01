// Admin (admins only): People. Opened from the account menu (DUWOP app shell); old Settings ?tab=people links land here.
import { Navigate } from "react-router";
import { People } from "@/components/AccountSettings";
import { authClient } from "@/lib/auth";

export function Admin() {
  const { data: session, isPending } = authClient.useSession();
  if (isPending) return null;
  if ((session?.user as { role?: string | null } | undefined)?.role !== "admin") return <Navigate to="/" replace />;
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <h1 className="text-2xl font-semibold tracking-tight text-primary fx-neon fx-title">Admin</h1>
      <People />
    </div>
  );
}
