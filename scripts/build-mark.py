"""Draws the AT Gateway mark: one endless ribbon whose colour turns along the way.

Writes assets/icon/mark.svg (colour), mark-tinted.svg (greys, for tinted icons) and
mark-plain.svg (one colour), and what the iPhone app needs to draw it while something loads:
mark-under.svg, mark-shade.svg, mark-over.svg and LogoLine.swift. scripts/build-icons.mjs makes every icon from these.

Run: python3 scripts/build-mark.py [tube|ribbon|pen|cut] && yarn icons
"""
import math,os,sys,json
# --- colour, mixed the way the eye sees it (OKLab) ---
def lin(c): return c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4
def gam(c): c=max(0,min(1,c)); return 12.92*c if c<=.0031308 else 1.055*c**(1/2.4)-.055
def lab(h):
    r,g,b=[lin(int(h[i:i+2],16)/255) for i in (1,3,5)]
    l,m,s=[max(0,v)**(1/3) for v in (.4122214708*r+.5363325363*g+.0514459929*b,.2119034982*r+.6806995451*g+.1073969566*b,.0883024619*r+.2817188376*g+.6299787005*b)]
    return (.2104542553*l+.7936177850*m-.0040720468*s,1.9779984951*l-2.4285922050*m+.4505937099*s,.0259040371*l+.7827717662*m-.8086757660*s)
def hexa(L):
    l,m,s=[v**3 for v in (L[0]+.3963377774*L[1]+.2158037573*L[2],L[0]-.1055613458*L[1]-.0638541728*L[2],L[0]-.0894841775*L[1]-1.2914855480*L[2])]
    return '#%02X%02X%02X'%tuple(round(255*gam(v)) for v in (4.0767416621*l-3.3077115913*m+.2309699292*s,-1.2684380046*l+2.6097574011*m-.3413193965*s,-.0041960863*l-.7034186147*m+1.7076147010*s))
def ramp(stops,M=720,blur=20):
    st=[(p,lab(c)) for p,c in stops]
    def raw(t):
        for (a,x),(b,y) in zip(st,st[1:]):
            if a<=t<=b: u=(t-a)/(b-a); return [p+(q-p)*u for p,q in zip(x,y)]
    R=[raw(i/M) for i in range(M)]; w=[math.exp(-(k/blur)**2/2) for k in range(-3*blur,3*blur+1)]; S=sum(w)
    Q=[hexa([sum(w[k+3*blur]*R[(i+k)%M][c] for k in range(-3*blur,3*blur+1))/S for c in range(3)]) for i in range(M)]
    return lambda t:Q[int(round(t*M))%M]
# --- the curve: two round loops and the two straight lines that cross, then evened out ---
def curve(d=21.3,r=17.9,cx=50,cy=50,N=720,soft=20,tall=1.0):
    al=math.asin(r/d)
    px,py=d-r*math.sin(al),-r*math.cos(al)      # where the line touches the right loop, above
    seg=[]; n=400
    seg+=[(px*i/n,py*i/n) for i in range(n)]
    a0=math.atan2(py,px-d); a1=-a0
    # clockwise on the screen: from above, over the right, to below
    sweep=2*math.pi-2*(math.pi-abs(a0)); 
    seg+=[(d+r*math.cos(a0+sweep*i/(2*n)),r*math.sin(a0+sweep*i/(2*n))) for i in range(2*n)]
    seg+=[(px*(1-i/n),-py*(1-i/n)) for i in range(n)]
    half=seg; full=half+[(-x,y) for x,y in half]
    # same distance between all points
    L=[0]; 
    for a,b in zip(full,full[1:]+full[:1]): L.append(L[-1]+math.dist(a,b))
    pts=[]; j=0; m=len(full)
    for i in range(N):
        t=L[-1]*i/N
        while L[j+1]<t: j+=1
        u=(t-L[j])/(L[j+1]-L[j] or 1); a,b=full[j],full[(j+1)%m]; pts.append((a[0]+(b[0]-a[0])*u,a[1]+(b[1]-a[1])*u))
    w=[math.exp(-(k/(soft*.5))**2/2) for k in range(-soft*2,soft*2+1)]; S=sum(w)
    pts=[(sum(w[k+soft*2]*pts[(i+k)%N][0] for k in range(-soft*2,soft*2+1))/S,sum(w[k+soft*2]*pts[(i+k)%N][1] for k in range(-soft*2,soft*2+1))/S) for i in range(N)]
    mx=max(p[0] for p in pts); f=(d+r)/mx
    return [(cx+x*f,cy+y*f*tall) for x,y in pts]
def normals(P):
    N=len(P); o=[]
    for i in range(N):
        a,b=P[i-1],P[(i+1)%N]; dx,dy=b[0]-a[0],b[1]-a[1]; l=math.hypot(dx,dy); o.append((-dy/l,dx/l))
    return o
F=lambda p:f'{p[0]:.2f} {p[1]:.2f}'
class Inf:
    def __init__(s,W,stops,style,**kw):
        s.style=style; s.P=curve(**kw); s.N=len(s.P); s.n=normals(s.P); s.W=[W(i/s.N) if callable(W) else W for i in range(s.N)]; s.col=ramp(stops)
    def off(s,i,k): i%=s.N; p,n,w=s.P[i],s.n[i],s.W[i]/2; return (p[0]+n[0]*w*k,p[1]+n[1]*w*k)
    def shape(s,a,b,k0=-1,k1=1): return 'M'+'L'.join(F(s.off(i,k0)) for i in range(a,b+1))+'L'+'L'.join(F(s.off(i,k1)) for i in range(b,a-1,-1))+'Z'
    def strip(s,a,b,step=2):
        o=[]
        for i in range(a,b,step): o.append(f'<path d="{s.shape(i,min(b,i+step)+(2 if i+step<b else 0))}" fill="{s.col((i+step/2)/s.N)}"/>')
        return ''.join(o)
    def line(s,a,b,k): return 'M'+'L'.join(F(s.off(i,k)) for i in range(a,b+1))
    def art(s,u,layer=None):
        N=s.N; h=int(N*(.13 if layer=='over' else .085)); st=s.style      # the piece around the crossing that lies on top
        under,over=(h,N-h),(-h,h); D='';B=''
        full=s.shape(h-2,N-h+2); top=s.shape(-h,h); whole=s.shape(0,N//2)+s.shape(N//2,N)
        D+=f'<clipPath id="{u}u"><path d="{s.shape(N//2-int(N*.13),N//2+int(N*.13))}"/></clipPath><clipPath id="{u}t"><path d="{top}"/></clipPath><clipPath id="{u}w"><path d="{whole}"/></clipPath>'
        D+=f'<filter id="{u}b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="{st.get("blur",3.2)}"/></filter><filter id="{u}e" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation=".9"/></filter><filter id="{u}g" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.5"/></filter>'
        gap=st.get('gap')
        if gap:
            cut=s.shape(-int(N*.12),int(N*.12),-1-2*gap/s.W[0],1+2*gap/s.W[0])
            D+=f'<mask id="{u}m" maskUnits="userSpaceOnUse" x="-20" y="-20" width="140" height="140"><rect x="-20" y="-20" width="140" height="140" fill="#fff"/><path d="{cut}" fill="#000"/></mask>'
            i0,i1=N//2-int(N*.13),N//2+int(N*.13)
            B+=f'<g mask="url(#{u}m)">{s.strip(i0-8,i1+8)}</g>'+s.strip(h-8,i0)+s.strip(i1,N-h+8)
        else:
            B+=s.strip(h-8,N-h+8)
            shade=f'<g clip-path="url(#{u}u)"><path d="{s.shape(-int(N*.10),int(N*.10),-1.08,1.08)}" fill="{st.get("shade","#04245E")}" opacity="{st.get("dark",.62)}" filter="url(#{u}b)"/></g>'
            B+=shade
        B+=s.strip(-h,h)
        if st.get('tube'):
            a=st['tube']
            # light on the side that looks up, shade on the side that looks down: by the direction of the edge
            def edge(lo,hi,clip):
                o=''
                for i in range(lo,hi,3):
                    ny=s.n[i%N][1]
                    for k in (-1,1):
                        up=-ny*k            # 1: this edge looks straight up
                        if up>.05: o+=f'<path d="{s.line(i,i+3,k*.78)}" stroke="#fff" stroke-opacity="{a*up:.2f}" stroke-width="1.5" fill="none"/>'
                        elif up<-.05: o+=f'<path d="{s.line(i,i+3,k*.95)}" stroke="#021B57" stroke-opacity="{-a*.55*up:.2f}" stroke-width="2.6" fill="none"/>'
                return f'<g clip-path="url(#{u}{clip})"><g filter="url(#{u}e)">{o}</g></g>'
            under=edge(0,N,'w')
            j=B.rindex(s.strip(-h,h)); B=B[:j]+under+B[j:]+edge(-h-30,h+30,'t')
            if layer=='under': B=s.strip(h-8,N-h+8)+edge(h-30,N-h+30,'w')
            if layer=='over': B=s.strip(-h,h)+edge(-h-30,h+30,'t')
            if layer=='shade': B=shade
        return f'<defs>{D}</defs>{B}'
    def outline(s,gap,step=5):
        """The mark as one plain shape, with a gap where it passes under itself: no masks, so Android can draw it too."""
        N=s.N; a,b=s.P[-6],s.P[6]; l=math.dist(a,b); nx,ny=-(b[1]-a[1])/l,(b[0]-a[0])/l; c=s.P[0]; edge=s.W[0]/2+gap; q=int(N*.12)//step*step
        def poly(lo,hi): r=list(range(lo,hi+1,step)); return [s.off(i,-1) for i in r]+[s.off(i,1) for i in reversed(r)]
        def cut(p,sign):
            f=lambda v:sign*((v[0]-c[0])*nx+(v[1]-c[1])*ny)-edge; o=[]
            for v,w in zip(p,p[1:]+p[:1]):
                x,y=f(v),f(w)
                if x>=0: o.append(v)
                if (x>=0)!=(y>=0): t=x/(x-y); o.append((v[0]+(w[0]-v[0])*t,v[1]+(w[1]-v[1])*t))
            return o
        side=lambda i:1 if (s.P[i%N][0]-c[0])*nx+(s.P[i%N][1]-c[1])*ny>0 else -1
        left=cut(poly(N//2,N//2+q+step),side(N//2+q)); right=cut(poly(N//2-q-step,N//2),side(N//2-q))
        return ''.join('M'+'L'.join(F(v) for v in p)+'Z' for p in (left,poly(N//2+q-step,N+N//2-q+step),right))
# from the crossing (on top) over the right loop, under the crossing, round the left loop and back
A=[(0,'#0AA6FF'),(.09,'#22DDE6'),(.17,'#45FBD2'),(.27,'#3BF7BF'),(.36,'#0BE694'),(.44,'#06C39A'),(.5,'#0B9FC4'),(.56,'#10C4EC'),(.65,'#16EEF2'),(.75,'#0CC6FF'),(.85,'#0A86FF'),(.93,'#0B66FF'),(1,'#0AA6FF')]
Bc=[(0,'#1690FF'),(.09,'#19C9F2'),(.17,'#5BFFDD'),(.27,'#4BF9C6'),(.36,'#08DD90'),(.44,'#02B695'),(.5,'#0A8FC0'),(.56,'#0FBDF0'),(.65,'#3BF1FF'),(.75,'#12BBFF'),(.85,'#1270FF'),(.93,'#1A4DFA'),(1,'#1690FF')]

GREY=[(0,'#E4E4E4'),(.17,'#F4F4F4'),(.27,'#FFFFFF'),(.4,'#D2D2D2'),(.5,'#9C9C9C'),(.6,'#CFCFCF'),(.72,'#FFFFFF'),(.88,'#D8D8D8'),(1,'#E4E4E4')]
KINDS={'ribbon':(13.8,A,dict(dark=.6)),'tube':(14.4,Bc,dict(dark=.7,tube=.75)),'pen':(lambda t:13.6-3.0*math.cos(4*math.pi*t),A,dict(dark=.6,blur=2.6)),'cut':(13.8,A,dict(gap=2.6))}
if __name__=='__main__':
    out=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../assets/icon'); W,stops,style=KINDS[sys.argv[1] if len(sys.argv)>1 else 'tube']
    save=lambda name,b:open(f'{out}/{name}.svg','w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">{b}</svg>\n')
    m=Inf(W,stops,style); save('mark',m.art('c')); save('mark-tinted',Inf(W,GREY,dict(style,shade='#000000',tube=0)).art('g')); save('mark-plain',f'<path fill="#fff" d="{m.outline(3.1)}"/>')
    for part in ('under','shade','over'): save('mark-'+part,m.art(part[0]*2,part))
    # The middle of the line, from where it passes under itself: over the left loop, across, over the right one.
    N=m.N; pts=[m.P[(N//2+i)%N] for i in range(0,N+1,4)]
    open(f'{out}/mark-line.json','w').write(json.dumps({'width':m.W[0],'points':[[round(x,2),round(y,2)] for x,y in pts]})+'\n')
    swift=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../ios-app/ATGateway/LogoLine.swift')
    if os.path.isdir(os.path.dirname(swift)):
        rows=[', '.join(f'{x:.2f}, {y:.2f}' for x,y in pts[i:i+8]) for i in range(0,len(pts),8)]
        open(swift,'w').write('// Made by scripts/build-mark.py: the middle of the logo\'s line, on the drawing\'s 100 grid.\nenum LogoLine {\n    static let width = %.1f\n    static let points: [Double] = [\n        %s\n    ]\n}\n'%(m.W[0],',\n        '.join(rows)))
