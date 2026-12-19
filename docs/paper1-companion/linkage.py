"""Run with an eight-session run ID on an offline FLIDIS database."""
import argparse, json, sqlite3
from collections import Counter
from benchmark import require,snapshot

TARGETS = {
    'keypad': ((180,12000,270),(184,12470,274)),
    'physical-keypad': ((250,17000,330),(253,16850,317)),
    'hands-free': ((220,15000,300),(217,15330,293)),
}
FIELDS = ('IAS','ALT','HDG')

def check(db, sid, targets):
    events = db.execute("select callout_id,event_type,t,event_json from task_intervals "
                        "where session_id=? and event_type like 'callout_%' order by t",(sid,)).fetchall()
    require(len(events)==2*len(targets),'Missing or extra events')
    seen = set()
    results = Counter()
    for i,target in enumerate(targets):
        cid,issue,start,raw = events[2*i]
        other,kind,end,terminal = events[2*i+1]
        require(cid and cid==other and cid not in seen and issue=='callout_issued','Issue or join')
        seen.add(cid)
        require(json.loads(raw)['value']==f'SET {FIELDS[i]}: {target}','Unexpected prompt')
        require(abs(start-(30+50*i))<=.1 and 0<end-start<=45.1,'Timing outside proposed limit')
        if kind=='callout_response':
            x=json.loads(terminal)
            require(x['valueMatches'] and x['expectedValue']==x['observedValue']==target,'Wrong response')
            results['responses']+=1
        else:
            require(kind=='callout_expired' and abs(end-start-45)<=.1,'Unexpected end')
            results['expired']+=1
        for table in ('gaze_samples','tracking_samples'):
            found=db.execute(f'select 1 from {table} where session_id=? and t>=? and t<? limit 1',
                             (sid,start,min(end,start+45))).fetchone()
            require(found,'Empty window in '+table)
    return results

def run(db, run_id):
    selected = db.execute("select id,params_json,summary_json from sessions "
                          "where json_extract(params_json,'$.runId')=?",(run_id,)).fetchall()
    abandoned = sum(json.loads(s).get('outcome')=='abandoned' for _,_,s in selected)
    selected = [(sid,p,s) for sid,p,s in selected if json.loads(s).get('outcome')!='abandoned']
    require(len(selected)==8,'Expected exactly eight retained sessions for this run')
    cells, people, ratings, result = set(),set(),Counter(),Counter()
    result['abandoned_excluded']=abandoned
    for sid,p,s in selected:
        p,s=json.loads(p),json.loads(s)
        people.add(p['participantId'])
        kind=p['sessionType']
        require(kind in ('baseline','experiment') and s['outcome']=='completed','Unexpected session')
        require(abs(s['durationS']-180)<=.1,'Duration outside proposed limit')
        style='solo' if kind=='baseline' else p['interactionStyle']
        load=('low','high').index(p['disturbancePreset'])
        cells.add((style,load))
        result.update(check(db,sid,() if style=='solo' else TARGETS[style][load]))
        for table in ('tracking_samples','gaze_samples'):
            require(db.execute(f'select 1 from {table} where session_id=? limit 1',(sid,)).fetchone(),
                    'No session samples in '+table)
        counts=Counter(x[0] for x in db.execute('select assessment_type from assessments where session_id=?',(sid,)))
        require(counts['mrq']==counts['nasa-tlx']==1,'Session ratings')
        ratings.update(counts)
        status=s.get('captureReport',{}).get('gaze',{}).get('status','unknown')
        result['gaze_'+status]+=1
    require(len(people)==1 and len(cells)==8 and ratings['flidis-usability']==3,'Run or rating coverage')
    return dict(result)

def demo():
    db=sqlite3.connect(':memory:')
    db.executescript('''
        create table task_intervals(session_id,callout_id,event_type,t,event_json);
        create table gaze_samples(session_id,t);
        create table tracking_samples(session_id,t);
    ''')
    for i,target in enumerate(TARGETS['keypad'][0]):
        t=30+50*i
        db.execute('insert into task_intervals values(?,?,?,?,?)',
                   ('demo',str(i),'callout_issued',t,json.dumps(dict(value=f'SET {FIELDS[i]}: {target}'))))
        for tab in ('tracking_samples','gaze_samples'):
            db.execute(f'insert into {tab} values(?,?)',('demo',t))
        db.execute('insert into task_intervals values(?,?,?,?,?)',
                   ('demo',str(i),'callout_response' if i!=2 else 'callout_expired',t+(4 if i!=2 else 45),
                    json.dumps(dict(valueMatches=True,expectedValue=target,observedValue=target)) if i!=2 else '{}'))
    require(check(db,'demo',TARGETS['keypad'][0])=={'responses':2,'expired':1},'Synthetic linkage failed')
    db.execute('update gaze_samples set t=34 where t=30')
    try:
        check(db,'demo',TARGETS['keypad'][0])
    except ValueError as exc:
        require(str(exc)=='Empty window in gaze_samples','Unexpected failure')
        print('PASS | two responses, one expiry, rejected a gaze sample at the end boundary')
        return
    raise RuntimeError('Missing gaze accepted')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--database')
    parser.add_argument('--run')
    args=parser.parse_args()
    if args.database and args.run:
        print(json.dumps(run(snapshot(args.database),args.run),indent=2))
    elif not args.database and not args.run:
        demo()
    else:
        parser.error('Supply both --database and --run, or neither for synthetic tests.')
