/**
 * Attach a capture report (4d) to a finalised session's summary by merging it
 * via the existing getSession + finaliseSession (both DB backends implement
 * these; finaliseSession does put({ ...existing, summary }), so every other
 * summary field is preserved). No new DB-interface method or server endpoint.
 * No-op if the row/summary is absent.
 */
import { DB } from './db';
import type { CaptureReport } from './captureReport';

export async function persistCaptureReport(sessionId: string, report: CaptureReport): Promise<void> {
  const row = await DB.getSession(sessionId);
  if (!row?.summary) return;
  await DB.finaliseSession(sessionId, { ...row.summary, captureReport: report });
}
