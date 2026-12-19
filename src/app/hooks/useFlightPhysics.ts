/**
 * useFlightPhysics
 *
 * Cosmetic instrument-side smoothing toward target values + a rate-plant
 * stick model that the (eventual) tracking task drives. The plant API
 * (setStickInput / setDisturbanceRate / stepAttitude) is preserved so the
 * new simulator can plug in without UI changes.
 *
 * No backend coupling — only AudioService (pure browser API).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioService } from '../utils/audio';

export interface FlightData {
  pitch: number;
  roll: number;
  airspeed: number;
  altitude: number;
  heading: number;
  vsi: number;
}

export interface FlightTargets {
  airspeed: number;
  altitude: number;
  heading: number;
  vsi: number;
}

export const PLANT_CONFIG = {
  K_PITCH:       15.0,
  K_ROLL:        20.0,
  STICK_CLAMP:   1.0,
} as const;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function tickAttitude(
  state:    { pitch: number; roll: number },
  stick:    { x: number; y: number },
  distRate: { pitch: number; roll: number },
  dt:       number,
): { pitch: number; roll: number } {
  const pitchRate = stick.y * PLANT_CONFIG.K_PITCH + distRate.pitch;
  const rollRate  = stick.x * PLANT_CONFIG.K_ROLL  + distRate.roll;
  return {
    pitch: state.pitch + pitchRate * dt,
    roll:  state.roll  + rollRate  * dt,
  };
}

export function useFlightPhysics(initialData: FlightData) {
  const [flightData, setFlightData] = useState<FlightData>(initialData);
  const [targets, setTargets] = useState<FlightTargets>({
    airspeed: initialData.airspeed,
    altitude: initialData.altitude,
    heading:  initialData.heading,
    vsi:      initialData.vsi,
  });

  const isSettledRef = useRef(true);

  const stickXRef         = useRef(0);
  const stickYRef         = useRef(0);
  const distPitchRateRef  = useRef(0);
  const distRollRateRef   = useRef(0);

  // The setters are useCallback'd so consumers (PFDHost / modalities) can
  // safely list them as effect deps without triggering re-render loops.
  // The closures capture only refs (never closing over state), so empty
  // deps are correct.
  const resetPhysics = useCallback(() => {
    setFlightData(initialData);
    setTargets({
      airspeed: initialData.airspeed,
      altitude: initialData.altitude,
      heading:  initialData.heading,
      vsi:      initialData.vsi,
    });
    stickXRef.current        = 0;
    stickYRef.current        = 0;
    distPitchRateRef.current = 0;
    distRollRateRef.current  = 0;
    isSettledRef.current     = true;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setStickInput = useCallback((sx: number, sy: number, _opts?: { mode?: 'absolute' }) => {
    stickXRef.current = clamp(sx, -PLANT_CONFIG.STICK_CLAMP, PLANT_CONFIG.STICK_CLAMP);
    stickYRef.current = clamp(sy, -PLANT_CONFIG.STICK_CLAMP, PLANT_CONFIG.STICK_CLAMP);
  }, []);

  const setDisturbanceRate = useCallback((pitchDotDeg: number, rollDotDeg: number) => {
    distPitchRateRef.current = pitchDotDeg;
    distRollRateRef.current  = rollDotDeg;
  }, []);

  const stepAttitude = useCallback((dt: number) => {
    setFlightData(prev => ({
      ...prev,
      ...tickAttitude(
        prev,
        { x: stickXRef.current, y: stickYRef.current },
        { pitch: distPitchRateRef.current, roll: distRollRateRef.current },
        dt,
      ),
    }));
  }, []);

  const setTarget = useCallback((mode: keyof FlightTargets, value: number) => {
    setTargets(prev => ({ ...prev, [mode]: value }));
  }, []);

  const lastTimeRef = useRef(Date.now());
  const prevDiffsRef = useRef({ airspeed: 0, altitude: 0, heading: 0, vsi: 0 });

  useEffect(() => {
    let animationFrameId: number;

    const loop = () => {
      const now = Date.now();
      const dt = Math.min((now - lastTimeRef.current) / 1000, 0.1);
      lastTimeRef.current = now;

      setFlightData(prev => {
        const next = { ...prev };

        // 1. Airspeed
        const iasDiff = targets.airspeed - next.airspeed;
        const prevIasDiff = prevDiffsRef.current.airspeed;
        if (Math.abs(iasDiff) > 0.5) {
          next.airspeed += Math.sign(iasDiff) * Math.min(Math.abs(iasDiff), 9 * dt);
          if (Math.abs(iasDiff) <= 10 && Math.abs(prevIasDiff) > 10) AudioService.playTargetApproaching();
        } else {
          next.airspeed = targets.airspeed;
          if (Math.abs(prevIasDiff) > 0.5) AudioService.playTargetReached();
        }
        prevDiffsRef.current.airspeed = iasDiff;

        // 2. Heading (scaled rate: 18 deg/s)
        let hdgDiff = targets.heading - next.heading;
        while (hdgDiff > 180) hdgDiff -= 360;
        while (hdgDiff < -180) hdgDiff += 360;

        const prevHdgDiff = prevDiffsRef.current.heading;
        if (Math.abs(hdgDiff) > 0.5) {
          next.heading += Math.sign(hdgDiff) * Math.min(Math.abs(hdgDiff), 18 * dt);
          while (next.heading <= 0) next.heading += 360;
          while (next.heading > 360) next.heading -= 360;
          if (Math.abs(hdgDiff) <= 10 && Math.abs(prevHdgDiff) > 10) AudioService.playTargetApproaching();
        } else {
          next.heading = targets.heading;
          if (Math.abs(prevHdgDiff) > 0.5) AudioService.playTargetReached();
        }
        prevDiffsRef.current.heading = hdgDiff;

        // 3. Altitude + VSI
        let desiredVSI = targets.vsi;
        const altDiff = targets.altitude - next.altitude;
        const prevAltDiff = prevDiffsRef.current.altitude;

        if (Math.abs(altDiff) <= 1000 && Math.abs(prevAltDiff) > 1000) AudioService.playTargetApproaching();

        if (targets.vsi === 0 && Math.abs(altDiff) >= 5) {
          desiredVSI = Math.sign(altDiff) * Math.min(Math.abs(altDiff) * 7.2, 54000);
        }

        if (Math.abs(altDiff) < 5) {
          next.altitude = targets.altitude;
          desiredVSI = 0;
          setTargets(t => t.vsi !== 0 ? { ...t, vsi: 0 } : t);
        }
        prevDiffsRef.current.altitude = altDiff;

        const vsiDiff = desiredVSI - next.vsi;
        const prevVsi = prevDiffsRef.current.vsi;
        if (Math.abs(vsiDiff) > 5) {
          next.vsi += Math.sign(vsiDiff) * Math.min(Math.abs(vsiDiff), 540000 * dt);
        } else {
          next.vsi = desiredVSI;
        }

        if (Math.abs(next.vsi) < 5 && Math.abs(prevVsi) >= 5) AudioService.playTargetReached();
        prevDiffsRef.current.vsi = next.vsi;

        if (next.vsi !== 0) next.altitude += (next.vsi / 60) * dt;

        const hdgSettleDiff = ((targets.heading - next.heading + 540) % 360) - 180;
        isSettledRef.current =
          Math.abs(targets.airspeed - next.airspeed) <= 0.5 &&
          Math.abs(hdgSettleDiff)                    <= 0.5 &&
          Math.abs(targets.altitude - next.altitude) <  5;

        return next;
      });

      animationFrameId = requestAnimationFrame(loop);
    };

    animationFrameId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(animationFrameId);
  }, [targets]);

  return {
    flightData, targets, setTarget,
    resetPhysics, isSettledRef,
    setStickInput, setDisturbanceRate, stepAttitude,
    stickXRef, stickYRef,
  };
}
