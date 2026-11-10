# usable corridor width in front of doors opening from DIELE/FLUR (raster 25 mm, local width = min(h-run, v-run))
import json,glob,sys
G=25
out=[]
for c in sorted(glob.glob(sys.argv[1]+'/G[1-5]*.json')):
  for v in json.load(open(c)):
    if v['rank']>int(sys.argv[2]): continue
    for u in v['units']:
      rooms={r['id']:r for r in u['rooms']}
      for r in u['rooms']:
        if r['type'] not in ('DIELE','FLUR'): continue
        ps=r['rects']; x0=min(q['x0'] for q in ps); y0=min(q['y0'] for q in ps); x1=max(q['x1'] for q in ps); y1=max(q['y1'] for q in ps)
        W=(x1-x0)//G; H=(y1-y0)//G
        grid=[[False]*W for _ in range(H)]
        for q in ps:
          for j in range((q['y0']-y0)//G,(q['y1']-y0)//G):
            for i in range((q['x0']-x0)//G,(q['x1']-x0)//G): grid[j][i]=True
        hr=[[0]*W for _ in range(H)]; vr=[[0]*W for _ in range(H)]
        for j in range(H):
          i=0
          while i<W:
            if grid[j][i]:
              k=i
              while k<W and grid[j][k]: k+=1
              for t in range(i,k): hr[j][t]=(k-i)*G
              i=k
            else: i+=1
        for i in range(W):
          j=0
          while j<H:
            if grid[j][i]:
              k=j
              while k<H and grid[k][i]: k+=1
              for t in range(j,k): vr[t][i]=(k-j)*G
              j=k
            else: j+=1
        for d in u['doors']:
          if r['id'] not in d['between'] or d['kind']=='freisitz': continue
          cx,cy=d['c']['x'],d['c']['y']; h=d['w']//2
          best=0
          # cells within 100 mm of the door segment on the room side
          for j in range(H):
            for i in range(W):
              if not grid[j][i]: continue
              px=x0+i*G+G/2; py=y0+j*G+G/2
              horiz_wall = any(abs(cy-q['y0'])<2 or abs(cy-q['y1'])<2 for q in ps if q['x0']-2<=cx<=q['x1']+2)
              if horiz_wall: near=abs(py-cy)<=100 and abs(px-cx)<=h-100
              else: near=abs(px-cx)<=100 and abs(py-cy)<=h-100
              if near:
                lw=vr[j][i] if horiz_wall else hr[j][i]
                best=max(best,lw)
          if best<900: out.append(f"{c.split('/')[-1][:-5]} #{v['rank']} {v['variant']} {u['id']} {u['type']} {d['id']}: approach depth {best} mm in {r['type']} ({r['net']:.2f} m2)")
print('\n'.join(out))
