import React, { useRef, useState, useEffect } from 'react';
import * as S from '../../styles';

interface HeadingIndicatorProps {
  heading: number;
  pixelsPerDegree?: number;
  active?: boolean;
  stagedValue?: number | null;
}

export const HeadingIndicator: React.FC<HeadingIndicatorProps> = ({
  heading,
  pixelsPerDegree = 4,
  active = false,
  stagedValue,
}) => {
  const prevRef = useRef(heading);
  const dirRef = useRef<'left' | 'right' | null>(null);
  const [direction, setDirection] = useState<'left' | 'right' | null>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let delta = heading - prevRef.current;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    if (delta !== 0) {
      const newDir: 'left' | 'right' = delta > 0 ? 'right' : 'left';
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
    prevRef.current = heading;
  });

  useEffect(() => () => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
  }, []);

  const range = 45;
  const startHeading = Math.floor((heading - range) / 5) * 5;
  const endHeading = Math.ceil((heading + range) / 5) * 5;
  const ticks: number[] = [];
  for (let i = startHeading - 10; i <= endHeading + 10; i += 5) ticks.push(i);

  const normalizeHeading = (hdg: number): string => {
    let normalized = hdg % 360;
    if (normalized < 0) normalized += 360;
    if (normalized === 0) return 'N';
    if (normalized === 90) return 'E';
    if (normalized === 180) return 'S';
    if (normalized === 270) return 'W';
    return (normalized / 10).toString().padStart(2, '0');
  };

  const stagedXOffset = (() => {
    if (stagedValue == null) return 0;
    let diff = stagedValue - heading;
    if (diff > 180) diff -= 360;
    if (diff < -180) diff += 360;
    return diff * pixelsPerDegree;
  })();

  return (
    <div className="h-16 w-full bg-fds-inst/90 border-t border-fds-inst-edge relative flex items-center overflow-hidden">
      <div className="absolute left-1/2 h-full" style={{ transform: 'translateX(0px)' }}>
        {ticks.map((tick) => {
          const isMajor = tick % 10 === 0;
          const xOffset = (tick - heading) * pixelsPerDegree;
          return (
            <div
              key={tick}
              className="absolute h-full flex flex-col items-center"
              style={{ left: `${xOffset}px`, transform: 'translateX(-50%)' }}
            >
              <div className={`bg-white w-0.5 ${isMajor ? 'h-3' : 'h-1.5'}`} />
              {isMajor && (
                <div className="text-fds-text font-mono text-sm mt-1 font-bold">
                  {normalizeHeading(tick)}
                </div>
              )}
            </div>
          );
        })}

        {stagedValue != null && (
          <div
            className="absolute h-full flex flex-col items-center pointer-events-none z-[5]"
            style={{ left: `${stagedXOffset}px`, transform: 'translateX(-50%)' }}
          >
            <div className={`w-[2px] h-full ${S.stagedLine}`} />
          </div>
        )}
      </div>

      <div className="absolute top-0 left-1/2 transform -translate-x-1/2 z-10">
        <div className={`bg-fds-surface border px-3 py-0.5 flex flex-col items-center shadow-lg ${S.tx} relative ${S.activeBorder(active)}`}>
          {direction === 'left' && (
            <div className="absolute right-full top-1/2 -translate-y-1/2 mr-2 pointer-events-none">
              <div className="w-0 h-0 border-t-[5px] border-b-[5px] border-r-[6px] border-t-transparent border-b-transparent border-r-amber-400 animate-pulse drop-shadow-[0_0_4px_rgba(251,191,36,0.5)]" />
            </div>
          )}
          {direction === 'right' && (
            <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2 pointer-events-none">
              <div className="w-0 h-0 border-t-[5px] border-b-[5px] border-l-[6px] border-t-transparent border-b-transparent border-l-emerald-400 animate-pulse drop-shadow-[0_0_4px_rgba(52,211,153,0.5)]" />
            </div>
          )}

          <span className={`font-mono text-lg font-bold leading-none ${S.tx} ${S.activeText(active)}`}>
            {Math.round(heading % 360 < 0 ? (heading % 360) + 360 : heading % 360).toString().padStart(3, '0')}
          </span>
          <div className={`w-0 h-0 border-x-4 border-x-transparent border-t-[6px] mt-0.5 ${S.tx} ${active ? 'border-t-fds-accent' : 'border-t-white'}`} />
        </div>
      </div>
    </div>
  );
};
