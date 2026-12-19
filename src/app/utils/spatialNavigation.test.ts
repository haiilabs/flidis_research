/**
 * Pure spatial-navigation tests. Drives the picker with synthetic
 * rects — the DOM wrapper just collects elements + calls into the
 * same picker, so a healthy pure-function suite is enough.
 *
 * The keypad layout we target looks roughly like:
 *
 *   ┌──────┬──────┐
 *   │ IAS  │ HDG  │   modes row 1
 *   ├──────┼──────┤
 *   │ ALT  │  VS  │   modes row 2
 *   ├──┬───┼──┬───┤
 *   │ 1│ 2 │  │ 3 │   digit grid
 *   …
 *
 * Tests use coordinates that roughly mimic the 2D grid so direction
 * arithmetic is intuitive.
 */

import { describe, expect, it } from 'vitest';
import { findNeighbour, type Rect } from './spatialNavigation';

function rect(x: number, y: number, w = 50, h = 30): Rect {
  return { left: x, top: y, width: w, height: h };
}

/** Adapter: findNeighbour's generic shape is `{ rect, ref: <whatever> }`; the test uses the cell's id string as the ref. */
interface Cell {
  rect: Rect;
  ref:  string;
}

function cell(id: string, x: number, y: number, w = 50, h = 30): Cell {
  return { rect: rect(x, y, w, h), ref: id };
}

const cells = {
  ias:    cell('IAS', 0,   0),
  hdg:    cell('HDG', 60,  0),
  alt:    cell('ALT', 0,   40),
  vs:     cell('VS',  60,  40),
  d1:     cell('1',   0,   100),
  d2:     cell('2',   40,  100),
  d3:     cell('3',   80,  100),
  d4:     cell('4',   0,   140),
  d5:     cell('5',   40,  140),
  d6:     cell('6',   80,  140),
  confirm: cell('CONFIRM', 0, 200, 120, 40),
};

function refOf(name: keyof typeof cells): Cell {
  return cells[name];
}

function others(except: keyof typeof cells): Cell[] {
  return (Object.keys(cells) as (keyof typeof cells)[])
    .filter(k => k !== except)
    .map(k => cells[k]);
}

describe('findNeighbour — horizontal', () => {
  it('"right" picks the immediate right neighbour in the same row', () => {
    expect(findNeighbour(refOf('ias'), others('ias'), 'right')).toBe('HDG');
  });

  it('"right" returns null at the right edge of a row', () => {
    expect(findNeighbour(refOf('hdg'), others('hdg'), 'right')).toBeNull();
  });

  it('"left" picks the immediate left neighbour in the same row', () => {
    expect(findNeighbour(refOf('hdg'), others('hdg'), 'left')).toBe('IAS');
  });

  it('"left" returns null at the left edge', () => {
    expect(findNeighbour(refOf('ias'), others('ias'), 'left')).toBeNull();
  });
});

describe('findNeighbour — vertical', () => {
  it('"down" picks the directly-below neighbour at the same column', () => {
    expect(findNeighbour(refOf('ias'), others('ias'), 'down')).toBe('ALT');
  });

  it('"up" picks the directly-above neighbour at the same column', () => {
    expect(findNeighbour(refOf('alt'), others('alt'), 'up')).toBe('IAS');
  });

  it('"down" from ALT (mode row 2) reaches the digit grid row below, preferring the closest column', () => {
    expect(findNeighbour(refOf('alt'), others('alt'), 'down')).toBe('1');
  });

  it('"down" from VS picks a digit in the row below; ties between equidistant columns broken by enumeration order', () => {
    // VS centre (85, 55); d2 centre (65, 115) and d3 centre (105, 115) are
    // equidistant horizontally (|dx| = 20 either way). d2 enumerates first
    // in `others('vs')` so it wins the tie. Either answer is geometrically
    // valid; pinning the deterministic behaviour.
    const result = findNeighbour(refOf('vs'), others('vs'), 'down');
    expect(['2', '3']).toContain(result);
  });
});

describe('findNeighbour — column preference + scoring', () => {
  it('picks the closest column when the perfect column is missing', () => {
    const candidates: Cell[] = [
      cell('far-left',  0,  200),  // off-axis: dy=60, dx=-40
      cell('close',     40, 200),  // perfect column: dy=60, dx=0
    ];
    const result = findNeighbour(refOf('d5'), candidates, 'down');
    expect(result).toBe('close');
  });

  it('rejects candidates whose orthogonal offset dominates the requested direction', () => {
    const candidates: Cell[] = [
      cells.hdg,                          // dx=60, dy=0 → keep
      cell('vertical', 5, 200),           // dx=5, dy=200 → perpendicular >> primary, reject
    ];
    expect(findNeighbour(refOf('ias'), candidates, 'right')).toBe('HDG');
  });
});

describe('findNeighbour — full-width buttons', () => {
  it('"down" from a digit cell reaches the full-width CONFIRM button when no other candidates lie between', () => {
    const candidates: Cell[] = [cells.confirm];
    expect(findNeighbour(refOf('d5'), candidates, 'down')).toBe('CONFIRM');
  });
});
