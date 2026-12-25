#!/usr/bin/env node
/**
 * Checks, in CI, what the app would check before it trusts a signed file:
 *
 *   node scripts/nvk-verify-signed.mjs index <index.signed> <overlay.json> <out-index.json>
 *   node scripts/nvk-verify-signed.mjs file <file> <overlay.json>
 *
 * The key is `plugins.updater.pubkey` of the overlay. `index` checks the file
 * that the app fetches (the signature's line, then the index), writes the index
 * alone to <out-index.json> and prints its serial. `file` checks <file> against
 * <file>.sig. Only minisign's current form, over the BLAKE2b hash, passes, as in
 * src-tauri/src/novikku/release_index.rs. No tool or package is needed beyond Node.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { parseReleaseIndex } from '../src/novikku/updater/releaseIndex.ts';

/** How scripts/nvk-release-index.mjs starts every index. */
const INDEX_START = '{\n  "kind": "novikku-release-index",\n';
/** An Ed25519 public key in DER is these bytes and then the key. */
const DER = Buffer.from('302a300506032b6570032100', 'hex');

class Refusal extends Error {}
const need = (holds, why) => {
  if (!holds) throw new Refusal(why);
};

const lines = (base64) => Buffer.from(base64, 'base64').toString('utf8').split('\n');

const publicKey = (overlay) => {
  const text = JSON.parse(readFileSync(overlay, 'utf8')).plugins?.updater?.pubkey ?? '';
  need(!text.startsWith('REPLACE_WITH'), 'the updater key is a placeholder');
  const line = Buffer.from(lines(text)[1] ?? '', 'base64');
  need(line.length === 42 && line.toString('latin1', 0, 2) === 'Ed', 'the updater key is broken');
  const key = createPublicKey({
    key: Buffer.concat([DER, line.subarray(10)]),
    format: 'der',
    type: 'spki',
  });
  return { id: line.subarray(2, 10), key };
};

/** `digest` is the BLAKE2b-512 of the signed bytes. */
const check = (digest, signature, { id, key }) => {
  const [, body = '', comment = '', global = ''] = lines(signature);
  const signed = Buffer.from(body, 'base64');
  const good =
    signed.length === 74 &&
    signed.toString('latin1', 0, 2) === 'ED' &&
    signed.subarray(2, 10).equals(id) &&
    verify(null, digest, key, signed.subarray(10)) &&
    comment.startsWith('trusted comment: ') &&
    verify(
      null,
      Buffer.concat([signed.subarray(10), Buffer.from(comment.slice('trusted comment: '.length))]),
      key,
      Buffer.from(global, 'base64'),
    );
  need(good, 'the signature is not good');
};

const [command, path, overlay, out] = process.argv.slice(2);
try {
  if (command === 'index' && out) {
    const bytes = readFileSync(path);
    const end = bytes.indexOf(0x0a);
    need(end > 0, 'the signed file has no signature line');
    const index = bytes.subarray(end + 1);
    const digest = createHash('blake2b512').update(index).digest();
    check(digest, bytes.toString('latin1', 0, end), publicKey(overlay));
    const text = index.toString('utf8');
    need(text.startsWith(INDEX_START), 'the signed file is not a release index');
    const { serial } = parseReleaseIndex(text);
    writeFileSync(out, index);
    console.log(serial);
  } else if (command === 'file' && overlay) {
    const hash = createHash('blake2b512');
    for await (const piece of createReadStream(path)) hash.update(piece);
    check(hash.digest(), readFileSync(`${path}.sig`, 'utf8').trim(), publicKey(overlay));
  } else {
    throw new Refusal('usage: index <index.signed> <overlay> <out> | file <file> <overlay>');
  }
} catch (error) {
  console.error(`nvk-verify-signed: ${error.message.replace(/[\r\n]+/g, ' ')}`);
  process.exitCode = 1;
}
