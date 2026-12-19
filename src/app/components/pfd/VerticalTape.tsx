import React, { useRef, useState, useEffect } from 'react';
import * as S from '../../styles';

interface VerticalTapeProps {
  value: number;
  min?: number;
  max?: number;
  tickSpacing: number;
  majorTickSpacing: number;
  pixelsPerUnit: number;
  range: number;
  label?: string;
  position: 'left' | 'right';
  unit?: string;
  active?: boolean;
  stagedValue?: number | null;
}

export const VerticalTape: React.FC<VerticalTapeProps> = ({
  value,
  tickSpacing,
  majorTickSpacing,
  pixelsPerUnit,
  range,
  label,
  position,
  unit,
  active = false,
  stagedValue,
}) => {
  const prevRef = useRef(value);
  const dirRef = useRef<'up' | 'down' | null>(null);
  const [direction, setDirection] = useState<'up' | 'down' | null>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const delta = value - prevRef.current;
    if (delta !== 0) {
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
    prevRef.current = value;
  });

  useEffect(() => () => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
  }, []);

  const startTick = Math.floor((value - range) / tickSpacing) * tickSpacing;
  const endTick = Math.ceil((value + range) / tickSpacing) * tickSpacing;
  const ticks: number[] = [];
  for (let i = startTick; i <= endTick; i += tickSpacing) ticks.push(i);

  const isLeft = position === 'left';

  return (
    <div className={`relative h-full w-24 ${S.tapeBg} border-fds-inst-edge flex flex-col ${isLeft ? 'border-r' : 'border-l'}`}>
      {label && (
        <div className={`absolute top-0 w-full text-center ${S.tapeLabel} text-sm py-1 border-b ${S.tapeLabelBorder}`}>
          {label}
        </div>
      )}

      <div className="absolute top-1/2 left-0 w-full" style={{ transform: 'translateY(0px)' }}>
        {ticks.map((tick) => {
          const isMajor = tick % majorTickSpacing === 0;
          const yOffset = (value - tick) * pixelsPerUnit;
          return (
            <div
              key={tick}
              className="absolute w-full flex items-center"
              style={{ top: `${yOffset}px`, transform: 'translateY(-50%)', flexDirection: isLeft ? 'row' : 'row-reverse' }}
            >
              <div className={`bg-white ${isMajor ? 'h-1 w-4' : 'h-0.5 w-2'}`} />
              {isMajor && (
                <div className={`text-fds-text font-mono text-lg ${isLeft ? 'ml-2' : 'mr-2'}`}>
                  {tick.toString().padStart(3, '0')}
                </div>
              )}
            </div>
          );
        })}

        {stagedValue != null && (
          <div
            className="absolute w-full z-[5] pointer-events-none"
            style={{ top: `${(value - stagedValue) * pixelsPerUnit}px`, transform: 'translateY(-50%)' }}
          >
            <div className={`w-full h-[2px] ${S.stagedLine}`} />
            <div className={`absolute ${isLeft ? 'right-1' : 'left-1'} top-1 font-mono text-[10px] font-bold text-fds-staged leading-none`}>
              {Math.round(stagedValue)}
            </div>
          </div>
        )}
      </div>

      <div className="absolute top-1/2 left-0 w-full transform -translate-y-1/2 z-10 flex items-center justify-center pointer-events-none">
        <div className={`bg-fds-surface border-2 w-full py-1.5 flex items-center justify-center shadow-lg relative ${S.tx} ${S.activeBorder(active)}`}>
          <div
            className={`absolute top-1/2 transform -translate-y-1/2 w-0 h-0 border-y-[8px] border-y-transparent ${isLeft ? 'right-full border-r-[12px] border-r-fds-surface -mr-0.5' : 'left-full border-l-[12px] border-l-fds-surface -ml-0.5'}`}
          />
          <div
            className={`absolute top-1/2 transform -translate-y-1/2 w-0 h-0 border-y-[9px] border-y-transparent ${S.tx} ${isLeft ? `right-full border-r-[13px] ${active ? 'border-r-fds-accent' : 'border-r-white'} z-[-1]` : `left-full border-l-[13px] ${active ? 'border-l-fds-accent' : 'border-l-white'} z-[-1]`}`}
          />

          <span className={`font-mono text-xl font-bold ${S.tx} ${S.activeText(active)}`}>
            {Math.round(value).toString().padStart(3, '0')}
          </span>

          {direction === 'up' && (
            <div className="absolute -top-5 left-1/2 -translate-x-1/2 pointer-events-none">
              <div className="w-0 h-0 border-l-[5px] border-r-[5px] border-b-[6px] border-l-transparent border-r-transparent border-b-emerald-400 animate-pulse drop-shadow-[0_0_4px_rgba(52,211,153,0.5)]" />
            </div>
          )}
          {direction === 'down' && (
            <div className="absolute -bottom-5 left-1/2 -translate-x-1/2 pointer-events-none">
              <div className="w-0 h-0 border-l-[5px] border-r-[5px] border-t-[6px] border-l-transparent border-r-transparent border-t-amber-400 animate-pulse drop-shadow-[0_0_4px_rgba(251,191,36,0.5)]" />
            </div>
          )}
        </div>
      </div>

      {unit && (
        <div className={`absolute bottom-0 w-full text-center ${S.tapeLabel} font-mono text-xs py-1 border-t ${S.tapeLabelBorder}`}>
          {unit}
        </div>
      )}
    </div>
  );
};
