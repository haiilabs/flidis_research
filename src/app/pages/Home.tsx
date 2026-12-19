import React from 'react';
import { Link } from 'react-router';
import { Gauge } from 'lucide-react';
import * as S from '../styles';
import { VISIBLE_MODALITIES } from '../components/pfd/modalities';

const ACCENT_CLASSES: Record<string, { hover: string; iconBg: string; iconColor: string; iconBorder: string }> = {
  cyan:    { hover: 'hover:border-cyan-500/50',    iconBg: 'bg-fds-accent-tint',  iconColor: 'text-fds-accent',  iconBorder: 'border-fds-accent-tint-border' },
  emerald: { hover: 'hover:border-emerald-500/50', iconBg: 'bg-fds-success-tint', iconColor: 'text-fds-success', iconBorder: 'border-fds-success-tint-border' },
  amber:   { hover: 'hover:border-yellow-500/50',  iconBg: 'bg-fds-staged-tint',  iconColor: 'text-fds-staged',  iconBorder: 'border-fds-staged-tint-border' },
  red:     { hover: 'hover:border-red-500/50',     iconBg: 'bg-fds-error-tint',   iconColor: 'text-fds-error',   iconBorder: 'border-fds-error-tint-border' },
  purple:  { hover: 'hover:border-purple-500/50',  iconBg: 'bg-purple-950/50',    iconColor: 'text-purple-400',  iconBorder: 'border-purple-900/50' },
  slate:   { hover: 'hover:border-slate-500/50',   iconBg: 'bg-slate-800/50',     iconColor: 'text-slate-300',   iconBorder: 'border-slate-700/50' },
};

export const Home: React.FC = () => {
  return (
    <div className="flex-1 p-8 pt-[100px] overflow-y-auto">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-4xl font-bold mb-4 text-fds-text">Flight Deck Interaction Simulator (FLIDIS)</h1>
        <p className="text-fds-text-secondary text-lg mb-12">
          A lightweight, web-based environment for experimenting with interaction mechanisms in the flight deck
          at the task and instrument level.
        </p>

        <div className="mb-10">
          <h2 className={`text-lg text-fds-text-secondary mb-4 ${S.sectionHeader}`}>Primary Flight Display</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {VISIBLE_MODALITIES.map(m => {
              const Icon = m.icon;
              const a = ACCENT_CLASSES[m.accent] ?? ACCENT_CLASSES.cyan;
              return (
                <Link
                  key={m.id}
                  to={`/pfd/${m.id}`}
                  className={`group relative bg-fds-surface-card border border-fds-border rounded-2xl p-6 transition-colors overflow-hidden flex flex-col ${a.hover}`}
                >
                  <div className="absolute top-0 right-0 p-6 opacity-10 group-hover:opacity-20 transition-opacity">
                    <Icon className={`w-32 h-32 ${a.iconColor}`} />
                  </div>
                  <div className="relative z-10">
                    <div className={`${a.iconBg} w-12 h-12 rounded-lg flex items-center justify-center mb-6 border ${a.iconBorder}`}>
                      <Icon className={`w-6 h-6 ${a.iconColor}`} />
                    </div>
                    <h2 className="text-2xl font-bold text-fds-text mb-2">{m.label}</h2>
                    <p className="text-fds-text-secondary leading-relaxed">{m.description}</p>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>

        <div>
          <h2 className={`text-lg text-fds-text-secondary mb-4 ${S.sectionHeader}`}>Upcoming Modules</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="border border-dashed border-fds-border rounded-2xl p-6 flex flex-col items-center justify-center text-center opacity-50">
              <Gauge className="w-10 h-10 text-fds-text-muted mb-4" />
              <h3 className="text-lg font-bold text-fds-text-secondary mb-2">More Instruments Coming Soon</h3>
              <p className="text-sm text-fds-text-muted">Two new control task types ship next sprint.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
