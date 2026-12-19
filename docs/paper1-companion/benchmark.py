"""Offline checks for FLIDIS. No participant records are bundled."""
import argparse
import cmath
import json
import math
from pathlib import Path
import sqlite3
import statistics as st

GRID = (.017, .037, .061, .091, .137, .211, .317, .463, .719, 1.103)
TOL = 1e-8

def require(test, reason):
    if not test:
        raise ValueError(reason)

def snapshot(path):
    path = Path(path).resolve(strict=True)
    for ext in ('-wal', '-journal'):
        f = Path(str(path) + ext)
        require(not f.exists() or f.stat().st_size == 0, 'Use a closed, checkpointed database')
    return sqlite3.connect(path.as_uri() + '?mode=ro&immutable=1', uri=True)

def frames(db, sid):
    rows = db.execute('select sample_json from tracking_samples where session_id=? order by t', (sid,))
    result = []
    for (raw,) in rows:
        x = json.loads(raw)
        if x.get('trackingStatus') == 'running':
            result.append(tuple(x[k] for k in ('t','dt','pitchError','rollError','stickX','stickY',
                                                 'disturbancePitchRate','disturbanceRollRate')))
    require(result and all(math.isfinite(v) for row in result for v in row), 'Missing or invalid frames')
    return result

def window(rows, start, end):
    return [x for x in rows if start <= x[0] < end]

def rms(rows):
    require(rows and min(x[1] for x in rows) >= 0, 'Missing frames or negative duration')
    duration = math.fsum(x[1] for x in rows)
    require(duration > 0, 'No exposure')
    return tuple(math.sqrt(math.fsum(x[1]*(x[i]**2+x[i+1]**2) for x in rows)/duration)
                 for i in (2,4))

def spectrum(rows):
    steady = [x for x in rows if x[0] >= 9]
    require(len(steady) >= 64, 'Fewer than 64 steady frames')
    intervals = [b[0]-a[0] for a,b in zip(steady,steady[1:]) if b[0]>a[0]]
    require(len(intervals) >= 2, 'No usable sample rate')
    q1,dt,q3 = st.quantiles(intervals,n=4,method='inclusive')
    jitter = (q3-q1)/dt
    require(dt > 0 and jitter <= .5, 'Sample interval gate failed')
    powers = []
    for f in GRID:
        z = cmath.exp(-2j*math.pi*f*dt)
        a = b = 0j
        for x in reversed(steady):
            a, b = a*z+x[6], b*z+x[7]
        powers.append(abs(a)**2+abs(b)**2)
    peak = max(powers)
    active = [f for f,p in zip(GRID,powers) if p >= .01*peak]
    require(peak>0 and active, 'No active disturbance')
    return 1/dt,jitter,active

def compare(rows, summary):
    e,u = rms(rows)
    gap = abs(e-summary['rmseMean']),abs(u-summary['stickRms'])
    require(max(gap)<=TOL,'Stored summary mismatch')
    return gap

def self_test():
    fixture = [(0,1,3,4,0,0,0,0),(1,3,0,0,.6,.8,0,0)]
    expected = {'rmseMean':2.5,'stickRms':math.sqrt(.75)}
    require(max(compare(fixture,expected))<1e-12,'Numerical reference failed')
    require(window(fixture,0,1)==fixture[:1],'Boundary failed')
    signal = [(9+i/60,1/60,0,0,0,0,math.sin(2*math.pi*.317*i/60),0) for i in range(9000)]
    rate,jitter,active = spectrum(signal)
    require(abs(rate-60)<1e-8 and jitter<1e-8 and active==[.317],'Frequency reference failed')
    for function,args in [(rms,([],)),(spectrum,(signal[:63],)),
                          (spectrum,([x[:6]+(0,0) for x in signal[:100]],)),
                          (compare,(fixture,dict(expected,rmseMean=2.51)))]:
        try:
            function(*args)
        except ValueError:
            continue
        raise RuntimeError('Invalid fixture accepted')
    print('PASS | synthetic RMS, event boundary, spectrum and four rejection cases')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--database',type=Path)
    parser.add_argument('--session')
    args = parser.parse_args()
    if not args.database and not args.session:
        self_test()
    elif args.database and args.session:
        db = snapshot(args.database)
        record = db.execute('select summary_json from sessions where id=?',(args.session,)).fetchone()
        require(record,'Unknown session')
        rows = frames(db,args.session)
        error,stick = compare(rows,json.loads(record[0]))
        rate,jitter,active = spectrum(rows)
        print(json.dumps(dict(running_frames=len(rows),rmse_gap_deg=error,stick_gap=stick,
                              rate_hz=rate,jitter=jitter,active_hz=active),indent=2))
        print('Numerical checks passed. Inspect tracking loss and linked records separately.')
    else:
        parser.error('Supply both --database and --session, or neither for synthetic tests.')
