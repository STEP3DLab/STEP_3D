import {hit} from './dynamics.js';
function paint(T,size,render){
  const c=document.createElement('canvas');c.width=size;c.height=size;
  render(c.getContext('2d'),size);
  const texture=new T.CanvasTexture(c);texture.colorSpace=T.SRGBColorSpace;
  texture.anisotropy=4;return texture;
}
export function roadway(T,scene,renderer){
  const sky=new T.Color(0xdce5eb);
  scene.background=sky;
  scene.fog=new T.Fog(sky,15,100);
  const ambient=new T.HemisphereLight(0xfffcf8,0xbec9d9,1.53);
  const sun=new T.DirectionalLight(0xfff1de,1.87);sun.position.set(-5,12,8);
  const rim=new T.DirectionalLight(0xd9edff,.66);rim.position.set(6,4,-6);
  scene.add(ambient,sun,rim);
  // A small synthetic panorama for reflections in the bodywork and windows.
  const env=paint(T,256,(g,n)=>{
    const gradient=g.createLinearGradient(0,0,0,n);
    for(const [u,col] of [[0,'#627e92'],[.26,'#a9c5de'],[.45,'#f1f8ff'],[.51,'#fffaf6'],[.54,'#29333d'],[1,'#646875']])gradient.addColorStop(u,col);
    g.fillStyle=gradient;g.fillRect(0,0,n,n);
    for(let i=0;i<36;i++){
      const high=6+Math.sin(i*1.6)*6+i%11;g.fillStyle=['#7b8698','#919ca8','#505e6d','#74818e'][i%4];
      g.fillRect(i*8,n/2-high,7,high+9);
      g.fillStyle='#ced4d9';for(let j=2;j<high;j+=3)g.fillRect(i*8+2,n/2-j,3,1)
    }
  });
  env.mapping=T.EquirectangularReflectionMapping;
  scene.environment=env;scene.environmentIntensity=.58;
  let state=112358;
  const rand=()=>((state=(state*1664525+1013904223)>>>0)/4294967296);
  const asphalt=paint(T,768,(g,n)=>{
    let data=g.getImageData(0,0,n,n);
    for(let i=0,k=0;i<n;i++)for(let j=0;j<n;j++,k+=4){
      const s=(rand()+rand()-1)*31+Math.sin(i*.041)*.9+Math.cos(i*.165)*.6;
      data.data[k]=72+s;data.data[k+1]=80+s;data.data[k+2]=90+s;data.data[k+3]=255;
    }
    g.putImageData(data,0,0);
    for(let j=0;j<620;j++){
      g.fillStyle='rgba(20,30,40,.12)';g.fillRect(rand()*n,rand()*n,1+rand()*2,1.4);
    }
  });
  asphalt.wrapS=asphalt.wrapT=T.RepeatWrapping;asphalt.repeat.set(32,32);
  const plane=new T.Mesh(new T.PlaneGeometry(256,256),new T.MeshBasicMaterial({map:asphalt}));
  plane.rotation.x=-Math.PI/2;scene.add(plane);
  const list=[];
  function rec(x,z,l,w,c=0xdee0dc){list.push([x,z,l,w,c])}
  for(const z of [-15.5,8.5,-1.89,-1.61]){
    rec(-61,z,94,.12);rec(57,z,102,.12);
  }
  for(const z of [-12.25,-8.75,-5.25,1.75,5.25]){
    for(let x=-110;x<110;x+=7) if(x<-15.5||x>7.5)rec(x,z,3,.125,0xd4d8da);
    for(let x=-13.6;x<6;x+=2.1)rec(x,z,1.01,.105,0xc0c6c7);
  }
  for(const x of [-13.75,-10.65,-7.35,-4.13,-3.87,-.67,2.66,5.75]){
    if(x<-13 || x>5 || Math.abs(x+4)<.2){
      rec(x,-63,.12,94)
    }else{
      for(let z=-100;z<100;z+=7)if(z<-17.75)rec(x,z,.13,3);

    }
  }
  for(let x of [-8.25,-3.5,1.25])rec(x,60,.13,96);
  rec(10,-8.75,.39,13.55);rec(-18,3.5,.39,10);
  rec(-1.1,12.5,4.4,.42);rec(-9,-19.5,9.45,.42);
  for(let n=0;n<10;n++){
    rec(-13.1+n*1.93,-17.35,.93,2.5,0xcacfd1);
    rec(-13.1+n*1.93,10.43,.93,2.5,0xcacfd1)
  }
  for(let z=-14.9;z<8.4;z+=1.75){
    rec(-16,z,2.7,.8,0xcacfd1);
  }
  const lines=new T.InstancedMesh(new T.PlaneGeometry(1,1).rotateX(-Math.PI/2),new T.MeshBasicMaterial({color:0xffffff}),list.length);
  const matrix=new T.Matrix4();
  list.forEach(([x,z,l,w,col],i)=>{
    lines.setMatrixAt(i,matrix.makeScale(l,1,w).setPosition(x,.007,z));
    lines.setColorAt(i,new T.Color(col));
  });scene.add(lines);
}
export function shadow(T,car){
  const map=paint(T,256,(g,n)=>{
    for(let i=0;i<3;i++){
      g.filter='blur('+[11,7,2][i]+'px)';g.fillStyle=['#00000055','#000000aa','#00000099'][i];
      const l=[30,38,47][i],w=[53,67,81][i];g.beginPath();g.roundRect(l,w,n-l*2,n-w*2,22);g.fill();
    }
  });
  const s=new T.Mesh(new T.PlaneGeometry(6.6,3.54),new T.MeshBasicMaterial({map,transparent:true,opacity:.87,depthWrite:false}));
  s.position.set(.03,.047,-.045);s.rotation.x=-Math.PI/2;s.renderOrder=3;car.add(s);
}
export function tracks(T,scene) {
  const traces=new T.Group();scene.add(traces);
  const colors=[0xffcf2e,0x5bddff];
  const hot=new T.Mesh(new T.RingGeometry(.51,.56,56),new T.MeshBasicMaterial({color:0xff784d,side:T.DoubleSide,transparent:true,opacity:.95,depthWrite:false}));
  hot.rotation.x=-Math.PI/2;hot.position.set(hit.x,.04,hit.z);hot.renderOrder=2;
  const discs=new T.Group();discs.add(hot);
  const ring=hot.clone();ring.material=hot.material.clone();ring.scale.setScalar(1.33);ring.material.opacity=.52;discs.add(ring);
  traces.add(discs);
  let routes=[];
  function reset(sim){
    for(const p of routes){p.parent?.remove(p);p.geometry.dispose();p.material.dispose()} routes=[];
    for(let id=0;id<2;id++){
      const y=.018+id*.004;
      let vectors=[],lastX,lastZ,travel=0,dist=0;
      for(let j=0;j<=540;j++){
        let time=-sim.pre+j/540*(sim.end+sim.pre);
        let b=sim.sample(time)[id];
        if(j>0){dist=Math.hypot(b.x-lastX,b.z-lastZ);travel+=dist}
        if(j===0||dist>.002)vectors.push([b.x,b.z,time,travel]);
        lastX=b.x;lastZ=b.z;
      }
      for(const type of ['glow','solid','future','arrows']){
        const v=[],times=[];
        let next=1.75;
        function tri(a,b,c){v.push(...a,...b,...c)}
        for(let i=1;i<vectors.length;i++){
          let [x,z,t,s]=vectors[i],[a,b,pt,pd]=vectors[i-1];
          const D=Math.hypot(x-a,z-b);if(D<.00001)continue;
          const vx=(x-a)/D,vz=(z-b)/D;
          if(type==='arrows'){
            if(s>=next){
              const d=.39,h=.24;
              const p=(u,w)=>[x+vx*u-vz*w,y+.009,z+vz*u+vx*w];
              tri(p(d*.6,0),p(-d*.7,h),p(-d*.33,0));tri(p(d*.6,0),p(-d*.7,-h),p(-d*.33,0));next+=3.8;
            }
            continue;
          }
          if(type==='future'&&s%.72>.43)continue;
          const w=type==='glow'?.145:type==='solid'?.062:.046;
          const q=[a-vz*w,y,b+vx*w],r=[a+vz*w,y,b-vx*w],p=[x-vz*w,y,z+vx*w],h=[x+vz*w,y,z-vx*w];
          tri(q,r,p);tri(r,p,h);times.push(t)
        }
        let geo=new T.BufferGeometry();
        geo.setAttribute('position',new T.Float32BufferAttribute(v,3));
        const op={glow:.17,solid:.98,future:.75,arrows:.97}[type];
        let mesh=new T.Mesh(geo,new T.MeshBasicMaterial({color:colors[id],side:T.DoubleSide,transparent:true,opacity:op,depthWrite:false}));
        mesh.renderOrder=type==='glow'?0:1; mesh.material.forceSinglePass=true;
        mesh.userData={times,type};traces.add(mesh);routes.push(mesh);
      }
    }
  }
  function update(time,visible){
    traces.visible=visible;
    if(!visible)return;
    for(let p of routes){
      let {times,type}=p.userData;if(type==='arrows')continue;
      let n=times.findIndex(t=>t>time);
      if(n===-1)n=times.length;
      if(type==='future')p.geometry.setDrawRange(n*6,(times.length-n)*6);
      else p.geometry.setDrawRange(0,6*n)
    }
    discs.visible=time>-.9;
    ring.scale.setScalar(1.33+Math.min(1,Math.max(0,time*4))*.5)
  }
  return {reset,update};
}
