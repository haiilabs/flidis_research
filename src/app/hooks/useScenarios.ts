/**
 * useScenarios - persisted scenario catalog.
 *
 * Scenarios are authored in `/scenarios` and persisted in the `scenarios`
 * store via the DB adapter. There is no local seed catalog: an empty database should
 * stay empty until a researcher builds or imports a scenario.
 *
 * Subscribers are notified via a small module-level pub/sub when any scenario
 * is saved or deleted, so `/scenarios` changes surface in PFDHost's picker
 * without a page reload.
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import type { GeneratedScenario } from '../scenarios/types';
import { DB } from '../utils/db';

type Listener = () => void;
const listeners = new Set<Listener>();

/** Subscribers re-fetch from the DB adapter on the next tick. */
export function notifyScenariosChanged(): void {
  for (const fn of listeners) fn();
}

export function useScenarios(): GeneratedScenario[] {
  const [scenarios, setScenarios] = useState<GeneratedScenario[]>([]);
  const mountedRef = useRef(false);

  const refetch = useCallback(async () => {
    const rows = await DB.listScenarios();
    if (!mountedRef.current) return;
    setScenarios(rows.map(r => r.params));
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refetch();
    listeners.add(refetch);
    return () => {
      mountedRef.current = false;
      listeners.delete(refetch);
    };
  }, [refetch]);

  return scenarios;
}
