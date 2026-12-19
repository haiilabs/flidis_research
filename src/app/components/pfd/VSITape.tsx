import React, { useRef, useState, useEffect } from 'react';
import * as S from '../../styles';

interface VSITapeProps {
  vsi: number;
  active?: boolean;
  stagedValue?: number | null;
}

export const VSITape: React.FC<VSITapeProps> = ({ vsi, active = false, stagedValue }) => {
  const prevRef = useRef(vsi);
  const dirRef = useRef<'up' | 'down' | null>(null);
  const [direction, setDirection] = useState<'up' | 'down' | null>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const delta = vsi - prevRef.current;
    if (Math.abs(delta) > 1) {
      const newDir: 'up' | 'down' = delta > 0 ? 'up' : 'down';
      if (newDir !== dirRef.current) {
        dirRef.current = newDir;
        setDirection(newDir);
      }
      if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
      clearTimerRef.current = setTimeout(() => {
        dirRef.current = null;
        setDirection(null);
      }, 400);
    }
    prevRef.current = vsi;
  });

  useEffect(() => () => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
  }, []);

  const maxScale = 3000;
  const clampedVSI = Math.max(-maxScale, Math.min(maxScale, vsi));
  const percentage = clampedVSI / maxScale;
  const pointerTop = `${50 - (percentage * 50)}%`;

  const stagedTop = stagedValue != null
    ? `${50 - (Math.max(-maxScale, Math.min(maxScale, stagedValue)) / maxScale * 50)}%`
    : null;

  const ticks: { label: string; value: number; minor?: boolean }[] = [
    { label: '3', value: 3000 },
    { label: '2', value: 2000 },
    { label: '1', value: 1000 },
    { label: '', value: 500, minor: true },
    { label: '0', value: 0 },
    { label: '', value: -500, minor: true },
    { label: '1', value: -1000 },
    { label: '2', value: -2000 },
    { label: '3', value: -3000 },
  ];

  return (
    <div className={`relative h-full w-12 ${S.tapeBg} border-l border-fds-inst-edge flex flex-col`}>
      <div className={`absolute top-0 w-full text-center ${S.tapeLabel} text-xs py-1 border-b ${S.tapeLabelBorder}`}>
        VS
      </div>

      <div className="absolute top-0 left-0 w-full h-full pt-8 pb-4">
        <div className="relative w-full h-full flex flex-col items-start justify-center">
          {ticks.map((tick, i) => {
            const tickPercent = tick.value / maxScale;
            const topPos = `${50 - (tickPercent * 50)}%`;
            return (
              <div
                key={i}
                className="absolute w-full flex items-center"
                style={{ top: topPos, transform: 'translateY(-50%)' }}
              >
                <div className={`bg-white ${tick.minor ? 'h-0.5 w-1.5' : 'h-0.5 w-3'}`} />
                {tick.label && (
                  <div className="text-fds-text font-mono text-xs ml-1 font-bold">{tick.label}</div>
                )}
              </div>
            );
          })}

          {stagedTop && (
            <div className="absolute w-full z-[5] pointer-events-none" style={{ top: stagedTop, transform: 'translateY(-50%)' }}>
              <div className={`w-full h-[2px] ${S.stagedLine}`} />
            </div>
          )}
        </div>
      </div>

      <div className="absolute left-0 w-full z-10 transition-all duration-75 ease-linear" style={{ top: pointerTop, transform: 'translateY(-50%)' }}>
        <div className="w-full flex items-center justify-end">
          <div className={`bg-fds-surface border px-1 py-0.5 shadow-lg flex items-center h-6 w-full -ml-1 relative ${S.tx} ${S.activeBorder(active)}`}>
            <div className={`w-0 h-0 border-y-[6px] border-y-transparent border-r-[8px] absolute -left-1 ${S.tx} ${active ? 'border-r-fds-accent' : 'border-r-white'}`} />
            {Math.abs(vsi) >= 100 && (
              <span className={`font-mono text-[10px] font-bold w-full text-center truncate ${S.tx} ${S.activeText(active)}`}>
                {Math.round(Math.abs(vsi) / 100)}
              </span>
            )}

            {direction === 'up' && (
              <div className="absolute -top-4 left-1/2 -translate-x-1/2 pointer-events-none">
                <div className="w-0 h-0 border-l-[4px] border-r-[4px] border-b-[5px] border-l-transparent border-r-transparent border-b-emerald-400 animate-pulse" />
              </div>
            )}
            {direction === 'down' && (
              <div className="absolute -bottom-4 left-1/2 -translate-x-1/2 pointer-events-none">
                <div className="w-0 h-0 border-l-[4px] border-r-[4px] border-t-[5px] border-l-transparent border-r-transparent border-t-amber-400 animate-pulse" />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
