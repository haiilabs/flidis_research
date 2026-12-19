import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
// jsdom doesn't implement IndexedDB. fake-indexeddb/auto installs a
// real (in-memory) IDB-compatible implementation on globalThis so
// utils/db.ts can be exercised end-to-end without mocks.
import 'fake-indexeddb/auto';

// Vitest runs with `globals: false`, so Testing Library cannot register
// its auto-cleanup through a global afterEach. Wire it here explicitly so
// rendered components/hooks unmount between tests and timer effects drain.
afterEach(() => {
  cleanup();
});

// jsdom doesn't implement matchMedia, ResizeObserver, or PointerEvent
// capture; stub the bits the components touch so render() doesn't throw.

if (typeof window !== 'undefined') {
  if (!window.matchMedia) {
    window.matchMedia = (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    });
  }
}

// jsdom polyfills RAF as a setTimeout, which keeps useFlightPhysics /
// TrackingTask's animation loops alive across tests and prevents the
// worker pool from draining. Stub them as no-ops — the RAF loop body
// is only relevant under real animation frames in the running app.
if (typeof window !== 'undefined') {
  (window as any).requestAnimationFrame = () => 0;
  (window as any).cancelAnimationFrame = () => {};
}
if (typeof globalThis !== 'undefined') {
  (globalThis as any).requestAnimationFrame = () => 0;
  (globalThis as any).cancelAnimationFrame = () => {};
}

// PrimaryFlightDisplay's tape pointer handlers call setPointerCapture /
// releasePointerCapture; jsdom doesn't implement them.
if (typeof Element !== 'undefined') {
  if (!Element.prototype.setPointerCapture) {
    Element.prototype.setPointerCapture = () => {};
  }
  if (!Element.prototype.releasePointerCapture) {
    Element.prototype.releasePointerCapture = () => {};
  }
}

// jsdom doesn't implement URL.createObjectURL / revokeObjectURL — needed by
// any test path that triggers a file download via Blob (e.g. /results export).
if (typeof URL !== 'undefined') {
  if (!URL.createObjectURL) {
    (URL as { createObjectURL: (b: Blob) => string }).createObjectURL = () => 'blob:stub-url';
  }
  if (!URL.revokeObjectURL) {
    (URL as { revokeObjectURL: (u: string) => void }).revokeObjectURL = () => {};
  }
}

// AudioService instantiates AudioContext on first use; jsdom doesn't ship one.
if (typeof window !== 'undefined' && !(window as any).AudioContext) {
  class StubAudioContext {
    state = 'running';
    currentTime = 0;
    destination = {};
    resume() {}
    createOscillator() {
      return {
        type: 'sine',
        frequency: { setValueAtTime: () => {} },
        connect: () => {},
        start: () => {},
        stop: () => {},
      };
    }
    createGain() {
      return {
        gain: {
          setValueAtTime: () => {},
          linearRampToValueAtTime: () => {},
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
      };
    }
  }
  (window as any).AudioContext = StubAudioContext;
}
