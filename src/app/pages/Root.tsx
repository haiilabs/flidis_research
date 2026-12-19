/**
 * Root — sidebar layout used in the experimenter window.
 * Sidebar nav items for PFD modalities are generated from VISIBLE_MODALITIES
 * (the full MODALITY_REGISTRY minus entries flagged `hidden` for the study run).
 */

import React, { useEffect, useState } from 'react';
import { Outlet, NavLink } from 'react-router';
import { Plane, Home, Sun, Moon, BarChart3, FileEdit, FlaskConical } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { VISIBLE_MODALITIES } from '../components/pfd/modalities';
import { useExperimentRun } from '../experiment/useExperimentRun';

const NAV_LINK_CLASS = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-4 px-6 py-4 rounded-xl transition-all duration-200 ease-in-out ${
    isActive
      ? 'bg-fds-accent-strong/20 text-fds-accent border border-fds-accent-mid/40 shadow-lg'
      : 'text-fds-text-secondary hover:bg-fds-surface-card/80 hover:text-fds-text hover:shadow-md'
  }`;

export const Root: React.FC = () => {
  const { theme, toggleTheme } = useTheme();

  // Surface an in-progress experiment run so the sidebar can offer "Resume".
  const hook = useExperimentRun();
  const [resumeTrial, setResumeTrial] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const run = await hook.loadInProgressRun();
      if (cancelled || !run) return;
      const next = await hook.nextIncompleteIndex(run);
      if (!cancelled) setResumeTrial(next < run.trialSequence.length ? next + 1 : null);
    })();
    return () => { cancelled = true; };
    // Probe once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen bg-fds-surface text-fds-text flex flex-col md:flex-row font-sans">
      <nav className="w-full md:w-64 bg-fds-surface-base border-b md:border-b-0 md:border-r border-fds-border flex flex-col shrink-0">
        <div className="p-6 border-b border-fds-border flex items-center gap-3">
          <Plane className="w-6 h-6 text-fds-accent" />
          <h1 className="text-xl font-bold tracking-tight">FLIDIS v2</h1>
        </div>

        <div className="flex-1 p-4 flex flex-col gap-2">
          <NavLink to="/" end className={NAV_LINK_CLASS}>
            <Home className="w-5 h-5" />
            <span className="font-medium">Dashboard</span>
          </NavLink>

          <NavLink to="/experiment" className={NAV_LINK_CLASS}>
            <FlaskConical className="w-5 h-5" />
            <span className="font-medium">
              {resumeTrial !== null
                ? `Resume run (trial ${resumeTrial} of 8)`
                : 'Start Experiment'}
            </span>
          </NavLink>

          <div className="mt-6 mb-2 px-4 text-xs font-bold text-fds-text-dim uppercase tracking-wider">
            PFD Input Interfaces
          </div>

          {VISIBLE_MODALITIES.map(m => {
            const Icon = m.icon;
            return (
              <NavLink key={m.id} to={`/pfd/${m.id}`} className={NAV_LINK_CLASS}>
                <Icon className="w-5 h-5" />
                <span className="font-medium">{m.label}</span>
              </NavLink>
            );
          })}

          <div className="mt-6 mb-2 px-4 text-xs font-bold text-fds-text-dim uppercase tracking-wider">
            Analysis
          </div>

          <NavLink to="/results" className={NAV_LINK_CLASS}>
            <BarChart3 className="w-5 h-5" />
            <span className="font-medium">Results</span>
          </NavLink>
          <NavLink to="/scenarios" className={NAV_LINK_CLASS}>
            <FileEdit className="w-5 h-5" />
            <span className="font-medium">Scenarios</span>
          </NavLink>
        </div>

        <div className="p-4 border-t border-fds-border flex flex-col gap-3">
          <button
            type="button"
            onClick={toggleTheme}
            className="flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-bold text-fds-text-secondary hover:text-fds-text hover:bg-fds-surface-card/80 transition-all"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
          </button>
        </div>
      </nav>

      <main className="flex-1 relative overflow-hidden bg-fds-surface-base flex flex-col h-screen">
        <Outlet />
      </main>
    </div>
  );
};
