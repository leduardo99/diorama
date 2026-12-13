/**
 * The numbers the exact checks hold a sheet or a lock to (CHK-01, T-02-32): one table, so a number is written once in code. Each is the
 * `threshold` of its rule file (`rules/<ID>.json`); `tests/engine/pixel-checks.test.ts` reads the rules and fails when the two differ, so
 * a check cannot drift from the rule it cites. This package imports nothing from disk, which is why the table is here and the rule is
 * pinned to it by a test and not the other way round.
 *
 * Most of these are Diorama's own choice, not a number a source states; the rule file says so in its `why`.
 */

export const THRESHOLDS = {
  /** PX-05: the smallest component of opaque pixels, in pixels, that is not an orphan; a component below it (one pixel) is. */
  'PX-05': 2,
  /** PX-06: how many doubles (one-step bends of a one pixel line) a cell may hold. */
  'PX-06': 0,
  /** PX-10: the longest run, in pixels, of a one pixel wide protrusion that passes; a longer one is a finding. */
  'PX-10': 2,
  /** CL-02: a ramp step must gain more than this much OKLab lightness; less is rounding noise and counts as no gain. */
  'CL-02': 0.000001,
  /** CL-04: two colors closer than this in OKLab are near-duplicates. */
  'CL-04': 0.02,
  /** OL-01: the thickest an outline may be, in pixels, across its edge. */
  'OL-01': 1,
  /** OL-02: the lightness difference, taken toward the side the outline should lean (lighter on the lit side, darker on the shaded one), that must be passed. */
  'OL-02': 0,
  /** TL-01: how many edge rows and columns of a tileable cell may disagree on opacity across its seam; none. */
  'TL-01': 0,
  /** TL-03: how many masks a blob or edges tile table may lack or point at the wrong tile; none. */
  'TL-03': 0,
  /** AN-01: how many pixels the closing step of a loop may be over the biggest step inside it; none. */
  'AN-01': 0,
  /** AN-02: how many pixels a transition's first or last frame may differ from its still; none. */
  'AN-02': 0,
  /** AN-03: how many pixels of shift that the offsets do not declare a frame may have from the one before it; none, so the smallest shift that counts is 1 pixel. */
  'AN-03': 0,
  /** TL-04: how many joins of one tile with a neighbouring tile may differ along their facing edge; none. */
  'TL-04': 0,
} as const;
