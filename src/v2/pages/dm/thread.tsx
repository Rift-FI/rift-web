/**
 * DM thread — @amschel opening one support thread by id (web port of mobile
 * `src/app/dm/[id].tsx`). Non-admins are bounced to their own support thread
 * (the backend also refuses). The id comes from the /app/dm/:id route.
 */
import { useParams, Navigate } from "react-router";
import useUser from "@/hooks/data/use-user";
import { isAdminEmail } from "@/lib/social";
import { DmThread } from "@/v2/pages/dm/DmThread";

export default function DmThreadPage() {
  const { id } = useParams<{ id: string }>();
  const { data: user } = useUser();

  if (!isAdminEmail(user?.email)) return <Navigate to="/app/support" replace />;
  if (!id) return <Navigate to="/app/dm/inbox" replace />;

  return <DmThread mode="admin" threadId={id} backTo="/app/dm/inbox" />;
}
