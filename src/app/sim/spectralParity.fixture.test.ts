/**
 * TS<->Python drift guard for the McRuer spectral core (review 0014 §A3 /
 * 0015 register, "the guard half"). Loads the same
 * docs/reports/spectral_parity_fixture.json the Python side asserts
 * (docs/reports/test_spectral_parity.py) and re-computes CCF / CCF_corrective
 * / DRR through this repo's live instrument (regulatorSpectralMetrics.ts /
 * spectralAnalysis.ts) against the values pinned there. If either
 * implementation's numerics drift, this fails loudly instead of the two
 * ports silently disagreeing inside real reports. Mirrors the
 * flidisPredictor.fixture.test.ts / predictor_table.json pattern.
 *
 * If this test fails: that is a genuine TS<->Python numerical divergence,
 * not a fixture-staleness issue to paper over by loosening the tolerance.
 * Achieved TS<->Python parity at fixture creation: ~1e-15 relative
 * (floating-point roundoff); asserted tolerance 1e-9.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  computeRegulatorSpectralMetrics,
  type RegulatorFrameSample,
} from './regulatorSpectralMetrics';

// vitest runs with cwd = repo root (see flidisPredictor.fixture.test.ts);
// import.meta.url does not resolve to a usable file: URL under the jsdom
// transform here, so resolve from cwd like that fixture test does.
const FIXTURE_PATH = join(process.cwd(), 'docs', 'reports', 'spectral_parity_fixture.json');

interface FixtureSample {
  t: number;
  dt: number;
  stickX: number;
  stickY: number;
  disturbancePitchRate: number;
  disturbanceRollRate: number;
  pitchError: number;
  rollError: number;
}

interface SpectralParityFixture {
  _provenance: string;
  fs_hz: number;
  samples: FixtureSample[];
  expected: { ccf: number; ccfCorrective: number; drr: number };
}

const fixture: SpectralParityFixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf-8'));

// Achieved tolerance: the TS and Python spectral cores agree to better than
// 1e-9 relative on this fixture, i.e. floating-point-roundoff level
// agreement rather than a coarser numerical tolerance — consistent with
// "verbatim port" per the task brief.
const REL_TOL = 1e-9;

function relClose(actual: number, expected: number, tol = REL_TOL): boolean {
  if (expected === 0) return Math.abs(actual) <= tol;
  return Math.abs(actual - expected) / Math.abs(expected) <= tol;
}

describe('spectral_parity_fixture.json matches the TS spectral core', () => {
  const samples: RegulatorFrameSample[] = fixture.samples.map(s => ({
    t: s.t,
    stickX: s.stickX,
    stickY: s.stickY,
    disturbancePitchRate: s.disturbancePitchRate,
    disturbanceRollRate: s.disturbanceRollRate,
    pitchError: s.pitchError,
    rollError: s.rollError,
  }));

  const m = computeRegulatorSpectralMetrics(samples, { warmupS: 0 });

  it('fixture is not gated out', () => {
    expect(m.reason).toBeUndefined();
  });

  it('sample rate matches the fixture fs_hz', () => {
    expect(m.sampleRateHz).toBeCloseTo(fixture.fs_hz, 6);
  });

  it('ccf matches the pinned value', () => {
    expect(m.ccf).not.toBeNull();
    expect(relClose(m.ccf!, fixture.expected.ccf)).toBe(true);
  });

  it('ccfCorrective matches the pinned value', () => {
    expect(m.ccfCorrective).not.toBeNull();
    expect(relClose(m.ccfCorrective!, fixture.expected.ccfCorrective)).toBe(true);
  });

  it('drr matches the pinned value', () => {
    expect(m.drr).not.toBeNull();
    expect(relClose(m.drr!, fixture.expected.drr)).toBe(true);
  });
});
