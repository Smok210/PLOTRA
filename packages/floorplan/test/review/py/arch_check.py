# Reviewer round 2: numeric architectural checks over out/review2/*.json
import json, glob, os, sys, itertools
from collections import defaultdict, deque
D = sys.argv[1]
R = json.load(open(sys.argv[2]))['roomTypes']
def area(r): return (r['x1']-r['x0'])*(r['y1']-r['y0'])
def inter(a,b):
    x0=max(a['x0'],b['x0']); x1=min(a['x1'],b['x1']); y0=max(a['y0'],b['y0']); y1=min(a['y1'],b['y1'])
    return max(0,x1-x0)*max(0,y1-y0)
def polyarea(p):
    s=0
    for i in range(len(p)):
        a=p[i]; b=p[(i+1)%len(p)]; s+=a['x']*b['y']-b['x']*a['y']
    return abs(s)/2
def on_edge(pt, r, tol=1):
    x,y=pt['x'],pt['y']
    if r['x0']-tol<=x<=r['x1']+tol and (abs(y-r['y0'])<=tol or abs(y-r['y1'])<=tol): return True
    if r['y0']-tol<=y<=r['y1']+tol and (abs(x-r['x0'])<=tol or abs(x-r['x1'])<=tol): return True
    return False
def rdist(a,b):
    dx=max(0,a['x0']-b['x1'],b['x0']-a['x1']); dy=max(0,a['y0']-b['y1'],b['y0']-a['y1']); return dx+dy
def bbox(rs):
    return dict(x0=min(r['x0'] for r in rs),y0=min(r['y0'] for r in rs),x1=max(r['x1'] for r in rs),y1=max(r['y1'] for r in rs))
CIRC={'DIELE','FLUR'}
out=defaultdict(list)
for f in sorted(glob.glob(os.path.join(D,'*.json'))):
    case=os.path.basename(f)[:-5]
    for v in json.load(open(f)):
        rk=v['rank']; shafts={s['id']:s['rect'] for s in v['shafts']}
        for u in v['units']:
            key=f"{case}#{rk} {v['variant']} {u['id']} {u['type']} {u['synth']}"
            rooms={r['id']:r for r in u['rooms']}
            # overlap
            for a,b in itertools.combinations(u['rooms'],2):
                ov=sum(inter(x,y) for x in a['rects'] for y in b['rects'])
                if ov>0: out['overlap'].append(f"{key}: {a['type']}/{b['type']} {ov/1e6:.2f}m2")
            ra=sum(area(x) for r in u['rooms'] for x in r['rects'])
            sh=sum(inter(shafts[s],bbox([x for r in u['rooms'] for x in r['rects']])) for s in u['shaftIds'] if s in shafts)
            pa=polyarea(u['polygon'])
            gap=pa-ra
            if abs(gap)>0.3e6: out['coverage'].append(f"{key}: poly {pa/1e6:.2f} rooms {ra/1e6:.2f} gap {gap/1e6:.2f}m2 (shaft~{sh/1e6:.2f})")
            # doors
            adj=defaultdict(set); entr=None
            for d in u['doors']:
                a,b=d['between']
                adj[a].add(b); adj[b].add(a)
                if d['kind']=='entrance': entr=a if a in rooms else b
                for rid in (a,b):
                    if rid in rooms and not any(on_edge(d['c'],x) for x in rooms[rid]['rects']):
                        out['door-not-on-room-edge'].append(f"{key}: {d['id']} c={d['c']} not on edge of {rooms[rid]['type']}")
            for o in u['openings']:
                a,b=o['between']; adj[a].add(b); adj[b].add(a)
            # durchgangszimmer
            if entr:
                def reach(block):
                    seen={entr}; q=deque([entr])
                    while q:
                        n=q.popleft()
                        for m in adj[n]:
                            if m in rooms and m not in seen and m!=block: seen.add(m); q.append(m)
                    return seen
                full=reach(None)
                for rid in rooms:
                    if rid not in full: out['unreachable'].append(f"{key}: {rooms[rid]['type']} not reachable")
                for rid,r in rooms.items():
                    if r['type'] in CIRC or rid==entr: continue
                    s=reach(rid)
                    lost=[rooms[x]['type'] for x in full if x not in s and x!=rid]
                    if lost: out['durchgangszimmer'].append(f"{key}: through {r['type']}({r['net']:.1f}) to {lost}")
                for rid,r in rooms.items():
                    if r['type'] in ('BAD','WC'):
                        nb=[rooms[x]['type'] if x in rooms else x for x in adj[rid]]
                        if not any(t in CIRC for t in nb): out['bad-not-from-diele'].append(f"{key}: {r['type']} doors to {nb}")
                    if r['type'] in ('SCHLAFEN','ZIMMER'):
                        nb=[rooms[x]['type'] if x in rooms else x for x in adj[rid]]
                        if len(nb)!=1 or nb[0] not in CIRC: out['bedroom-access'].append(f"{key}: {r['type']} doors to {nb}")
            else: out['no-entrance'].append(key)
            # sizes
            for rid,r in rooms.items():
                rt=R.get(r['type'],{})
                mn=rt.get('toleranceArea',rt.get('minArea',0))
                if r['net']<mn-0.01: out['area-min'].append(f"{key}: {r['type']} {r['net']:.2f} < {mn}")
                if rt.get('minWidth') and r['minW']<rt['minWidth']*1000-1: out['width-min'].append(f"{key}: {r['type']} minW {r['minW']} < {rt['minWidth']*1000}")
                bb=bbox(r['rects']); w=bb['x1']-bb['x0']; h=bb['y1']-bb['y0']
                asp=max(w,h)/max(1,min(w,h))
                if rt.get('maxAspect') and asp>rt['maxAspect']+0.05 and r['type'] not in CIRC: out['aspect'].append(f"{key}: {r['type']} {w}x{h} aspect {asp:.2f} > {rt['maxAspect']}")
                if len(r['rects'])>1 and r['type'] not in CIRC|{'WOHNKUECHE','WOHNEN'}:
                    out['irregular'].append(f"{key}: {r['type']} {len(r['rects'])} rects {r['rects']}")
            # windows
            wins=defaultdict(float)
            for w in u['windows']: wins[w['room']]+=w['w']*w['h']/1e6
            for rid,r in rooms.items():
                rt=R.get(r['type'],{})
                if rt.get('needsDaylight') is True:
                    if wins[rid] < r['net']/8-0.01: out['window-1/8'].append(f"{key}: {r['type']} {r['net']:.1f}m2 windows {wins[rid]:.2f}m2 fac={r['fac']}")
            # shaft distance for wet rooms
            sr=[shafts[s] for s in u['shaftIds'] if s in shafts]
            for rid,r in rooms.items():
                if r['type'] in ('BAD','WC','KUECHE','WOHNKUECHE','KOCHNISCHE'):
                    if not sr: out['shaft'].append(f"{key}: no shaft"); continue
                    dd=min(rdist(x,s) for x in r['rects'] for s in sr)
                    if dd>0: out['wet-not-at-shaft'].append(f"{key}: {r['type']} dist {dd}mm to shaft")
            # unit area
            wf=sum(r['wofl'] for r in u['rooms'])+sum(fz['a'] for fz in u['freisitz'])
            out['_unitsize'].append(f"{key}: WoFl {wf:.1f}")
for k,v in out.items():
    print(f"=== {k} ({len(v)})")
    for x in v[:400]: print('  ',x)
