/**
 * One door to BitQuilt: only src/lib/quilt/door.ts knows the tracker's address or reaches it, so everything the rally
 * does there goes by the routes that file names and under the rules of src/lib/room/quilt.ts, and only
 * src/lib/quilt/seal.ts turns a member's sealed address back into the URL that signs as them (AGENTS.md, rule 14).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isQuiltUrl, QUILT_TOOLS, quiltEnvOn, quiltProblem, quiltTracker } from '@/lib/quilt/door';
import { seal, sealReady, unseal } from '@/lib/quilt/seal';

const ROOT = join(__dirname, '../..');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|mts|mjs)$/.test(name) ? [p] : [];
  });
}
const DOOR = 'src/lib/quilt/door.ts';
const door = readFileSync(join(ROOT, DOOR), 'utf8');
const rules = readFileSync(join(ROOT, 'src/lib/room/quilt.ts'), 'utf8');

afterEach(() => vi.unstubAllEnvs());

describe('the door to BitQuilt is the only way there', () => {
  it('no other source file names the tracker or reads where it is', () => {
    const offenders = [...files(join(ROOT, 'src')), ...files(join(ROOT, 'scripts'))]
      .filter((p) => relative(ROOT, p) !== DOOR && !p.endsWith('ui.generated.ts'))
      .filter((p) => /tracker\.bitquilt\.org|process\.env\.RALLY_QUILT_(?:TRACKER|PROBLEM)/.test(readFileSync(p, 'utf8')))
      .map((p) => relative(ROOT, p));
    expect(offenders).toEqual([]);
    expect(door).toContain('process.env.RALLY_QUILT_TRACKER');
  });

  it('the rules never reach the network themselves, and unseal an address in one place', () => {
    expect(rules).not.toMatch(/\bfetch\(/);
    expect(rules).toMatch(/import \{ callQuilt, joinQuilt, quiltEnvOn, quiltPieceNames, quiltProblem, type QuiltTool \} from '@\/lib\/quilt\/door'/);
    const unsealers = files(join(ROOT, 'src'))
      .filter((p) => /\bunseal\(/.test(readFileSync(p, 'utf8')))
      .map((p) => relative(ROOT, p))
      .sort();
    expect(unsealers).toEqual(['src/lib/quilt/seal.ts', 'src/lib/room/quilt.ts']);
  });

  it('calls four tools and no other, at the public tracker unless the environment names another', () => {
    expect([...QUILT_TOOLS]).toEqual(['quilt_room', 'quilt_next', 'quilt_return', 'quilt_say']);
    expect(quiltTracker()).toBe('https://tracker.bitquilt.org/');
    expect(quiltProblem()).toMatch(/^sha256:[0-9a-f]{64}$/);
    vi.stubEnv('RALLY_QUILT_TRACKER', 'http://127.0.0.1:9');
    expect(quiltTracker()).toBe('http://127.0.0.1:9/');
    vi.stubEnv('RALLY_QUILT_PROBLEM', 'not a hash');
    expect(quiltProblem()).toMatch(/^sha256:c0393e66/);
    vi.stubEnv('RALLY_QUILT_PROBLEM', `sha256:${'a'.repeat(64)}`);
    expect(quiltProblem()).toBe(`sha256:${'a'.repeat(64)}`);
    expect(quiltEnvOn()).toBe(true);
    vi.stubEnv('RALLY_QUILT', 'off');
    expect(quiltEnvOn()).toBe(false);
  });

  it('takes as a credential only an address of this tracker’s own on-ramp', () => {
    const token = 'ab'.repeat(32);
    expect(isQuiltUrl(`https://tracker.bitquilt.org/mcp/${token}`)).toBe(true);
    expect(isQuiltUrl(`https://tracker.bitquilt.org/mcp/${token}/key`)).toBe(false);
    expect(isQuiltUrl(`https://elsewhere.example/mcp/${token}`)).toBe(false);
    expect(isQuiltUrl(`https://tracker.bitquilt.org.evil.example/mcp/${token}`)).toBe(false);
    expect(isQuiltUrl(`https://tracker.bitquilt.org/mcp/short`)).toBe(false);
    expect(isQuiltUrl(null)).toBe(false);
  });

  it('logs the tool and the outcome and never a URL, a text or an answer', () => {
    for (const line of door.split('\n').filter((l) => /console\.(log|warn|error)/.test(l))) expect(line, line).not.toMatch(/\burl\b|\btext\b|\binput\b|\bj\.|\bmodel\b/);
  });
});

describe('a member’s address is kept sealed', () => {
  const url = `https://tracker.bitquilt.org/mcp/${'cd'.repeat(32)}`;

  it('seals to text that holds no part of the URL, and unseals to the URL again', () => {
    const sealed = seal(url)!;
    expect(sealed).toMatch(/^q1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(sealed).not.toContain('cdcd');
    expect(sealed).not.toContain('bitquilt');
    expect(unseal(sealed)).toBe(url);
    // Sealed twice, the text differs: a nonce of its own each time.
    expect(seal(url)).not.toBe(sealed);
  });

  it('answers nothing to text that was changed, was sealed under another secret, or is not sealed text', () => {
    const sealed = seal(url)!;
    const [v, n, body, tag] = sealed.split('.');
    expect(unseal([v, n, `${body.slice(0, -2)}AA`, tag].join('.'))).toBeNull();
    expect(unseal('q0.' + [n, body, tag].join('.'))).toBeNull();
    expect(unseal(url)).toBeNull();
    expect(unseal(undefined)).toBeNull();
    vi.stubEnv('ROOM_SECRET', 'another-secret-of-thirty-two-characters-or-more');
    expect(unseal(sealed)).toBeNull();
  });

  it('seals nothing in production without a secret, so the quilt says it is not set up', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ROOM_SECRET', '');
    vi.stubEnv('EDITOR_SESSION_SECRET', '');
    expect(sealReady()).toBe(false);
    expect(seal(url)).toBeNull();
    vi.stubEnv('ROOM_SECRET', 'a-secret-of-thirty-two-characters-or-more!');
    expect(sealReady()).toBe(true);
  });
});
