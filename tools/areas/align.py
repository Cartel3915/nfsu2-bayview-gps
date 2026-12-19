import sys
import json, numpy as np
from PIL import Image, ImageDraw
Image.MAX_IMAGE_PIXELS=None
im=Image.open(sys.argv[1]).convert('RGB')
N=1000; f=8000/N
a=np.asarray(im.resize((N,N),Image.BILINEAR)).astype(int)
r,g,b=a[...,0],a[...,1],a[...,2]
mask=((abs(r-g)<12)&(abs(g-b)<12)&(r>140)).astype(np.float32)
Image.fromarray((mask*255).astype(np.uint8)).save('areas/mapmask.png')
d=json.load(open('widget/roads.json'))
pts=[]
for s in d['segs']:
  pts.append(np.array(list(zip(s[1::4],s[2::4]))))
def render(scale, flipy=True):
  # world -> canvas, origin at world min
  W=N*2
  img=Image.new('L',(W,W),0); dr=ImageDraw.Draw(img)
  for p in pts:
    q=[( (x+3100)*scale, ((3200-y) if flipy else (y+2300))*scale) for x,y in p]
    dr.line(q,fill=255,width=2)
  return np.asarray(img).astype(np.float32)/255
from numpy.fft import rfft2, irfft2
best=None
M=np.zeros((2*N,2*N),np.float32); M[:N,:N]=mask-mask.mean()
FM=rfft2(M)
for flip in (True,False):
  for scale in np.arange(0.12,0.30,0.004):
    R=render(scale,flip); R-=R.mean()
    c=irfft2(FM*np.conj(rfft2(R)),s=M.shape)
    i=np.argmax(c); v=c.flat[i]/ (np.sqrt((R**2).sum()))
    dy,dx=np.unravel_index(i,c.shape)
    if best is None or v>best[0]: best=(v,scale,flip,dx,dy)
  print(flip,best)
print(best)
