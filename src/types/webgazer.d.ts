// Minimal ambient declaration for the subset of WebGazer 3.x we use. The npm
// package ships no types. WebGazer is browser-only (getUserMedia + canvas), so
// it is loaded exclusively via dynamic import in webgazerAdapter.ts.
declare module 'webgazer' {
  export interface GazePrediction {
    x: number;
    y: number;
  }
  export type GazeListener = (data: GazePrediction | null, elapsedTime: number) => void;

  export interface WebGazer {
    setRegression(name: 'ridge' | 'weightedRidge' | 'threadedRidge'): WebGazer;
    setTracker(name: string): WebGazer;
    setGazeListener(listener: GazeListener): WebGazer;
    clearGazeListener(): WebGazer;
    begin(): Promise<WebGazer>;
    pause(): WebGazer;
    resume(): WebGazer;
    end(): WebGazer;
    isReady(): boolean;
    getCurrentPrediction(): GazePrediction | null;
    recordScreenPosition(x: number, y: number, eventType?: string): void;
    showVideoPreview(show: boolean): WebGazer;
    showPredictionPoints(show: boolean): WebGazer;
    showFaceOverlay(show: boolean): WebGazer;
    showFaceFeedbackBox(show: boolean): WebGazer;
    applyKalmanFilter(apply: boolean): WebGazer;
    clearData(): void;
    params: Record<string, unknown> & { showVideo?: boolean; saveDataAcrossSessions?: boolean };
  }

  const webgazer: WebGazer;
  export default webgazer;
}
