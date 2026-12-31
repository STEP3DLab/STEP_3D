import {hit} from './dynamics.js';

// CPU-only overhead projection. The animation uses the same simulated bodies
// and world coordinates as the perspective and orthographic WebGL cameras.
export function flatView(surface){
  const c=surface.getContext('2d',{alpha:false}),{min,max,abs,hypot,PI}=Math;
  document.getElementById('labels').hidden=true;
  let W,H,ratio,scale,lastModel,paths,project;
  function resize(w,h){
    W=w;H=h;ratio=min(window.devicePixelRatio||1,2);
    surface.width=Math.round(W*ratio);surface.height=Math.round(H*ratio);
  }
  function block(x,y,w,h,tint){
    c.fillStyle=tint;c.fillRect(x-w/2,y-h/2,w,h);
  }
  function rounded(x,y,w,h,r,tint){
    const l=x-w/2,b=y-h/2,u=l+w,v=b+h;
    c.beginPath();c.moveTo(l+r,b);
    c.arcTo(u,b,u,v,r);c.arcTo(u,v,l,v,r);c.arcTo(l,v,l,b,r);c.arcTo(l,b,u,b,r);
    c.closePath();c.fillStyle=tint;c.fill();
  }
  function shape(pts,tint){
    c.beginPath();for(let i=0;i<pts.length;i+=2)c.lineTo(pts[i],pts[i+1]);
    c.closePath();c.fillStyle=tint;c.fill();
  }
  function road(){
    const asphalt='#454e59';
    block(0,-3.5,600,24.5,asphalt);
    block(-4,-165.75,20,300,asphalt);
    block(-3.5,158.75,10,300,asphalt);
    const line=(x,y,w,h)=>block(x,y,w,h,'#a8b2bc');
    for(let z of [-15.5,8.5,-1.89,-1.61]){
      line(-114,z,200,.12);line(106,z,200,.12);
    }
    for(let z of [-12.25,-8.75,-5.25,1.75,5.25]){
      for(let x=-110;x<110;x+=7)if(x<-15.5||x>7.5)line(x,z,3,.125);
      for(let x=-13.6;x<6;x+=2.1)line(x,z,1.01,.105);
    }
    for(let x of [-13.75,-10.65,-7.35,-4.13,-3.87,-.67,2.66,5.75]){
      if(x<-13||x>5||abs(x+4)<.2)line(x,-116,.12,200);
      else for(let z=-100;z<-17.75;z+=7)line(x,z,.13,3);
    }
    for(let x of [-8.25,-3.5,1.25])line(x,112,.13,200);
    line(10,-8.75,.39,13.55);line(-18,3.5,.39,10);
    line(-1.1,12.5,4.4,.42);line(-9,-19.5,9.45,.42);
    for(let n=0;n<10;n++){
      const x=-13.1+n*1.93;
      line(x,-17.35,.93,2.5);
      if(x> -8.5&&x<1.5)line(x,10.43,.93,2.5);
    }
    for(let z=-14.9;z<8.4;z+=1.75)line(-16,z,2.7,.8);
    for(let sx of [-1,1])for(let sz of [-1,1]){
      const x=sz>0?(sx>0?1.5:-8.5):(sx>0?6:-14),z=sz>0?8.75:-15.75;
      c.save();c.translate(x,z);c.scale(sx,sz);
      c.fillStyle='#b8c5cc';c.fillRect(0,0,200,200);
      c.fillStyle='#ebeff1';c.fillRect(.18,.18,200,200);
      c.fillStyle='#d2dee1';c.fillRect(2.5,3.4,200,200);
      c.fillStyle='#b9c9d1';c.fillRect(2.5,11,200,4);
      c.restore();
    }
  }
  function car(b,white,damage){
    c.save();c.translate(b.x,b.z);c.rotate(-b.a);
    const dark='#121d28',body=white?'#ecf2f7':'#ffc22e';
    rounded(.02,.08,4.93,2.09,.38,'#0c182533');
    rounded(.03,.055,4.78,1.94,.34,'#0c182599');
    const paint=c.createLinearGradient(0,-.92,0,.92);
    paint.addColorStop(0,white?'#9ca8b5':'#c17603');paint.addColorStop(.14,body);
    paint.addColorStop(.45,white?'#fff':'#ffce48');paint.addColorStop(.83,body);
    paint.addColorStop(1,white?'#95a1ab':'#c07503');
    rounded(0,0,4.7,1.84,.29,paint);
    c.strokeStyle=dark;c.lineWidth=.035;c.stroke();
    if(white)for(const j of [-1,1])block(-.25,j*.83,3.42,.14,'#ffb715');
    for(const j of [-1,1]){
      rounded(-2.268,j*.545,.12,.43,.055,'#b52f35');
      rounded(2.213,j*.57,.155,.435,.075,'#fbfff6');
      rounded(.88,j*.947,.195,.211,.075,dark);
      rounded(.93,j*.971,.116,.153,.045,body);
      block(1.71,j*.658,.74,.03,'#19233049');
    }
    rounded(2.32,0,.065,.75,.03,dark);
    const glass=c.createLinearGradient(-1.5,-1,1.45,.7);
    glass.addColorStop(0,'#152531');glass.addColorStop(.6,'#354759');glass.addColorStop(1,'#172533');
    rounded(-.15,0,2.94,1.57,.35,glass);
    shape([.56,-.56,1.05,-.686,1.22,-.49,1.22,.47,.56,.11],'#96c2d62b');
    for(const j of [-1,1]){
      shape([.47,.54*j,.56,.48*j,1.19,.73*j,1.13,.77*j],body);
      shape([-.86,.5*j,-.74,.56*j,-1.45,.76*j,-1.53,.71*j],body);
      block(-.12,.682*j,.091,.245,dark);
    }
    rounded(-.135,0,1.54,1.144,.16,paint);
    rounded(-.42,0,.264,.549,.06,'#ad6806');
    rounded(-.446,0,.225,.513,.055,'#ffae14');
    for(let i=0;i<5;i++)block(-.45+.063*(i%2),-.16+i*.081,.065,.08,dark);
    if(damage){
      c.globalAlpha=damage;
      shape(white?[2.36,-.77,2.18,-.71,2.21,-.5,2.07,-.32,2.16,-.05,2.1,.15,2.25,.25,2.26,.62,2.36,.74]
        :[-1.28,.92,-.94,.785,-.62,.851,-.32,.741,.03,.84,.42,.8,.58,.92],'#893d28bc');
    }
    c.restore();
  }
  function samplePaths(model){
    paths=[[],[]];lastModel=model;
    for(let i=0;i<=220;i++){
      const t=model.time(i/220);
      model.sample(t).forEach(({x,z},j)=>paths[j].push({x,z,t}));
    }
  }
  function trace(points,col,time){
    c.save();c.strokeStyle=col;c.lineCap='round';c.lineJoin='round';
    c.lineWidth=max(.13,2.1/scale);
    c.beginPath();for(let b of points)c.lineTo(b.x,b.z);
    c.setLineDash([.48,.36]);c.globalAlpha=.7;c.stroke();
    c.setLineDash([]);c.globalAlpha=1;c.beginPath();
    for(let b of points){if(b.t>time)break;c.lineTo(b.x,b.z)}c.stroke();
    let d=0;
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],x=b.x-a.x,z=b.z-a.z;
      d+=hypot(x,z);
      if(d<3.65)continue;
      c.save();c.translate(b.x,b.z);c.rotate(Math.atan2(z,x));
      const size=max(.8,13/scale);c.scale(size,size);
      shape([.36,0,-.29,-.29,-.15,0,-.29,.29],col);c.restore();d=0;
    }
    c.restore();
  }
  function render(model,state,time,zone,view,zoom,overlay,topBox){
    const [a,b]=state;
    let {x,z,w,h}=topBox;
    if(view===2){
      const f=max(0,1-abs(time)/.5),q=f*f*(3-2*f);
      x=(1-q)*(a.x+b.x)/2+q*hit.x;z=(1-q)*(a.z+b.z)/2+q*hit.z;
      w=(1-q)*(abs(a.x-b.x)+5.7)+q*6.8;h=(1-q)*(abs(a.z-b.z)+5.7)+q*5.7;
    }
    scale=zoom*min(W*.88/w,zone.height*.91/h);
    project=(a,b)=>[W/2+(a-x)*scale,zone.middle+(b-z)*scale];
    c.setTransform(ratio,0,0,ratio,0,0);
    c.fillStyle='#d2dee1';c.fillRect(0,0,W,H);
    c.translate(W/2,zone.middle);c.scale(scale,scale);c.translate(-x,-z);
    road();
    if(overlay){
      if(lastModel!==model)samplePaths(model);
      trace(paths[0],'#ffcf2e',time);trace(paths[1],'#5bddff',time);
    }
    const damage=min(1,max(0,time/.095));
    car(a,false,damage);car(b,true,damage);
    if(overlay){
      const hot=abs(time)<.19;
      c.lineWidth=max(1.6/scale,.035);
      c.strokeStyle='#ff8055';
      for(const size of [.49,.68]){
        c.globalAlpha=hot?1:.63;
        c.beginPath();c.arc(hit.x,hit.z,max(size,15*size/scale),0,2*PI);c.stroke();
      }
      c.globalAlpha=1;
      if(hot){c.fillStyle='#ff6940';c.beginPath();c.arc(hit.x,hit.z,max(.1,3/scale),0,2*PI);c.fill()}
    }
  }
  return {resize,render,project:(x,z)=>project(x,z)};
}
