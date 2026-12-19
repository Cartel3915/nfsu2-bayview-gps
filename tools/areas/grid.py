import sys
import numpy as np, json
from scipy import ndimage as nd
from PIL import Image
out=np.load('areas/out.npy')
idx=nd.distance_transform_edt(out==0,return_distances=False,return_indices=True)
full=out[idx[0],idx[1]]
names=['Jackson Heights','Pigeon Park','Beacon Hill East','Beacon Hill West','Hotel Plaza','City Center','Fort Union','El Norte','Stadium','South Market','Airport','Coal Harbor East','Coal Harbor West']
district={'Jackson Heights':'Jackson Heights','Pigeon Park':'Beacon Hill','Beacon Hill East':'Beacon Hill','Beacon Hill West':'Beacon Hill',
'Hotel Plaza':'City Core','City Center':'City Core','Fort Union':'City Core','El Norte':'City Core','Stadium':'City Core','South Market':'City Core',
'Airport':'Airport','Coal Harbor East':'Coal Harbor','Coal Harbor West':'Coal Harbor'}
C=20; X0,Y0=-3100,-2300; NX,NY=253,276
rows=[]
for j in range(NY):
  y=Y0+(j+.5)*C; v=((3200-y)*0.188-3)*2
  r=''
  for i in range(NX):
    x=X0+(i+.5)*C; u=((x+3100)*0.188+30)*2
    uu=min(1999,max(0,int(u))); vv=min(1999,max(0,int(v)))
    r+=chr(97+full[vv,uu]-1)
  rows.append(r)
json.dump({'v':2,'cell':C,'x0':X0,'y0':Y0,'nx':NX,'ny':NY,'names':names,'district':[district[n] for n in names],'rows':rows},open('widget/districts.json','w'),separators=(',',':'))
# preview: grid colored with roads
pal=np.random.RandomState(5).randint(50,230,(13,3))
g=np.array([[ord(c)-97 for c in r] for r in rows])[::-1]
Image.fromarray(pal[g].astype(np.uint8)).resize((NX*3,NY*3),Image.NEAREST).save('areas/grid.png')
print(len(json.dumps(rows)))
