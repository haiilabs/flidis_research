/**
 * Seed a deterministic synthetic demo dataset into the local FLIDIS SQLite DB.
 *
 * Creates one complete 8-trial synthetic participant run (`DEMO001`):
 *   - 2 secondary-free baselines (`low`, `high`)
 *   - 6 dual-task trials (`low`/`high` x `keypad`, `physical-keypad`, `hands-free`)
 *
 * Uses the exact FLIDIS v2.2 rate-integrator plant (K_PITCH=15, K_ROLL=20 deg/s),
 * non-harmonic sum-of-sines disturbance (low: 7 comps @ 2 deg/s RMS; high: 10 comps
 * @ 4 deg/s RMS; 4 s raised-cosine onset; mulberry32 seed 2026), and a deterministic
 * synthetic bot pilot whose control authority dips during secondary callouts so
 * `/results`, `/results/:sessionId`, `/results/participants/DEMO001`, and cohort CSV
 * exports work out of the box without any real participant data.
 *
 * Usage:
 *   npm run seed:demo
 *   node scripts/seed-demo.mjs --force
 *   node scripts/seed-demo.mjs --db data/demo.sqlite --duration 60 --force
 */

import { openFlidisDatabase } from '../src/server/database.mjs';

const FREQUENCY_GRID_HZ = [
  0.017, 0.037, 0.061, 0.091, 0.137,
  0.211, 0.317, 0.463, 0.719, 1.103,
];
const PRESET_RMS = { low: 2, high: 4 };
const PRESET_COUNT = { low: 7, high: 10 };
const K_PITCH = 15.0;
const K_ROLL = 20.0;
const ONSET_S = 4;
const ERROR_NORM_DEG = 90;
const DT = 1 / 60;

const MODALITIES = [
  {
    patternId: 'touch.keypad',
    interactionStyle: 'keypad',
    label: 'Touch Keypad',
    calloutDurationS: 5.2,
    pilotGainScaleDuringCallout: 0.55,
    remnantDuringCallout: 0.08,
    panelDwellProb: 0.50,
    tlx: { mentalDemand: 45, physicalDemand: 40, temporalDemand: 45, performance: 35, effort: 50, frustration: 30 },
    mrq: { visualLexical: 2, spatialPositional: 3, spatialAttentive: 3, shortTermMemory: 2, manual: 3, vocal: 0, auditoryLinguistic: 0 },
    usability: { overallEase: 2, confidence: 2, useWhileFlying: 2, errorRecovery: 2, perceivedSpeed: 2 },
  },
  {
    patternId: 'physical.joystick.keypad',
    interactionStyle: 'physical-keypad',
    label: 'Joystick Keypad',
    calloutDurationS: 10.5,
    pilotGainScaleDuringCallout: 0.30,
    remnantDuringCallout: 0.14,
    panelDwellProb: 0.48,
    tlx: { mentalDemand: 60, physicalDemand: 65, temporalDemand: 60, performance: 55, effort: 65, frustration: 55 },
    mrq: { visualLexical: 2, spatialPositional: 3, spatialAttentive: 3, shortTermMemory: 2, manual: 3, vocal: 0, auditoryLinguistic: 0 },
    usability: { overallEase: 3, confidence: 3, useWhileFlying: 3, errorRecovery: 3, perceivedSpeed: 4 },
  },
  {
    patternId: 'voice.handsfree',
    interactionStyle: 'hands-free',
    label: 'Voice Handsfree',
    calloutDurationS: 8.4,
    pilotGainScaleDuringCallout: 0.85,
    remnantDuringCallout: 0.03,
    panelDwellProb: 0.16,
    tlx: { mentalDemand: 50, physicalDemand: 35, temporalDemand: 50, performance: 40, effort: 45, frustration: 45 },
    mrq: { visualLexical: 2, spatialPositional: 2, spatialAttentive: 2, shortTermMemory: 2, manual: 2, vocal: 3, auditoryLinguistic: 2 },
    usability: { overallEase: 2, confidence: 2, useWhileFlying: 2, errorRecovery: 3, perceivedSpeed: 3 },
  },
];

const DEMO_AOIS = [
  { label: 'pfd', level: 'coarse', x: 0.04, y: 0.10, w: 0.56, h: 0.82 },
  { label: 'attitude', level: 'fine', parent: 'pfd', x: 0.16, y: 0.20, w: 0.32, h: 0.52 },
  { label: 'tapes', level: 'fine', parent: 'pfd', x: 0.05, y: 0.20, w: 0.10, h: 0.52 },
  { label: 'callout_banner', level: 'fine', parent: 'pfd', x: 0.16, y: 0.12, w: 0.32, h: 0.07 },
  { label: 'control_panel', level: 'coarse', x: 0.64, y: 0.10, w: 0.32, h: 0.82 },
];

function parseArgs(argv) {
  let dbPath;
  let force = false;
  let durationS = 60;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--force') force = true;
    else if (arg === '--db' && argv[i + 1]) dbPath = argv[++i];
    else if (arg === '--duration' && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed >= 25) durationS = parsed;
    }
  }
  return { dbPath, force, durationS };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createDisturbance(preset, seed = 2026) {
  const count = PRESET_COUNT[preset];
  const rms = PRESET_RMS[preset];
  const amplitude = rms / Math.sqrt(count / 2);
  const rand = mulberry32(seed);
  const makeAxis = () => FREQUENCY_GRID_HZ.slice(0, count).map(frequencyHz => ({
    frequencyHz,
    amplitude,
    phaseRad: 2 * Math.PI * rand(),
  }));
  return { pitch: makeAxis(), roll: makeAxis() };
}

function raisedCosine(t, onsetS) {
  if (onsetS <= 0) return 1;
  if (t <= 0) return 0;
  if (t >= onsetS) return 1;
  return 0.5 - 0.5 * Math.cos((Math.PI * t) / onsetS);
}

function sampleAxis(components, t) {
  let sum = 0;
  for (const c of components) {
    sum += c.amplitude * Math.sin(2 * Math.PI * c.frequencyHz * t + c.phaseRad);
  }
  return sum;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function demoCalloutsForDuration(durationS) {
  // Default 60 s demo places 3 callouts cleanly inside steady-state; for 180 s
  // runs, uses the canonical 30 / 80 / 130 s schedule.
  const times = durationS >= 180 ? [30, 80, 130] : [14, 30, 44];
  return [
    { id: 'slot-1-ias', param: 'IAS', value: 240, text: 'Set IAS 240', time: times[0], duration: 15 },
    { id: 'slot-2-alt', param: 'ALT', value: 12000, text: 'Set ALT 12000', time: times[1], duration: 15 },
    { id: 'slot-3-hdg', param: 'HDG', value: 270, text: 'Set HDG 270', time: times[2], duration: 15 },
  ];
}

function simulateTrial({ preset, modality, isBaseline, durationS, botSeed }) {
  const disturbance = createDisturbance(preset, 2026);
  const rng = mulberry32(botSeed);
  const callouts = isBaseline ? [] : demoCalloutsForDuration(durationS);
  const calloutWindows = callouts.map(co => {
    const dur = Math.min(co.duration - 0.5, modality.calloutDurationS * (preset === 'high' ? 1.15 : 0.95));
    return { ...co, start: co.time, end: co.time + dur };
  });

  const frames = Math.round(durationS / DT);
  let pitch = 0;
  let roll = 0;
  let errorSquareSum = 0;
  let stickEnergy = 0;
  let totalTime = 0;
  const trackingRows = [];
  const gazeRows = [];

  const baseGain = preset === 'high' ? 0.14 : 0.16;
  const baseRemnant = preset === 'high' ? 0.045 : 0.03;

  for (let i = 0; i < frames; i += 1) {
    const t = i * DT;
    const env = raisedCosine(t, ONSET_S);
    const dPitch = env * sampleAxis(disturbance.pitch, t);
    const dRoll = env * sampleAxis(disturbance.roll, t);

    const inCallout = calloutWindows.some(w => t >= w.start && t <= w.end);
    const gainScale = inCallout ? modality.pilotGainScaleDuringCallout : 1.0;
    const remScale = baseRemnant + (inCallout ? modality.remnantDuringCallout : 0);

    // Proportional error cancellation + feedforward disturbance opposition + remnant
    const noisePitch = (rng() * 2 - 1) * remScale;
    const noiseRoll = (rng() * 2 - 1) * remScale;
    const stickY = clamp((-baseGain * pitch - (dPitch / K_PITCH) * 0.65) * gainScale + noisePitch, -1, 1);
    const stickX = clamp((-baseGain * roll - (dRoll / K_ROLL) * 0.65) * gainScale + noiseRoll, -1, 1);

    pitch += (stickY * K_PITCH + dPitch) * DT;
    roll += (stickX * K_ROLL + dRoll) * DT;

    const errSq = pitch * pitch + roll * roll;
    const stickSq = stickX * stickX + stickY * stickY;
    errorSquareSum += errSq * DT;
    stickEnergy += stickSq * DT;
    totalTime += DT;

    const rmse = Math.sqrt(errorSquareSum / totalTime);
    trackingRows.push({
      t,
      dt: DT,
      primaryTaskId: 'regulator',
      taskPhase: 'baseline',
      pitch,
      roll,
      targetPitch: 0,
      targetRoll: 0,
      pitchError: pitch,
      rollError: roll,
      rmse,
      nrmse: rmse / ERROR_NORM_DEG,
      userDx: stickX,
      userDy: stickY,
      stickX,
      stickY,
      disturbancePitchRate: dPitch,
      disturbanceRollRate: dRoll,
      controlEffort: 0,
      ecs: 0,
      dcContrib: 0,
      ceContrib: 0,
      ecsDcSumTotal: 0,
      ecsCeSumTotal: 0,
      fadeFactor: 1,
      accumulatorsActive: i + 1,
      trackingStatus: 'running',
      isAuto: false,
      sensitivity: 3,
    });

    // Emit synthetic Tobii gaze at 30 Hz (every 2nd frame) on a 1920x1080 viewport.
    if (i % 2 === 0) {
      const lookPanel = inCallout && rng() < modality.panelDwellProb;
      const box = lookPanel ? DEMO_AOIS[4] : DEMO_AOIS[1];
      const gx = (box.x + box.w * (0.25 + 0.5 * rng())) * 1920;
      const gy = (box.y + box.h * (0.25 + 0.5 * rng())) * 1080;
      gazeRows.push({ t, x: gx, y: gy, vw: 1920, vh: 1080 });
    }
  }

  const rmseMean = Math.sqrt(errorSquareSum / totalTime);
  const stickRms = Math.sqrt(stickEnergy / totalTime);
  return {
    trackingRows,
    gazeRows,
    calloutWindows,
    summaryMetrics: {
      durationS,
      rmseMean,
      nrmseFinal: rmseMean / ERROR_NORM_DEG,
      stickRms,
      stickEnergy,
      disturbanceOnsetT: ONSET_S,
    },
  };
}

function main() {
  const { dbPath, force, durationS } = parseArgs(process.argv.slice(2));
  const handle = openFlidisDatabase(dbPath ? { path: dbPath } : {});
  const { db } = handle;

  try {
    const runId = 'demo-run-001';
    const existing = db.prepare('SELECT id FROM experiment_runs WHERE id = ?').get(runId);
    if (existing && !force) {
      console.log(`[seed-demo] Demo run "${runId}" already exists in ${handle.path}. Pass --force to recreate.`);
      return;
    }

    if (existing && force) {
      db.prepare("DELETE FROM sessions WHERE id LIKE 'demo-s-%'").run();
      db.prepare('DELETE FROM experiment_runs WHERE id = ?').run(runId);
    }

    const baseTimeMs = Date.parse('2026-09-01T10:00:00.000Z');
    const trialPlan = [
      { trialIndex: 0, role: 'baseline', preset: 'low', modality: MODALITIES[0] },
      { trialIndex: 1, role: 'baseline', preset: 'high', modality: MODALITIES[0] },
      { trialIndex: 2, role: 'experiment', preset: 'low', modality: MODALITIES[0] },
      { trialIndex: 3, role: 'experiment', preset: 'high', modality: MODALITIES[0] },
      { trialIndex: 4, role: 'experiment', preset: 'low', modality: MODALITIES[1] },
      { trialIndex: 5, role: 'experiment', preset: 'high', modality: MODALITIES[1] },
      { trialIndex: 6, role: 'experiment', preset: 'low', modality: MODALITIES[2] },
      { trialIndex: 7, role: 'experiment', preset: 'high', modality: MODALITIES[2] },
    ];

    const insertRun = db.prepare(`
      INSERT INTO experiment_runs (
        id, participant_id, status, modality_order_json, trial_sequence_json,
        ranking_json, created_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertSession = db.prepare(
      'INSERT INTO sessions (id, created_at, params_json, summary_json) VALUES (?, ?, ?, ?)',
    );
    const insertTracking = db.prepare(
      'INSERT INTO tracking_samples (session_id, t, sample_json) VALUES (?, ?, ?)',
    );
    const insertGaze = db.prepare(
      'INSERT INTO gaze_samples (session_id, t, sample_json) VALUES (?, ?, ?)',
    );
    const insertInterval = db.prepare(
      'INSERT INTO task_intervals (session_id, t, event_type, callout_id, event_json) VALUES (?, ?, ?, ?, ?)',
    );
    const insertDataEntry = db.prepare(
      'INSERT INTO data_entries (session_id, t_confirm, event_json) VALUES (?, ?, ?)',
    );
    const insertPatternLog = db.prepare(
      'INSERT INTO pattern_log_entries (session_id, execution_id, pattern_id, t, kind, entry_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insertAssessment = db.prepare(
      'INSERT INTO assessments (session_id, assessment_type, completed_at, result_json) VALUES (?, ?, ?, ?)',
    );

    db.exec('BEGIN');
    try {
      const createdAt = new Date(baseTimeMs).toISOString();
      const completedAt = new Date(baseTimeMs + 8 * 120_000).toISOString();

      insertRun.run(
        runId,
        'DEMO001',
        'completed',
        JSON.stringify(MODALITIES.map(m => m.patternId)),
        JSON.stringify(trialPlan.map(t => ({
          trialIndex: t.trialIndex,
          sessionType: t.role,
          modalityId: t.modality.patternId,
          load: t.preset,
          sessionId: `demo-s-${t.trialIndex + 1}`,
          status: 'completed',
        }))),
        JSON.stringify({
          ranks: { 'voice.handsfree': 1, 'touch.keypad': 2, 'physical.joystick.keypad': 3 },
        }),
        createdAt,
        completedAt,
      );

      let totalTracking = 0;
      for (const trial of trialPlan) {
        const sid = `demo-s-${trial.trialIndex + 1}`;
        const startIso = new Date(baseTimeMs + trial.trialIndex * 120_000).toISOString();
        const endIso = new Date(baseTimeMs + trial.trialIndex * 120_000 + durationS * 1000).toISOString();
        const isBaseline = trial.role === 'baseline';
        const sim = simulateTrial({
          preset: trial.preset,
          modality: trial.modality,
          isBaseline,
          durationS,
          botSeed: 9001 + trial.trialIndex * 37,
        });

        const params = {
          participantId: 'DEMO001',
          sessionLabel: `Synthetic ${trial.role} (${trial.preset}${isBaseline ? '' : ` · ${trial.modality.label}`})`,
          sessionType: trial.role,
          interactionStyle: trial.modality.interactionStyle,
          controlPanelSide: 'right',
          primaryTaskId: 'regulator',
          scenarioId: `demo-sc-${trial.role}-${trial.preset}`,
          scenarioName: `Demo ${trial.role} (${trial.preset})`,
          disturbancePreset: trial.preset,
          runId,
          trialIndex: trial.trialIndex,
        };
        const summary = {
          endedAt: endIso,
          outcome: 'completed',
          gazeSource: 'tobii',
          gazeLostDuringSession: false,
          gazeAois: DEMO_AOIS,
          ...sim.summaryMetrics,
        };
        insertSession.run(sid, startIso, JSON.stringify(params), JSON.stringify(summary));

        for (const row of sim.trackingRows) {
          insertTracking.run(sid, row.t, JSON.stringify(row));
        }
        totalTracking += sim.trackingRows.length;

        for (const g of sim.gazeRows) {
          insertGaze.run(sid, g.t, JSON.stringify(g));
        }

        // Continuous primary-task execution window (ADR 0008).
        const primaryExecId = `${sid}-exec-primary`;
        insertPatternLog.run(
          sid, primaryExecId, 'physical.joystick.regulator', 0, 'execution_start',
          JSON.stringify({ t: 0, kind: 'execution_start', executionId: primaryExecId, patternId: 'physical.joystick.regulator' }),
        );
        insertPatternLog.run(
          sid, primaryExecId, 'physical.joystick.regulator', durationS, 'execution_commit',
          JSON.stringify({
            t: durationS,
            kind: 'execution_commit',
            executionId: primaryExecId,
            durationMs: durationS * 1000,
            payload: {
              taskKind: 'regulator',
              durationS,
              rmseMean: sim.summaryMetrics.rmseMean,
              rmseFinal: sim.summaryMetrics.rmseMean,
              stickRms: sim.summaryMetrics.stickRms,
              stickEnergy: sim.summaryMetrics.stickEnergy,
              controlEffortTotal: 0,
              ecsFinal: 0,
              finalPhase: 'baseline',
            },
          }),
        );

        // Secondary callouts, data entries, and transactional pattern executions.
        for (let idx = 0; idx < sim.calloutWindows.length; idx += 1) {
          const w = sim.calloutWindows[idx];
          const execId = `${sid}-exec-sec-${idx + 1}`;
          const durMs = Math.round((w.end - w.start) * 1000);

          insertInterval.run(
            sid, w.start, 'callout_issued', w.id,
            JSON.stringify({
              t: w.start,
              eventType: 'callout_issued',
              calloutId: w.id,
              param: w.param,
              value: w.text,
              expectedValue: w.value,
            }),
          );
          insertInterval.run(
            sid, w.end, 'callout_response', w.id,
            JSON.stringify({
              t: w.end,
              eventType: 'callout_response',
              calloutId: w.id,
              param: w.param,
              expectedValue: w.value,
              observedValue: w.value,
              valueMatches: true,
            }),
          );
          insertDataEntry.run(
            sid, w.end,
            JSON.stringify({
              mode: w.param,
              valueBefore: w.param === 'IAS' ? 200 : w.param === 'ALT' ? 10000 : 360,
              valueEntered: w.value,
              valueAfter: w.value,
              isValid: true,
              isConfirmed: true,
              tModeSelect: w.start + 0.4,
              tEntryStart: w.start + 0.8,
              tConfirm: w.end,
              tFeedback: w.end,
              timeToEntryMs: 800,
              timeToConfirmMs: durMs,
              rmseAtEntry: sim.summaryMetrics.rmseMean,
              rmseAtConfirm: sim.summaryMetrics.rmseMean,
              pitchAtConfirm: 0,
              rollAtConfirm: 0,
              inputMethod: trial.modality.interactionStyle,
            }),
          );
          insertPatternLog.run(
            sid, execId, trial.modality.patternId, w.start + 0.4, 'execution_start',
            JSON.stringify({ t: w.start + 0.4, kind: 'execution_start', executionId: execId, patternId: trial.modality.patternId }),
          );
          insertPatternLog.run(
            sid, execId, trial.modality.patternId, w.end, 'execution_commit',
            JSON.stringify({
              t: w.end,
              kind: 'execution_commit',
              executionId: execId,
              durationMs: Math.max(100, durMs - 400),
              payload: { target: w.param, value: w.value },
            }),
          );
        }

        // Per-trial NASA-TLX + MRQ; attach end-of-block usability to high-load experiment cells.
        const loadBump = trial.preset === 'high' ? 10 : 0;
        const tlx = Object.fromEntries(
          Object.entries(trial.modality.tlx).map(([k, v]) => [k, clamp(v + loadBump, 0, 100)]),
        );
        insertAssessment.run(
          sid, 'nasa-tlx', endIso,
          JSON.stringify({ assessmentType: 'nasa-tlx', response: tlx, completedAt: endIso, durationMs: 14_000 }),
        );
        insertAssessment.run(
          sid, 'mrq', endIso,
          JSON.stringify({ assessmentType: 'mrq', response: trial.modality.mrq, completedAt: endIso, durationMs: 11_000 }),
        );
        if (!isBaseline && trial.preset === 'high') {
          insertAssessment.run(
            sid, 'flidis-usability', completedAt,
            JSON.stringify({
              assessmentType: 'flidis-usability',
              response: { ...trial.modality.usability, likedFeatures: 'Synthetic demo session', dislikedFeatures: '' },
              completedAt,
              durationMs: 12_000,
            }),
          );
        }
      }

      db.exec('COMMIT');
      console.log(
        `[seed-demo] Seeded synthetic participant DEMO001 (8 sessions, ${totalTracking} tracking samples, ${durationS}s/trial) into ${handle.path}`,
      );
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } finally {
    db.close();
  }
}

main();
