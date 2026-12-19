import React from 'react';

interface AttitudeIndicatorProps {
  pitch: number; // Positive is nose up
  roll: number;  // Positive is right roll
  pixelsPerDegree?: number;
}

export const AttitudeIndicator: React.FC<AttitudeIndicatorProps> = ({
  pitch,
  roll,
  pixelsPerDegree = 8,
}) => {
  const pitchMarks: number[] = [];
  for (let i = -60; i <= 60; i += 5) {
    if (i !== 0) pitchMarks.push(i);
  }

  return (
    <div className="relative flex-1 h-full bg-slate-800 overflow-hidden flex items-center justify-center">
      <div
        className="absolute w-[200%] h-[400%] transition-transform duration-75 ease-linear"
        style={{ transform: `rotate(${-roll}deg) translateY(${pitch * pixelsPerDegree}px)` }}
      >
        <div className="absolute top-0 w-full h-1/2 bg-[#0072b9]" />
        <div className="absolute bottom-0 w-full h-1/2 bg-[#8b5a2b]" />
        <div className="absolute top-1/2 w-full h-1 bg-white transform -translate-y-1/2" />

        <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 w-full h-full">
          {pitchMarks.map((mark) => {
            const isMajor = mark % 10 === 0;
            const yOffset = -mark * pixelsPerDegree;
            const widthClass = isMajor ? 'w-32' : 'w-12';

            return (
              <div
                key={mark}
                className={`absolute left-1/2 flex items-center justify-between transform -translate-x-1/2 -translate-y-1/2 ${widthClass}`}
                style={{ top: `calc(50% + ${yOffset}px)` }}
              >
                <div className="flex-1 h-1 bg-white flex items-center">
                  {isMajor && <span className="text-white font-mono text-sm font-bold ml-1 -translate-x-full pr-2">{Math.abs(mark)}</span>}
                </div>
                <div className="w-8" />
                <div className="flex-1 h-1 bg-white flex items-center justify-end">
                  {isMajor && <span className="text-white font-mono text-sm font-bold mr-1 translate-x-full pl-2">{Math.abs(mark)}</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="absolute top-8 w-64 h-64 border-t-4 border-white rounded-full opacity-50" style={{ clipPath: 'polygon(0 0, 100% 0, 100% 50%, 0 50%)' }} />

      <div className="absolute top-8 w-0 h-0 border-x-8 border-x-transparent border-t-[16px] border-t-white" />

      <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 z-10 flex items-center justify-center">
        <div className="w-2 h-2 bg-yellow-400 border border-black transform rotate-45" />
        <div className="absolute right-full mr-2 w-16 h-2 bg-yellow-400 border border-black border-r-0" />
        <div className="absolute right-full mr-2 w-4 h-6 bg-yellow-400 border border-black border-t-0 top-0" />
        <div className="absolute left-full ml-2 w-16 h-2 bg-yellow-400 border border-black border-l-0" />
        <div className="absolute left-full ml-2 w-4 h-6 bg-yellow-400 border border-black border-t-0 top-0" />
      </div>
    </div>
  );
};
