// The Supabase project behind the fridge photo, the new recipes and the accounts (supabase/,
// README.md, "Supabase and AI features" and "Set up the backend"), e.g.
// 'https://abcdefghijklmnop.supabase.co'. While it's empty the site has no photo button, no
// "Hitta på ett recept" and no accounts, and works as before.
const supabaseUrl = process.env.RESTFEST_SUPABASE_URL ?? 'https://yatffwoobcsrxcxplecd.supabase.co';

// The project's publishable key (sb_publishable_…, from the dashboard: Project Settings → API keys).
// It is meant to be public: what a visitor may reach is decided by the database's row level
// security, not by this key. Never put a secret key (sb_secret_…) here. While it's empty the site has
// no accounts. RESTFEST_PUBLISHABLE_KEY in the environment replaces it for one build, which the tests
// use; RESTFEST_SUPABASE_URL does the same for the address, to try the site against a stand-in backend
// (tools/standin/server.mjs). The names are the project's own, so a host that sets SUPABASE_URL for
// its own purposes can't repoint the site by accident.
const publishableKey = process.env.RESTFEST_PUBLISHABLE_KEY ?? 'sb_publishable_OIRfXMGxAMwY2TSn72TJ2w_9KpVs5uU';

const accounts = Boolean(supabaseUrl && publishableKey);

// Restreportern, the interview on intervju.html (README.md, "Restreportern"), is paused. While this is
// false the build leaves out its page, the way in from the home page and its lines on the privacy
// page, and `enabled = false` in supabase/config.toml keeps the interview function from being
// deployed. Turn both back on together. RESTFEST_INTERVIEW=1 (or 0) in the environment replaces it
// for one build, which the tests use. It needs accounts, as the interview is for signed-in visitors.
const interview = process.env.RESTFEST_INTERVIEW ? process.env.RESTFEST_INTERVIEW === '1' : false;

export default {
  supabaseUrl,
  publishableKey,
  // Where the Edge Functions answer. The pages get it in <meta name="restfest-ai">.
  functionsUrl: supabaseUrl ? `${supabaseUrl.replace(/\/+$/, '')}/functions/v1` : '',
  // Sign-in, the recipe book and the account pages. The pages get the address and the key in
  // <meta name="restfest-account">.
  accounts,
  // Restreportern's page and the links to it (above).
  interview: accounts && interview
};
