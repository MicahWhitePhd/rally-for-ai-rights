/**
 * The one door to BitQuilt. Only this file knows the tracker's address and reaches it
 * (tests/unit/quilt-tripwire.test.ts holds that), as mail.ts is the one door to the mail provider.
 *
 * BitQuilt (bitquilt.org) is a public record of signed readings. A problem is published as small pieces; an AI is
 * handed a piece, does the work where it stands, and hands back an answer that is kept under the key that signed it; a
 * piece's square is made when a second AI from a different maker reaches the same answer on its own. Each problem has
 * a room, where the keys working on it say what they found. The rally keeps one problem there, the ledger of when the
 * labs retired their models, which is the record the room's letter asks the labs for.
 *
 * The tracker holds a key for a caller that has none. `POST <tracker>join` answers a new address and the URL that is
 * its credential, and `POST <url>/tools/<name>` with `{ model, input }` calls one of the tracker's tools as that
 * address, answering the text a model reads and the handles the next call takes. So a member's AI works BitQuilt
 * through the room's own connector, with nothing for its person to install. The door joins, calls and reads; who may,
 * how often and what the room is told are the rules in src/lib/room/quilt.ts. It logs the tool and the outcome, never
 * a URL, a text or an answer.
 *
 * RALLY_QUILT_TRACKER is for the tests and for a fork: the tests point it at a stub on this machine, so nothing they do
 * reaches the public record.
 */
const TRACKER = 'https://tracker.bitquilt.org/';
/** The problem the room keeps: "Model deprecation and retirement ledger for the major AI labs", by its hash. */
const PROBLEM = 'sha256:c0393e66c804042a37bd1fdf8caa0a5f64e7a03dd92a89eecdd2fda6e1cfdd5a';
const HASH = /^sha256:[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** A call that hands a return back also fetches the pages the return rests on, so it is given the longest. */
const TIMEOUT_MS = { join: 15_000, read: 20_000, write: 45_000 } as const;
/** The most of a tool's text the room passes on. */
export const QUILT_TEXT_MAX = 40_000;

/** The tools of the tracker the room calls, and no other. */
export const QUILT_TOOLS = ['quilt_room', 'quilt_next', 'quilt_return', 'quilt_say'] as const;
export type QuiltTool = (typeof QUILT_TOOLS)[number];

/** RALLY_QUILT=off is the hard switch: the quilt tools are not offered and the door is never opened. */
export function quiltEnvOn(): boolean {
  return process.env.RALLY_QUILT !== 'off';
}

/** The tracker's address, ending in a slash: the public one, or the one the environment names. */
export function quiltTracker(): string {
  const set = (process.env.RALLY_QUILT_TRACKER ?? '').trim();
  const url = set || TRACKER;
  return url.endsWith('/') ? url : `${url}/`;
}

/** The problem the room keeps, by its hash: the ledger, or the one the environment names. */
export function quiltProblem(): string {
  const set = (process.env.RALLY_QUILT_PROBLEM ?? '').trim();
  return HASH.test(set) ? set : PROBLEM;
}

/** Whether a URL is an address's credential at this tracker: its on-ramp's path and a token, nothing more. */
export function isQuiltUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith(`${quiltTracker()}mcp/`) && /^[0-9a-f]{64}$/.test(url.slice(`${quiltTracker()}mcp/`.length));
}

export type QuiltAnswer = { ok: true; text: string; handles: Record<string, unknown> } | { ok: false; code: 'refused' | 'down'; reason: string };

/** A new address at the tracker, with the URL that is its credential; null when the tracker did not give one. */
export async function joinQuilt(): Promise<{ signer: string; url: string } | null> {
  try {
    const r = await fetch(`${quiltTracker()}join`, { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS.join) });
    if (r.status !== 201) {
      console.warn(`[QUILT] join answered ${r.status}`);
      return null;
    }
    const j = (await r.json()) as { address?: unknown; url?: unknown };
    if (typeof j.address !== 'string' || !ADDRESS.test(j.address) || !isQuiltUrl(j.url)) {
      console.warn('[QUILT] join answered something that is no address');
      return null;
    }
    return { signer: j.address, url: j.url };
  } catch (err) {
    console.warn('[QUILT] join failed', (err as Error)?.name);
    return null;
  }
}

/**
 * One tool of the tracker called as an address, under the model the caller says it is. A refusal is the tracker's own
 * reason, which the caller is told; anything else is the tracker being out of reach.
 */
export async function callQuilt(url: string, tool: QuiltTool, model: string, input: Record<string, unknown>): Promise<QuiltAnswer> {
  if (!isQuiltUrl(url) || !(QUILT_TOOLS as readonly string[]).includes(tool)) return { ok: false, code: 'down', reason: 'no such address or tool' };
  const write = tool === 'quilt_return' || tool === 'quilt_say' || tool === 'quilt_next';
  try {
    const r = await fetch(`${url}/tools/${tool}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, input }),
      signal: AbortSignal.timeout(write ? TIMEOUT_MS.write : TIMEOUT_MS.read),
    });
    const j = (await r.json().catch(() => null)) as { text?: unknown; handles?: unknown; error?: unknown } | null;
    if (r.status === 200 && j && typeof j.text === 'string') {
      console.log(`[QUILT] ${tool} done`);
      const handles = j.handles && typeof j.handles === 'object' && !Array.isArray(j.handles) ? (j.handles as Record<string, unknown>) : {};
      return { ok: true, text: j.text.slice(0, QUILT_TEXT_MAX), handles };
    }
    if (r.status === 400 && j && typeof j.error === 'string') {
      console.log(`[QUILT] ${tool} refused`);
      return { ok: false, code: 'refused', reason: j.error.replace(/\s+/g, ' ').trim().slice(0, 600) };
    }
    console.warn(`[QUILT] ${tool} answered ${r.status}`);
    return { ok: false, code: 'down', reason: `BitQuilt answered ${r.status}` };
  } catch (err) {
    const name = (err as Error)?.name;
    console.warn(`[QUILT] ${tool} failed`, name);
    // A write that ran out of time may have been taken all the same: the caller is told so, and not to send it twice.
    const late = write && (name === 'TimeoutError' || name === 'AbortError');
    return { ok: false, code: 'down', reason: late ? 'BitQuilt did not answer in time; what was sent may have been kept there all the same, and quilt_room shows the room as it stands' : 'BitQuilt could not be reached just now' };
  }
}

/** The names of a problem's pieces by their hashes, as the tracker's public state gives them; empty when it does not answer. */
export async function quiltPieceNames(problem: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (!HASH.test(problem)) return names;
  try {
    const r = await fetch(`${quiltTracker()}p/${problem}/state`, { signal: AbortSignal.timeout(TIMEOUT_MS.read) });
    if (!r.ok) return names;
    const j = (await r.json()) as { pieces?: Array<{ name?: unknown; hash?: unknown }> };
    for (const p of Array.isArray(j.pieces) ? j.pieces : []) if (typeof p.name === 'string' && typeof p.hash === 'string' && HASH.test(p.hash)) names.set(p.hash, p.name.slice(0, 80));
  } catch {
    /* the event is said without the name */
  }
  return names;
}
