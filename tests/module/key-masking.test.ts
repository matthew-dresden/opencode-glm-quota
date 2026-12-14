/**
 * Unit tests for API key masking.
 *
 * Requirement (AzDO 3150 rev 1, verbatim): "Apply the same rule decided for
 * the zai plugin: nothing shown below a documented minimum length, AT MOST
 * THE LAST 4 CHARACTERS above it." The normative reference is the zai
 * plugin's implementation and regression suite (opencode-zai-multi-account
 * src/log.js maskKey, src/config.js MASK_MIN_LENGTH/MASK_VISIBLE_CHARS,
 * tests/regression.test.mjs maskKey block): a key with fewer than
 * MIN_MASKABLE_LENGTH Unicode code points reveals NOTHING (the fixed full
 * mask); a longer key reveals ONLY its last VISIBLE_CHARS characters and
 * never any leading character; characters are Unicode code points, not
 * UTF-16 units; non-string input is masked, never dereferenced. The
 * boundaries below derive from the exported constants (no hand-copied
 * numbers), mirroring the zai suite.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert';
import { maskKey, MIN_MASKABLE_LENGTH, VISIBLE_CHARS } from '../../src/utils/key-masking.js';

const MASK_PLACEHOLDER = '****';

// A fabricated key of exactly `chars` Unicode code points: a distinctive
// leading token (so a leaked leading fragment is detectable) followed by a
// varied filler and a distinctive tail. Mirrors the zai suite's keyOfLength.
function keyOfLength(chars: number): string {
  const head = 'leadtok';
  const tail = 'tail';
  const filler = Array.from(
    { length: Math.max(0, chars - head.length - tail.length) },
    (_, i) => String.fromCharCode(97 + (i % 26))
  ).join('');
  const key = Array.from(`${head}${filler}${tail}`).slice(0, chars).join('');
  assert.strictEqual(Array.from(key).length, chars, 'fixture length precondition');
  return key;
}

// No leading fragment of the key (any prefix of 1..N characters, N = what the
// old leading-characters mask exposed or more) may survive in the masked
// output. Mirrors the zai suite's assertNoLeadingFragment.
function assertNoLeadingFragment(key: string, masked: string): void {
  const chars = Array.from(key);
  for (let n = 1; n <= Math.min(chars.length, VISIBLE_CHARS + 4); n += 1) {
    const fragment = chars.slice(0, n).join('');
    if (n === 1) continue; // a one-character prefix can coincide with a tail character by chance; longer ones cannot
    assert.ok(
      !masked.includes(fragment),
      `masked output ${JSON.stringify(masked)} leaks the leading fragment ${JSON.stringify(fragment)}`
    );
  }
}

describe('maskKey', () => {
  test('the mask constants satisfy the zai invariant: the minimum exceeds twice the visible width', () => {
    assert.ok(Number.isInteger(MIN_MASKABLE_LENGTH) && Number.isInteger(VISIBLE_CHARS));
    assert.strictEqual(MIN_MASKABLE_LENGTH, 16);
    assert.strictEqual(VISIBLE_CHARS, 4);
    assert.ok(MIN_MASKABLE_LENGTH > VISIBLE_CHARS * 2, 'the revealed tail must be a small part of the smallest masked key');
  });

  test('a key one character below the minimum reveals nothing', () => {
    assert.strictEqual(maskKey(keyOfLength(MIN_MASKABLE_LENGTH - 1)), MASK_PLACEHOLDER);
  });

  test('a key of exactly the minimum reveals exactly the last 4 characters and no leading character', () => {
    const key = keyOfLength(MIN_MASKABLE_LENGTH);
    const masked = maskKey(key);
    assert.strictEqual(masked, `${MASK_PLACEHOLDER}...${key.slice(-VISIBLE_CHARS)}`);
    assert.ok(!masked.startsWith(key[0]), 'no leading character');
    assertNoLeadingFragment(key, masked);
  });

  test('one above the minimum and long keys reveal only the last 4 characters', () => {
    for (const chars of [MIN_MASKABLE_LENGTH + 1, MIN_MASKABLE_LENGTH * 4, 10000]) {
      const key = keyOfLength(chars);
      const masked = maskKey(key);
      assert.strictEqual(masked, `${MASK_PLACEHOLDER}...${key.slice(-VISIBLE_CHARS)}`, `length ${chars}`);
      assert.ok(masked.length < MASK_PLACEHOLDER.length + 3 + VISIBLE_CHARS + 1, 'the output size does not grow with the key');
      assertNoLeadingFragment(key, masked);
    }
  });

  test('the old full-exposure cases (8, 12, and every length below the minimum) reveal nothing', () => {
    for (const chars of [1, 4, 7, 8, 12, MIN_MASKABLE_LENGTH - 1]) {
      assert.strictEqual(maskKey(keyOfLength(chars)), MASK_PLACEHOLDER, `a ${chars}-character key`);
    }
  });

  test('the empty string and non-string input yield the placeholder without throwing', () => {
    const junk: unknown[] = ['', undefined, null, 42, true, {}, [], ['aaaaaaaaaaaaaaaa'], Symbol('s'), 10n];
    for (const value of junk) {
      assert.strictEqual(maskKey(value), MASK_PLACEHOLDER, `maskKey(${typeof value})`);
    }
  });

  test('maskKey counts and slices by Unicode code points, so a multi-byte key is never split mid-character', () => {
    // Emoji are 2 UTF-16 units each; CJK are 1 unit but 3 UTF-8 bytes.
    for (const glyph of ['\u{1F511}', '\u{4E2D}']) {
      const below = glyph.repeat(MIN_MASKABLE_LENGTH - 1);
      const exact = glyph.repeat(MIN_MASKABLE_LENGTH);
      assert.strictEqual(maskKey(below), MASK_PLACEHOLDER, `${MIN_MASKABLE_LENGTH - 1} code points of ${glyph}`);
      const masked = maskKey(exact);
      assert.strictEqual(masked, `${MASK_PLACEHOLDER}...${glyph.repeat(VISIBLE_CHARS)}`, `${MIN_MASKABLE_LENGTH} code points of ${glyph}`);
      assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(masked), 'no lone surrogate');
    }
    // A key whose UTF-16 length is >= the minimum but whose code-point length is below it reveals nothing.
    const halfLength = Math.ceil(MIN_MASKABLE_LENGTH / 2) + 1;
    const emoji = '\u{1F511}'.repeat(halfLength);
    assert.ok(emoji.length >= MIN_MASKABLE_LENGTH && Array.from(emoji).length < MIN_MASKABLE_LENGTH, 'fixture precondition');
    assert.strictEqual(maskKey(emoji), MASK_PLACEHOLDER);
  });
});
