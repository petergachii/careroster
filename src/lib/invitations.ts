import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export type MyInvitation = {
  id: string;
  organisationId: string;
  organisationName: string;
  roleName: string;
  invitedByName: string | null;
  expiresAt: string;
  alreadyMember: boolean;
};

/**
 * Open invitations for the signed-in user's verified email address.
 * This is how CareRoster knows someone was invited even when the original
 * link was lost during sign-up, email confirmation or a later sign-in.
 */
export const getMyInvitations = cache(async (): Promise<MyInvitation[]> => {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_invitations");
  return ((data ?? []) as {
    id: string;
    organisation_id: string;
    organisation_name: string;
    role_name: string;
    invited_by_name: string | null;
    expires_at: string;
    already_member: boolean;
  }[]).map((r) => ({
    id: r.id,
    organisationId: r.organisation_id,
    organisationName: r.organisation_name,
    roleName: r.role_name,
    invitedByName: r.invited_by_name,
    expiresAt: r.expires_at,
    alreadyMember: r.already_member,
  }));
});
