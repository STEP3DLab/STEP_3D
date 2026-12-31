// Planar rigid bodies. SI units. +X along the main road, +Z to its right.
// Angles turn toward -Z (Three.js yaw). Cars use rounded rectangles.
const {sin,cos,hypot,abs,min,max,PI,exp}=Math;
const hx=2.1,hz=.67,r=.25, k2=(4.70**2+1.84**2)/12;
const dt=1/240;
const clamp=(v,l,h)=>max(l,min(h,v));
export const hit={x:1.9,z:.92};  // on the right doors at local x=-0.55
export const presets=[{yellow:34,white:23,angle:47},{yellow:34,white:36,angle:11},{yellow:27,white:22,angle:59}];
export const bounds=[[[22,46],[15,28],[39,64]],[[22,46],[24,46],[6,14]],[[17,30],[15,26],[53,75]]];

function axes(b){return [[cos(b.a),-sin(b.a)],[sin(b.a),cos(b.a)]]}
function vertices(b){
  let [[c,s],[d,e]]=axes(b);
  return [[1,1],[1,-1],[-1,-1],[-1,1]].map(([i,j])=>[b.x+i*c*hx+j*d*hz,b.z+i*s*hx+j*e*hz])
}
// Distance between rounded rectangles and normal from yellow (A) to white (B).
export function separation(A,B){
  let best=Infinity, answer;
  for(let i=0;i<2;i++){
    const [a,b]=i?[B,A]:[A,B], [[c,s],[d,e]]=axes(b);
    for(const [x,z] of vertices(a)){
      let u=clamp((x-b.x)*c+(z-b.z)*s,-hx,hx),v=clamp((x-b.x)*d+(z-b.z)*e,-hz,hz);
      let dx=b.x+u*c+v*d-x,dz=b.z+u*s+v*e-z,L=hypot(dx,dz);
      if(L<best){best=L;let k=(i?-1:1)/max(1e-10,L);answer={gap:L-2*r,x:x+dx/2,z:z+dz/2,nx:dx*k,nz:dz*k}}
    }
  }
  return answer;
}
// Equal reference masses. Inertia per mass k2. Normal impulse, capped tangential impulse.
function resolve(A,B,p,bounce){
  let {x,z,nx,nz}=p;
  function rel(dx,dz){
    let la=(z-A.z)*dx-(x-A.x)*dz,lb=(z-B.z)*dx-(x-B.x)*dz;
    return [(B.vx-A.vx)*dx+(B.vz-A.vz)*dz+B.w*lb-A.w*la,1+(la*la+lb*lb)/k2+1,la,lb];
  }
  function apply(dx,dz,ja,jb,j){
    A.vx-=dx*j; A.vz-=dz*j; A.w-=ja*j/k2;
    B.vx+=dx*j; B.vz+=dz*j; B.w+=jb*j/k2;
  }
  let [vn,kn,an,bn]=rel(nx,nz);
  if(vn>=0) return 0;
  let jn=-(1+bounce)*vn/kn;
  apply(nx,nz,an,bn,jn);
  let [vt,kt,at,bt]=rel(nz,-nx);
  apply(nz,-nx,at,bt,clamp(-vt/kt,-.28*jn,.28*jn));
  return -vn;
}
function advance(b,time,index){
  const c=cos(b.a),s=sin(b.a),u=c*b.vx-s*b.vz,v=s*b.vx+c*b.vz;
  // Illustrative tire response: lateral slip decays and braking is limited by total acceleration.
  const lat=clamp(-5.3*v,-5.7,5.7),longLimit=Math.sqrt(5.8**2-lat**2);
  const decel=time>(index?.10:.20)?min(index?5.3:4.7,longLimit):0;
  const ax=clamp(-u/dt,-decel,decel);
  b.vx+=dt*(ax*c+lat*s);b.vz+=dt*(lat*c-ax*s);
  b.w*=exp(-3.7*dt);
  b.x+=b.vx*dt;b.z+=b.vz*dt;b.a+=b.w*dt;b.d+=dt*u;
  if(hypot(b.vx,b.vz)<.022){b.vx=b.vz=b.w=0}
}
function body(x,z,a,d,speed,w=0){return {x,z,a,d,vx:cos(a)*speed,vz:-sin(a)*speed,w}}
export function simulate(mode,params) {
  const pre=mode===2?3.15:2;
  const {yellow,white,angle}=params;
  const ay=yellow/3.6,bw=white/3.6,alpha=angle*PI/180;
  const ya=mode===2?-14*PI/180:0,wa=alpha+ya;
  const tx=hit.x+.55*cos(ya)-.92*sin(ya),tz=hit.z-.55*sin(ya)-.92*cos(ya);
  const bx=hit.x-hx*cos(wa)+hz*sin(wa)+r*sin(ya),bz=hit.z+r*cos(ya)+hx*sin(wa)+hz*cos(wa);
  const rad=mode!==1?(bx+2.25)/(1-sin(wa)):(3.50-bz)/(1-cos(wa));
  const yrad=(tx+6.35)/(1+sin(ya));
  function arcTo(t,ex,ez,heading,first,speed,R){
    const sign=heading<first?-1:1,span=abs(heading-first);
    const l=-speed*t,arc=min(l,span*R), extra=l-arc;
    const a=heading-sign*arc/R;
    let x=ex+sign*R*(sin(a)-sin(heading))-extra*cos(a);
    let z=ez+sign*R*(cos(a)-cos(heading))+extra*sin(a);
    return body(x,z,a,-l,speed,extra>0||span===0?0:sign*speed/R);
  }
  function approach(t){
    return [arcTo(t,tx,tz,ya,mode===2?-PI/2:0,ay,yrad),arcTo(t,bx,bz,wa,mode===1?0:PI/2,bw,rad)]
  }
  let [A,B]=approach(0);
  const incoming=[{...A},{...B}];
  const initial=separation(A,B);
  const normal=resolve(A,B,initial,.12);
  const frames=[[{...A},{...B}]];
  for(let i=1;i<=4/dt;i++){
    advance(A,i*dt,0);advance(B,i*dt,1);
    if(hypot(A.x-B.x,A.z-B.z)<5.2){
      let p=separation(A,B);
      if(p.gap<0){
        resolve(A,B,p,0);
        const corr=-p.gap/2;
        A.x-=corr*p.nx; A.z-=corr*p.nz;
        B.x+=corr*p.nx; B.z+=corr*p.nz;
      }
    }
    frames.push([{...A},{...B}]);
    if(i>50 && !A.vx && !B.vx && !A.vz && !B.vz)break;
  }
  const end=(frames.length-1)*dt;
  function sample(t){
    if(t<0)return approach(t);
    const pos=min(t,end)/dt,i=min(frames.length-2,Math.floor(pos)),f=pos-i;
    return frames[i].map((b,j)=>{
      let out={};for(const k in b)out[k]=b[k]*(1-f)+frames[i+1][j][k]*f;
      return out;
    })
  }
  // Constant duration presentation with eased time around the moment of contact.
  function time(q){
    const w=2*q-1;
    return w*(.22+((w<0?pre:end)-.22)*abs(w));
  }
  return {sample,time,normal,end,pre,rad,initial,alpha,mode,params,incoming};
}
