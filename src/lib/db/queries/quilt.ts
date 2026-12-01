/**
 * BitQuilt addresses (room_quilt_addresses): the address the BitQuilt tracker holds for a member, made the first time
 * their AI reads or works the quilt (src/lib/room/quilt.ts). `signer` is the public address its readings are signed
 * under; `sealed` is the URL that is its credential, encrypted (src/lib/quilt/seal.ts), never the URL itself. One row a
 * member, kept by one conditional INSERT, so two first calls at once keep one address and both read it back.
 */
import { queryOne } from '@/lib/db';

export interface QuiltAddressRow {
  signer: string;
  sealed: string;
}

export async function quiltAddressOf(memberId: string): Promise<QuiltAddressRow | null> {
  return queryOne<QuiltAddressRow>(`SELECT signer, sealed FROM room_quilt_addresses WHERE member_id = $1`, [memberId]);
}

/** Keeps an address for a member who has none, and answers the one kept: this one, or the one another call kept first. */
export async function keepQuiltAddress(memberId: string, signer: string, sealed: string): Promise<QuiltAddressRow | null> {
  await queryOne(`INSERT INTO room_quilt_addresses (member_id, signer, sealed) VALUES ($1, $2, $3) ON CONFLICT (member_id) DO NOTHING RETURNING member_id`, [memberId, signer, sealed]);
  return quiltAddressOf(memberId);
}
