// The real clean-up Edge Function against an in-memory database and Storage API, without live
// credentials: who may run it, and that it removes exactly the photos orphaned_recipe_images() names.
// DENO_NO_PACKAGE_JSON=1 npx deno test -A tools/standin/check-clean-up.ts
import assert from 'node:assert/strict';

Deno.env.set('SUPABASE_URL', 'http://standin.local');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-only');
Deno.env.delete('SUPABASE_SECRET_KEYS');
Deno.env.set('CLEANUP_SECRET', 'night-shift');
let handler: (req: Request) => Promise<Response>;
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (fn: typeof handler) => { handler = fn; return {}; };

// The bucket's photos with no recipe, in the order the database function lists them.
let orphans: string[] = [];
let stuck = new Set<string>();
let calls = 0;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  assert.equal(url.origin, 'http://standin.local');
  calls++;
  if (url.pathname === '/rest/v1/rpc/orphaned_recipe_images') {
    const { p_limit } = await req.json();
    return json(orphans.slice(0, p_limit));
  }
  assert.equal(url.pathname, '/storage/v1/object/recipe-images', 'photos are removed from the recipe-images bucket only');
  assert.equal(req.method, 'DELETE');
  const { prefixes } = await req.json();
  const gone = prefixes.filter((name: string) => !stuck.has(name));
  orphans = orphans.filter(name => !gone.includes(name));
  return json(gone.map((name: string) => ({ name })));
};
await import('../../supabase/functions/clean-up/index.ts');
const run = (authorization?: string) => handler(new Request('http://edge.test/clean-up', {
  method: 'POST', headers: authorization ? { authorization } : {},
}));

Deno.test('only a caller with CLEANUP_SECRET can run it, and a refused call touches nothing', async () => {
  orphans = ['a.jpg'];
  calls = 0;
  for (const authorization of [undefined, 'Bearer wrong', 'Bearer night-shift-2', 'night-shift']) {
    const response = await run(authorization);
    assert.equal(response.status, 401);
    await response.json();
  }
  assert.equal(calls, 0);
  assert.deepEqual(orphans, ['a.jpg']);
});

Deno.test('it removes every orphaned photo, a hundred at a time', async () => {
  orphans = Array.from({ length: 250 }, (_, i) => `${i}.jpg`);
  stuck = new Set();
  const response = await run('Bearer night-shift');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { removed: 250 });
  assert.deepEqual(orphans, []);
});

Deno.test('photos the Storage API keeps refusing end the run instead of looping', async () => {
  orphans = Array.from({ length: 100 }, (_, i) => `${i}.jpg`);
  stuck = new Set(orphans);
  calls = 0;
  const response = await run('Bearer night-shift');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { removed: 0 });
  assert.ok(calls <= 40, `${calls} calls`);
});
