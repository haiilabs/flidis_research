/**
 * Browser file-download glue. Wraps the export body in a Blob, attaches
 * a temporary `<a>` with the desired filename, clicks it, and revokes
 * the object URL on the next tick. The body + filename are computed
 * purely by `utils/metricsExport.ts`; this function is the only DOM
 * surface the export touches.
 */
export function triggerDownload(body: string, filename: string, mimeType: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([body], { type: `${mimeType};charset=utf-8` });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
