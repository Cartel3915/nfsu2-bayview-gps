import sys
import numpy as np, json
from PIL import Image
from scipy import ndimage as nd
Image.MAX_IMAGE_PIXELS=None
im=Image.open(sys.argv[1]).convert('RGB').resize((2000,2000),Image.BILINEAR)
a=np.asarray(im).astype(int); r,g,b=a[...,0],a[...,1],a[...,2]
line=(g>r+15)&(g>b+25)&(g>70)
line=nd.binary_dilation(line,iterations=13)
from PIL import ImageDraw
LI=Image.fromarray((line*255).astype(np.uint8)); D=ImageDraw.Draw(LI)
D.line([(525,985),(525,1045)],fill=255,width=30); D.line([(1255,1085),(1228,1130)],fill=255,width=30)
line=np.asarray(LI)>0
Image.fromarray((line*255).astype(np.uint8)).save('areas/lines.png')
lab,n=nd.label(~line)
k=1932/2000
seeds={'Jackson Heights':(585,650),'Pigeon Park':(1180,690),'Beacon Hill East':(940,870),'Beacon Hill West':(650,1030),
'Hotel Plaza':(980,1190),'City Center':(1210,1185),'Fort Union':(1230,1310),'El Norte':(1390,1360),'Stadium':(800,1440),
'South Market':(990,1395),'Airport':(1720,1480),'Coal Harbor East':(1430,1730),'Coal Harbor West':(990,1840)}
out=np.zeros((2000,2000),np.uint8); pal=np.random.RandomState(3).randint(60,255,(14,3))
for i,(nm,(x,y)) in enumerate(seeds.items()):
  L=lab[int(y/k),int(x/k)]; area=(lab==L).sum()
  print(nm,L,area); out[lab==L]=i+1
col=pal[out]; col[out==0]=0
mix=(a*0.5+col*0.5).astype(np.uint8)
Image.fromarray(mix).resize((1000,1000)).save('areas/regions.png')
np.save('areas/out.npy',out)
