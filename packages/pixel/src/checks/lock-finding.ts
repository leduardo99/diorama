/**
 * The finding of a lock check (CHK-02): a lock is not a sheet, so it is reported under the sheet `style.lock.json`, at cell 0, frame 0 and
 * pixel 0,0, with the names of the tokens in the hint. Overrides name it by that sheet.
 */

import { LOCK_SHEET, type Finding } from '@diorama/core/checks';

/** A finding about the lock, with the override sentence every hint ends in. */
export function lockFinding(rule: string, measured: number, threshold: number, hint: string): Finding {
  return {
    rule,
    tier: 'A1',
    sheet: LOCK_SHEET,
    cell: 0,
    frame: 0,
    x: 0,
    y: 0,
    measured,
    threshold,
    hint: `${hint}; to accept it, add an override { "target": "${LOCK_SHEET}", "field": "rule:${rule}", "reason": "..." } to "overrides"`,
  };
}
