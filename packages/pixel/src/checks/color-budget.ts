/**
 * PX-02, the color budget (CHK-02, D-22): a cell of a pixel sheet draws with no more distinct colors than the project's lock
 * allows: `pixel.cellColors`, or the palette's `pixel.colors` when the lock sets no per-cell budget. Exact: it counts the palette indices a cell uses (index 0 is clear and is no color) and raises one
 * finding per cell that is strictly over the budget, a count equal to it passing. The finding points at the first pixel, in
 * reading order, whose color is the one past the budget, in art pixels from the top left of the cell.
 */

import type { Check, CheckInput, Finding } from '@diorama/core/checks';

/** A whole number of colors a lock field may hold, or null. */
const colorCount = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null);

/** The per-cell budget a style lock allows: `pixel.cellColors`, else `pixel.colors`; null when the lock has neither to read (a lock the backend would have refused). */
function budgetOf(lock: unknown): { colors: number; field: 'pixel.cellColors' | 'pixel.colors' } | null {
  if (lock === null || typeof lock !== 'object') return null;
  const pixel = (lock as { pixel?: unknown }).pixel;
  if (pixel === null || typeof pixel !== 'object') return null;
  const cell = colorCount((pixel as { cellColors?: unknown }).cellColors);
  if (cell !== null) return { colors: cell, field: 'pixel.cellColors' };
  const palette = colorCount((pixel as { colors?: unknown }).colors);
  return palette !== null ? { colors: palette, field: 'pixel.colors' } : null;
}

/** The finding of one cell over its budget, or null: how many colors it uses and where the first one past the budget is. */
function overBudget(input: CheckInput, indices: Uint8Array, cell: CheckInput['cells'][number], budget: { colors: number; field: string }): Finding | null {
  const seen = new Set<number>();
  let first: { x: number; y: number } | null = null;
  for (let y = 0; y < cell.height; y++) {
    const row = (cell.y + y) * input.width + cell.x;
    for (let x = 0; x < cell.width; x++) {
      const index = indices[row + x];
      if (index === 0 || seen.has(index)) continue;
      seen.add(index);
      if (seen.size === budget.colors + 1) first = { x, y };
    }
  }
  if (seen.size <= budget.colors || first === null) return null;
  return {
    rule: 'PX-02',
    tier: 'A1',
    sheet: input.sheet,
    cell: cell.index,
    frame: cell.frame,
    x: Math.floor(first.x / input.scale),
    y: Math.floor(first.y / input.scale),
    measured: seen.size,
    threshold: budget.colors,
    hint: `this cell uses ${seen.size} colors and the lock allows ${budget.colors} (${budget.field}): redraw it with fewer tokens, or raise ${budget.field} in style.lock.json if the whole project needs more; to accept it, add an override { "target": "${input.sheet}", "field": "rule:PX-02", "reason": "..." }`,
  };
}

/** PX-02: every cell of a pixel sheet stays within the lock's color budget. Image sheets (no palette indices) have nothing to count. */
export const colorBudget: Check = {
  id: 'color-budget',
  rules: ['PX-02'],
  tier: 'A1',
  scope: 'sheet',
  run(input) {
    const budget = budgetOf(input.lock);
    if (budget === null || input.indices === null) return [];
    const findings: Finding[] = [];
    for (const cell of input.cells) {
      const found = overBudget(input, input.indices, cell, budget);
      if (found) findings.push(found);
    }
    return findings;
  },
};
