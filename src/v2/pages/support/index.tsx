/**
 * Support — the user's 1:1 DM with @amschel (the only DM-able account). Web
 * port of mobile `src/app/support.tsx`. A normal user has exactly ONE thread
 * (GET /dm/me), rendered here. @amschel doesn't DM themselves, so they are
 * redirected to the inbox of all user threads.
 */
import { Navigate } from "react-router";
import useUser from "@/hooks/data/use-user";
import { isAdminEmail } from "@/lib/social";
import { DmThread } from "@/v2/pages/dm/DmThread";

export default function Support() {
  const { data: user } = useUser();

  if (isAdminEmail(user?.email)) return <Navigate to="/app/dm/inbox" replace />;

  return <DmThread mode="me" />;
}
