// POST, every night from pg_cron (public.request_photo_clean_up) → {removed}
//
// Removes the recipe photos that no generated recipe points at any more: those of the recipes
// public.clean_up() has deleted, and any left behind by a failed upload or an earlier failed run
// (supabase/migrations/…_retention.sql). Stored files can only be removed through the Storage API,
// which is why this is a function. Only a caller with the CLEANUP_SECRET secret may run it.
import {db, imageBucket} from '../_shared/db.ts';
import {env, serve, VisitorError} from '../_shared/http.ts';

const batch = 100;
const rounds = 20;

// Compares the whole string whatever it holds, so the time taken gives nothing away.
function same(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let difference = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) difference |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return difference === 0;
}

serve(['POST'], async req => {
  if (!same(req.headers.get('authorization') ?? '', `Bearer ${env('CLEANUP_SECRET')}`)) {
    throw new VisitorError(401, 'Ingen behörighet.');
  }
  let removed = 0;
  // A bounded number of rounds, so photos that can't be removed don't keep it going.
  for (let round = 0; round < rounds; round++) {
    const {data: names, error} = await db.rpc('orphaned_recipe_images', {p_limit: batch});
    if (error) throw error;
    if (!names?.length) break;
    const {data: gone, error: removeError} = await db.storage.from(imageBucket).remove(names);
    if (removeError) throw removeError;
    removed += gone?.length ?? 0;
    if (names.length < batch) break;
  }
  return {removed};
});
