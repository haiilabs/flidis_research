import { DB as IndexedDbDB } from './db.indexeddb';
import { createServerDbClient } from './serverDbClient';
import type { PersistenceStatus } from './db.indexeddb';

export type {
  CreateSessionParams,
  DataEntryEvent,
  InteractionStyle,
  LogEntryFilter,
  PatternLogEntryInput,
  PatternLogEntryRow,
  PersistenceStatus,
  ReadOptions,
  ScenarioRow,
  SessionRow,
  SessionSummary,
  TaskIntervalEvent,
  TaskIntervalEventType,
  TrackingSample,
  GazeSample,
  GazeAoi,
  RecognizerEventRow,
} from './db.indexeddb';

type IndexedDbApi = typeof IndexedDbDB;
type ServerDbApi = ReturnType<typeof createServerDbClient>;
type DbApi = IndexedDbApi | ServerDbApi;

const useIndexedDbAdapter = isTestMode();

export const DB: DbApi = useIndexedDbAdapter
  ? IndexedDbDB
  : createServerDbClient();

export async function checkPersistenceStatus(): Promise<PersistenceStatus> {
  if ('checkPersistenceStatus' in DB) return DB.checkPersistenceStatus();
  return DB.getPersistenceStatus();
}

export function subscribePersistenceStatus(listener: (status: PersistenceStatus) => void): () => void {
  if ('subscribePersistenceStatus' in DB) return DB.subscribePersistenceStatus(listener);
  return () => undefined;
}


function isTestMode(): boolean {
  try {
    return import.meta.env?.MODE === 'test';
  } catch {
    return false;
  }
}
