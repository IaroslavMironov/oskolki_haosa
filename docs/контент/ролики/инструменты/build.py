import subprocess as sp
REAL = "eq=brightness=0.04:gamma=1.3:contrast=1.04:saturation=0.95:gamma_r=1.05:gamma_b=0.97"
VISION = "eq=brightness=0.03:gamma=1.35:contrast=1.08:saturation=0.45,colorbalance=rs=-0.05:bs=0.22:rm=0.06:bm=0.18:rh=0.05:bh=0.1,vignette=PI/3.6"
# (видео, с какой секунды, начало, конец, вид, доп.фильтр)
S = [
 ('v1', 0.6,  0.0,  2.0,  REAL, '', 1.0),
 ('v2', 2.0,  2.0,  4.7,  REAL, '', 1.0),
 ('v3', 0.3,  4.7, 12.7,  VISION, '', 1.0),
 ('v5', 1.0, 12.7, 20.25, VISION, "crop=w=iw-48:h=ih-86:x='24+if(between(t,4.8,5.5),20*sin(t*95),0)':y='43+if(between(t,4.8,5.5),16*cos(t*71),0)'", 1.0),
 ('v7', 0.4, 20.25, 26.15, REAL, 'fade=t=in:st=0:d=0.25:color=black', 0.956),
 ('v8', 0.15, 26.15, 30.0, REAL, 'fade=t=out:st=3.1:d=0.75:color=black', 1.3),
]
parts = []
for i, (src, ss, a, b, look, extra, spd) in enumerate(S):
    d = round(b - a, 3); n = round(d * 24); out = f'seg/s{i}.mp4'
    vf = f"setpts=(PTS-STARTPTS)/{spd},fps=24"
    if extra.startswith('crop'): vf += ',' + extra
    vf += ",scale=1080:1920:flags=lanczos," + look
    if extra.startswith('fade'): vf += ',' + extra
    sp.run(['ffmpeg','-v','error','-y','-ss',str(ss),'-i',f'{src}.mp4','-vf',vf,'-frames:v',str(n),'-an','-pix_fmt','yuv420p',out], check=True)
    parts.append(out)
open('seg/list.txt','w').write(''.join(f"file '{p.split('/')[1]}'\n" for p in parts))
sp.run(['ffmpeg','-v','error','-y','-f','concat','-i','seg/list.txt','-c','copy','video.mp4'], check=True)
