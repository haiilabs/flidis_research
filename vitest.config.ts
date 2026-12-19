import { defineConfig } from 'vitest/config';
import path from 'path';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx,mjs}'],
    css: false,
    // PFDPage's smoke render iterates every modality through a router.
    // Under parallel workers on slower hosts it brushes the default 5 s
    // limit; 15 s gives headroom without masking real hangs.
    testTimeout: 15_000,
    // Sprint 009 restored Testing Library cleanup and fixed scenario-engine
    // hook tests that kept interval effects alive. The suite now passes under
    // the standard worker-thread pool without the Sprint 008 4 GB fork heap.
    pool: 'threads',
  },
});
