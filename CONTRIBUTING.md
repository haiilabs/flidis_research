# Contributing to FLIDIS

Thank you for your interest in contributing to the **Flight Deck Interaction Simulator (FLIDIS)**.

## Development Setup

1. Ensure **Node.js ≥ 22.13** is installed (`.nvmrc` pins Node 24; required for built-in `node:sqlite`).
2. Install dependencies:
   ```bash
   npm ci
   ```
3. Optionally seed a deterministic synthetic demo dataset (`DEMO001`, 8 trials) to explore `/results` immediately:
   ```bash
   npm run seed:demo
   ```
4. Start the local stack (SQLite API + Vite frontend):
   ```bash
   npm run dev
   ```

## Before Opening a Pull Request

Run the full verification suite:

```bash
npm run typecheck
npm test
npm run check:docs
npm run check:hygiene
npm run build
```

## Research Reproducibility Guidelines

- **Do not alter the v1.0 research-mode plant (`TrackingPlant`, `K_PITCH = 15`, `K_ROLL = 20`, `low = 2 °/s`, `high = 4 °/s`)** or break the golden disturbance/spectral tests (`primaryControl.test.ts`, `metricsPipeline.golden.test.ts`, `spectralParity.fixture.test.ts`). New flight dynamics belong behind a versioned `plantKind` option.
- **Record architectural decisions** in `docs/adr/` following the existing numbering and format.
- **Never commit participant study data** (`data/`, raw exports, or participant-level CSVs). `npm run check:hygiene` enforces this automatically.
