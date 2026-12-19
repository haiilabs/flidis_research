import React, { useEffect, useState } from 'react';
import { RouterProvider } from 'react-router';
import { router } from './routes';
import { ThemeProvider } from './context/ThemeContext';
import { DB, checkPersistenceStatus, subscribePersistenceStatus, type PersistenceStatus } from './utils/db';

let startupOrphanRecoveryStarted = false;

const PROBE_FLASH_DELAY_MS = 250;

export default function App() {
  const [persistenceStatus, setPersistenceStatus] = useState<PersistenceStatus | null>(null);
  const [probeSlow, setProbeSlow] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const updateStatus = async () => {
      const status = await checkPersistenceStatus();
      if (!cancelled) setPersistenceStatus(status);
    };

    void updateStatus();
    const unsubscribe = subscribePersistenceStatus(status => {
      if (!cancelled) setPersistenceStatus(status);
    });

    if (!startupOrphanRecoveryStarted) {
      startupOrphanRecoveryStarted = true;
      void DB.markOpenSessionsOrphaned()
        .finally(updateStatus);
    }

    const flashTimer = window.setTimeout(() => {
      if (!cancelled) setProbeSlow(true);
    }, PROBE_FLASH_DELAY_MS);

    return () => {
      cancelled = true;
      unsubscribe();
      window.clearTimeout(flashTimer);
    };
  }, []);

  return (
    <ThemeProvider>
      {persistenceStatus?.disabled
        ? <PersistenceFailureBanner status={persistenceStatus} />
        : persistenceStatus === null && probeSlow
        ? <PersistenceProbeBanner />
        : null}
      <RouterProvider router={router} />
    </ThemeProvider>
  );
}

function PersistenceFailureBanner({ status }: { status: PersistenceStatus }) {
  const detail = status.reason === 'server_unavailable'
    ? 'Start the local SQLite server with npm run dev:server before collecting data.'
    : 'Persistence requests are failing; current trial data may not be durable.';

  return (
    <div
      role="alert"
      className="border-b border-red-500/40 bg-red-950/90 px-4 py-3 text-sm text-red-50"
    >
      <span className="font-bold uppercase tracking-wider">Persistence offline</span>
      <span className="ml-3 text-red-100">{detail}</span>
    </div>
  );
}

function PersistenceProbeBanner() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b border-amber-500/40 bg-amber-900/60 px-4 py-2 text-xs text-amber-50"
    >
      <span className="font-semibold uppercase tracking-wider">Checking persistence…</span>
      <span className="ml-3 text-amber-100">
        Waiting on local SQLite API. Do not start a study run until this resolves.
      </span>
    </div>
  );
}
