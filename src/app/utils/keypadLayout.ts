/**
 * Logical keypad grid geometry + Manhattan shortest-path helper.
 *
 * Provenance: extracted from the rendered digit grid in
 * `src/app/components/pfd/modalities/KeypadControls.tsx` (`grid
 * grid-cols-3`, digit block ~lines 369-410), 2026-07-02. Spatial navigation
 * (`src/app/utils/spatialNavigation.ts`, driven by
 * `src/app/hooks/useJoystickKeypadNavigation.ts`) is nearest-in-direction on
 * DOM centres — one grid cell per hat press, edge-blocked, no wrap — so this
 * logical grid is exact for the joystick hat-navigation step count used by
 * the Set-2 execution-count predictor.
 *
 * Grid (row, col), 0-indexed:
 *
 *   row 0:  1{0,0}  2{0,1}  3{0,2}
 *   row 1:  4{1,0}  5{1,1}  6{1,2}
 *   row 2:  7{2,0}  8{2,1}  9{2,2}
 *   row 3:  +/-{3,0}  0{3,1}  CLR{3,2}
 *   row 4:  ENT (col-span-3 — full width, see below)
 *
 * Only the keys on the value-entry path (digits `0`-`9` and `ENT`) are
 * required by callers; `+/-` and `CLR` are included for completeness but are
 * not part of the modelled navigation path. The IAS/HDG/ALT/VS mode buttons
 * live in a separate container and are intentionally NOT modelled here —
 * mode-button traversal is folded into the single activate/select count
 * elsewhere; observed navigation excess over this ideal is a separately
 * measured efficiency finding, not part of the prediction.
 */
export const KEYPAD_LAYOUT: Record<string, { row: number; col: number }> = {
  '1': { row: 0, col: 0 },
  '2': { row: 0, col: 1 },
  '3': { row: 0, col: 2 },
  '4': { row: 1, col: 0 },
  '5': { row: 1, col: 1 },
  '6': { row: 1, col: 2 },
  '7': { row: 2, col: 0 },
  '8': { row: 2, col: 1 },
  '9': { row: 2, col: 2 },
  '+/-': { row: 3, col: 0 },
  '0': { row: 3, col: 1 },
  'CLR': { row: 3, col: 2 },
  // ENT is a single col-span-3 button spanning the whole bottom row. Its row
  // is used only by the ENT special-case in manhattanSteps below — its col
  // is irrelevant (see that function for why).
  'ENT': { row: 4, col: 1 },
};

/**
 * DOM order lands the joystick's initial focus on digit `1` (top-left of
 * the digit grid) after mode-select — the mode buttons (IAS/HDG/ALT/VS) are
 * a separate focus container and are not part of this model (see module
 * doc). This is the Set-2 model's digit-navigation home.
 */
export const START_KEY = '1';

/** Row index of the full-width ENT button (see manhattanSteps). */
const ENT_ROW = 4;

/**
 * Hat-press (grid-step) distance between two keypad keys.
 *
 * ENT is special-cased: it is a single `col-span-3` button spanning the
 * whole bottom row, so it is reachable via one "down" press from ANY column
 * in row 3 — its centre is the only element below every column, so
 * findNeighbour's nearest-in-direction pick always lands there in one step
 * regardless of the approaching column. Distance to/from ENT is therefore
 * column-independent: `|ENT_ROW - other.row|`. Plain Manhattan
 * (`|Δrow| + |Δcol|`) would over-count from columns 0 and 2 — e.g. `9`
 * sits at {row:2, col:2}, so plain Manhattan to ENT{row:4, col:1} gives
 * 2 + 1 = 3, but the real UI reaches it in 2 hat-presses (down, down).
 *
 * Every other pair uses plain 4-way Manhattan distance (no wrap), which is
 * exact because the digit block is a complete, regular 4x3 grid.
 */
export function manhattanSteps(from: string, to: string): number {
  const a = KEYPAD_LAYOUT[from], b = KEYPAD_LAYOUT[to];
  if (!a || !b) throw new Error(`unknown keypad key: ${from} / ${to}`);

  if (from === 'ENT' || to === 'ENT') {
    const other = from === 'ENT' ? b : a;
    return Math.abs(ENT_ROW - other.row);
  }

  return Math.abs(a.row - b.row) + Math.abs(a.col - b.col);
}
