import { describe, expect, it, beforeEach, vi } from 'vitest';
import { measureGazeAois } from './PFDHost';

function tag(label: string, level: string, parent: string | null, rect: {left:number;top:number;width:number;height:number}) {
  const el = document.createElement('div');
  el.setAttribute('data-gaze-aoi', label);
  el.setAttribute('data-gaze-level', level);
  if (parent) el.setAttribute('data-gaze-parent', parent);
  el.getBoundingClientRect = () => ({ ...rect, right: rect.left+rect.width, bottom: rect.top+rect.height, x: rect.left, y: rect.top, toJSON(){} }) as DOMRect;
  document.body.appendChild(el);
  return el;
}

describe('measureGazeAois (tagged scan)', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('emits one AOI per tagged element with label/level/parent + fractional geometry', () => {
    tag('PFD', 'coarse', null, { left: 0, top: 0, width: 1000, height: 500 });
    tag('Attitude', 'fine', 'PFD', { left: 100, top: 50, width: 200, height: 200 });
    const aois = measureGazeAois(document, { width: 1000, height: 500 });
    expect(aois).not.toBeNull();
    const pfd = aois!.find(a => a.label === 'PFD')!;
    expect(pfd.level).toBe('coarse'); expect(pfd.parent).toBeUndefined();
    expect(pfd.w).toBeCloseTo(1.0); expect(pfd.h).toBeCloseTo(1.0);
    const att = aois!.find(a => a.label === 'Attitude')!;
    expect(att.level).toBe('fine'); expect(att.parent).toBe('PFD');
    expect(att.x).toBeCloseTo(0.1); expect(att.y).toBeCloseTo(0.1);
    expect(att.w).toBeCloseTo(0.2); expect(att.h).toBeCloseTo(0.4);
  });

  it('skips zero-size elements and returns null when nothing measurable', () => {
    tag('Empty', 'fine', 'PFD', { left: 0, top: 0, width: 0, height: 0 });
    expect(measureGazeAois(document, { width: 1000, height: 500 })).toBeNull();
  });

  it('warns on (but still emits) a fine AOI below the 2% min-size floor', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // 18×40 px on a 2124×1053 viewport — the historical shrink-to-fit bug.
      tag('Value preview', 'fine', 'Control panel', { left: 1870, top: 370, width: 18, height: 40 });
      const aois = measureGazeAois(document, { width: 2124, height: 1053 });
      expect(aois).not.toBeNull();
      expect(aois!.find(a => a.label === 'Value preview')).toBeDefined(); // warn-only, not dropped
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('fine AOI "Value preview"');
      expect(warn.mock.calls[0][0]).toContain('fixed container');
    } finally {
      warn.mockRestore();
    }
  });

  it('does not warn for coarse AOIs or adequately sized fine AOIs', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      tag('Control panel', 'coarse', null, { left: 1500, top: 170, width: 10, height: 10 }); // tiny but coarse
      tag('Keypad', 'fine', 'Control panel', { left: 1535, top: 464, width: 373, height: 367 });
      measureGazeAois(document, { width: 2124, height: 1053 });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('defaults missing data-gaze-level to coarse', () => {
    const el = document.createElement('div');
    el.setAttribute('data-gaze-aoi', 'X');
    el.getBoundingClientRect = () => ({ left:0, top:0, width:10, height:10, right:10, bottom:10, x:0, y:0, toJSON(){} }) as DOMRect;
    document.body.appendChild(el);
    expect(measureGazeAois(document, { width: 100, height: 100 })![0].level).toBe('coarse');
  });
});
