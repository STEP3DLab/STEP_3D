from PIL import Image
from pathlib import Path
from scipy.ndimage import gaussian_filter
import numpy as np,io
root=Path('trifoti/warm/photos/red7')
def ssim(a,b):
 x=np.asarray(a,dtype=float);y=np.asarray(b,dtype=float)
 def g(z):return gaussian_filter(z,(1.5,1.5,0))
 ma=g(x);mb=g(y);va=g(x*x)-ma*ma;vb=g(y*y)-mb*mb;cov=g(x*y)-ma*mb
 c=(.01*255)**2;d=(.03*255)**2
 return float(np.mean(((2*ma*mb+c)*(2*cov+d))/((ma*ma+mb*mb+c)*(va+vb+d))))
for n in ['ring-installed','copper-detail','finishing']:
 src=root/(n+'.webp'); im=Image.open(src)
 for w in [480,800]:
  t=im.resize((w,round(im.height*w/im.width)),Image.Resampling.LANCZOS).convert('RGB')
  out=src.with_name(n+f'-{w}.webp')
  out.unlink(missing_ok=True)
  for q in [90,88,86,84,82]:
   f=io.BytesIO();t.save(f,'WEBP',quality=q,method=6,icc_profile=im.info.get('icc_profile'))
   p=Image.open(f).convert('RGB');v=ssim(t,p);size=len(f.getvalue())
   if size<=src.stat().st_size*.83 and v>=.965:
    out.write_bytes(f.getvalue());print(n,w,q,size,round(v,4));break
  else:print(n,w,'excluded')
