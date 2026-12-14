/**
 * API key masking for user-facing output and logs.
 *
 * The rule (AzDO 3150 rev 1: "Apply the same rule decided for the zai
 * plugin: nothing shown below a documented minimum length, AT MOST THE LAST
 * 4 CHARACTERS above it") is the zai plugin's maskKey
 * (opencode-zai-multi-account src/log.js + src/config.js), restated here
 * once: a key with fewer than MIN_MASKABLE_LENGTH Unicode code points
 * reveals NOTHING - it collapses to the fixed full mask; a key at or above
 * the minimum reveals ONLY its last VISIBLE_CHARS characters and NEVER any
 * leading character. Characters are Unicode code points, not UTF-16 units,
 * so a multi-byte character is never split and a key that only reaches the
 * minimum in UTF-16 units is still fully masked. Non-string input is
 * masked, never dereferenced.
 */
/** The documented minimum: a key shorter than this many code points reveals nothing. */
export const MIN_MASKABLE_LENGTH = 16;
/** The most a mask ever shows: the last characters of a key at or above the minimum. */
export const VISIBLE_CHARS = 4;
/** The joiner between the full mask and the visible tail. */
const MASK_SEPARATOR = '...';
/** The full mask: what a short, empty or non-string key collapses to. */
const FULL_MASK = '****';
/**
 * Mask an API key per the zai rule: nothing below the minimum length, at
 * most the last VISIBLE_CHARS characters above it, never any leading key
 * material. Counted and sliced by Unicode code points.
 * @param key - The API key to mask (non-string input is masked, not dereferenced)
 * @returns The masked key representation, never key material beyond the rule
 */
export function maskKey(key) {
    if (typeof key !== 'string')
        return FULL_MASK;
    const points = Array.from(key);
    if (points.length < MIN_MASKABLE_LENGTH)
        return FULL_MASK;
    return `${FULL_MASK}${MASK_SEPARATOR}${points.slice(-VISIBLE_CHARS).join('')}`;
}
