/**
 * FLIDIS Router
 * ─────────────
 * A single route tree under Root (sidebar layout). The PFD runs in-window;
 * dev-vs-participant is a top-bar toggle (useParticipantMode), not a separate
 * window/route.
 *
 *   /                  → Root (sidebar layout)
 *
 * The :modalityId param is matched against MODALITY_REGISTRY in PFDPage.
 */

import { createBrowserRouter } from 'react-router';

import { Root }            from './pages/Root';
import { Home }            from './pages/Home';
import { PFDPage }         from './pages/PFDPage';
import { ResultsPage }     from './pages/ResultsPage';
import { ResultsSessionPage } from './pages/ResultsSessionPage';
import { ParticipantSummaryPage } from './pages/ParticipantSummaryPage';
import { ScenariosPage }   from './pages/ScenariosPage';
import { GazeCheckPage }   from './pages/GazeCheckPage';
import { ExperimentRunner } from './pages/ExperimentRunner';

export const router = createBrowserRouter([
  {
    path: '/',
    Component: Root,
    children: [
      { index: true,                   Component: Home          },
      { path: 'pfd/:modalityId',       Component: PFDPage       },
      { path: 'experiment',            Component: ExperimentRunner },
      { path: 'results',                       Component: ResultsPage   },
      { path: 'results/:sessionId',            Component: ResultsSessionPage },
      { path: 'results/participants/:pid',     Component: ParticipantSummaryPage },
      { path: 'scenarios',                     Component: ScenariosPage },
      { path: 'gaze-check',            Component: GazeCheckPage },
    ],
  },
]);
