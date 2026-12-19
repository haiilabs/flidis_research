# Security Policy

## Scope & Threat Model

FLIDIS is a **local research instrument** designed to run on a single lab
machine (`127.0.0.1:8787` for the SQLite persistence API and `127.0.0.1:5173`
for the frontend).

Built-in security controls (`src/server/security.mjs`):

1. **Loopback binding by default:** The server binds to `127.0.0.1`. Binding to
   any non-loopback host (e.g., `0.0.0.0`) is refused at startup unless
   `FLIDIS_API_TOKEN` is set.
2. **Strict `Origin` allowlist:** Browser requests from origins outside
   `FLIDIS_ALLOWED_ORIGINS` (defaulting to Vite dev/preview localhost origins)
   are rejected with `403` before any route handler runs.
3. **Per-run bearer token:** `npm run dev` generates a cryptographically random
   token per launch and passes it to both the server (`FLIDIS_API_TOKEN`) and
   frontend (`VITE_FLIDIS_API_TOKEN`). Every route except `GET /api/health`
   requires `Authorization: Bearer <token>` when set.
4. **Payload limit:** Request bodies are capped at 16 MB (`413` on overflow).
5. **Participant data hygiene:** Study databases (`data/`), raw participant
   exports, and participant-level analysis CSVs are gitignored and must never
   be committed to public repositories. Webcam gaze (WebGazer) runs strictly
   in-browser and stores only `(x, y)` coordinates — never video frames.

## Reporting a Vulnerability

Please report security issues privately to **hai+ Lab**
([www.haiilab.com](https://www.haiilab.com)) via <charles@haiilab.com> rather
than opening a public issue. Include steps to reproduce and the affected
commit/version.
