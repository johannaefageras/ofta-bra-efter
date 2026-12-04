// Daily caps on paid API calls and stored shopping copies. Each visitor gets a few a day, and everyone together a fixed number,
// so an open page can't run up the Anthropic and OpenAI bills. The numbers can be changed with secrets
// (DETECT_PER_VISITOR, DETECT_PER_DAY, RECIPE_PER_VISITOR, RECIPE_PER_DAY) without deploying again.
// A new recipe also gets one photo, so RECIPE_PER_DAY caps the photos too.
//
// Restreportern's interviews are counted per account rather than per address (INTERVIEW_PER_USER,
// INTERVIEW_PER_DAY), and each also takes one of the address's recipes, since it ends in one.
// INTERVIEW_TURNS is how many answers an interview takes.
import {ClaudeUnavailable} from './claude.ts';
import {db} from './db.ts';
import {envNumber, VisitorError} from './http.ts';

const caps = {
  share: {
    perVisitor: () => envNumber('SHARE_PER_VISITOR', 30),
    perDay: () => envNumber('SHARE_PER_DAY', 1000),
    message: 'Det har skapats många delningslänkar i dag. Prova igen i morgon.'
  },
  detect: {
    perVisitor: () => envNumber('DETECT_PER_VISITOR', 15),
    perDay: () => envNumber('DETECT_PER_DAY', 150),
    message: 'Kylfotot har använts många gånger i dag. Skriv in råvarorna, eller prova igen i morgon.'
  },
  recipe: {
    perVisitor: () => envNumber('RECIPE_PER_VISITOR', 5),
    perDay: () => envNumber('RECIPE_PER_DAY', 40),
    message: 'Dagens nya recept är slut. Prova igen i morgon, eller hitta en middag i receptarkivet.'
  },
  interview: {
    perVisitor: () => envNumber('INTERVIEW_PER_USER', 3),
    perDay: () => envNumber('INTERVIEW_PER_DAY', 40),
    message: 'Du har gjort dagens intervjuer med Restreportern. Kom tillbaka i morgon!'
  }
};

export const interviewTurns = () => envNumber('INTERVIEW_TURNS', 12);

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

// The visitor, as a hash of their address and today's date: enough to count today's requests, and
// nothing that can be traced back afterwards. RATE_LIMIT_SALT (any long random text) makes the hash
// impossible to reverse by trying every address.
//
// The address can't be forged. Tested on this project on 2026-12-01 with a throwaway function that
// echoed the headers: Supabase sits behind Cloudflare, which replaces an x-forwarded-for the caller
// sends instead of adding to it, so the first entry is always the address the request came from (sent
// twice, in lower case, as junk or over HTTP/1.1, it made no difference). cf-connecting-ip and
// sb-forwarded-for carry the same address, and a forged cf-connecting-ip gets the request refused.
// true-client-ip, forwarded and x-client-ip arrive exactly as the caller wrote them, so never key on
// those; x-real-ip doesn't arrive at all. If the header is ever missing, every such caller shares the
// 'unknown' count, which errs on the side of stopping them.
//
// With `who`, a signed-in user's id, the count is the account's instead of the address's, hashed the
// same way.
function visitor(req: Request, who?: string): Promise<string> {
  const address = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  const day = new Date().toISOString().slice(0, 10);
  return sha256(`${Deno.env.get('RATE_LIMIT_SALT') ?? ''}|${day}|${who ? `user:${who}` : address}`);
}

// Counts the request, or stops it with a 429 when today's cap is reached.
export async function checkCap(req: Request, kind: keyof typeof caps, who?: string): Promise<void> {
  const cap = caps[kind];
  const {data, error} = await db.rpc('ai_allow', {
    p_kind: kind,
    p_ip_hash: await visitor(req, who),
    p_per_ip: cap.perVisitor(),
    p_per_day: cap.perDay()
  });
  if (error) throw error;
  if (data !== true) throw new VisitorError(429, cap.message);
}

// Gives back the try checkCap counted, for a request Claude never answered: nothing was made and
// nothing paid for (ClaudeUnavailable in claude.ts). An answer that was paid for stays counted, whatever
// became of it, so the caps keep bounding the bill. Failing to give it back only costs the visitor a try.
export async function refundCap(req: Request, kind: keyof typeof caps, who?: string): Promise<void> {
  try {
    const {error} = await db.rpc('ai_refund', {p_kind: kind, p_ip_hash: await visitor(req, who)});
    if (error) throw error;
  } catch (error) {
    console.warn('Could not give the try back:', error instanceof Error ? error.message : error);
  }
}

// For a failed askClaude: when Claude never answered, the visitor gets the try back and is told so.
// Any other failure is passed on as it is.
export async function unanswered(req: Request, kind: keyof typeof caps, error: unknown): Promise<never> {
  if (!(error instanceof ClaudeUnavailable)) throw error;
  console.error(error);
  await refundCap(req, kind);
  throw new VisitorError(503, 'Vi får inget svar just nu. Prova igen om en stund. Försöket räknas inte.');
}
