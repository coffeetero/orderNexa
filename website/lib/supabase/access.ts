import { createClient } from '@/lib/supabase/server';

export type UserAccess = {
  /** fnd_users.user_id. (The JWT carries it as app_metadata.app_user_id, but auth.getUser() does not.) */
  userId: number | null;
  userType: string | null;
  userName: string | null;
  /** Customer portal slug; only set for CUSTOMER_USER accounts linked to a customer. */
  accountSlug: string | null;
};

/**
 * Resolves who the signed-in auth user is inside BPS.
 *
 * `fnd_users` has no account_slug column: a customer user's slug lives on the
 * customer they are linked to (fnd_user_customers -> fnd_customers.account_slug); fnd_user_access_get resolves it.
 */
export async function getUserAccess(authUserId: string): Promise<UserAccess> {
  // fnd_user_access_get works from the session's own sign-in (auth.uid()); authUserId is kept for callers and logging.
  const { data, error } = await (await createClient()).rpc('fnd_user_access_get');
  if (error) console.warn('[access] fnd_user_access_get failed for', authUserId, error.message);
  const a = (data ?? {}) as { user_id?: number | null; user_type?: string | null; user_name?: string | null; account_slug?: string | null };
  return { userId: a.user_id ?? null, userType: a.user_type ?? null, userName: a.user_name ?? null, accountSlug: a.account_slug ?? null };
}
