/** Stylised winter street. All static surfaces are batched by material. */
export function surroundings(T,scene){
 let seed=127;
 const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 function texture(w,h,paint){
   const el=document.createElement('canvas');el.width=w;el.height=h;paint(el.getContext('2d'));
   const tex=new T.CanvasTexture(el);tex.colorSpace=T.SRGBColorSpace;
   tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.anisotropy=4;return tex;
 }
 // Projecting windows, recessed balconies and stairwells of a brick tower.
 const facade=texture(768,1536,c=>{
   const rect=(color,x,y,w,h)=>{c.fillStyle=color;c.fillRect(x,y,w,h)};
   rect('#bf9d7d',0,0,768,1536);
   for(let j=0;j<384;j++)for(let i=-1;i<64;i++)
     rect(random()>.55?'#f0d7b533':'#79573f21',12*i+j%2*6,4*j,11,3);
   rect('#544e49',0,0,118,1536);
   rect('#857363',220,0,72,1536);
   rect('#e0bfa1',316,0,6,1536);
   rect('#8c7565',448,0,6,1536);
   rect('#8c7565',692,0,7,1536);
   function windowAt(x,y,w,h,n){
     rect('#594c44',x-3,y-3,w+5,h+6);
     rect('#d9d7c9',x,y,w,h);
     for(let i=0;i<n;i++){
       const grad=c.createLinearGradient(0,y,0,y+h);
       grad.addColorStop(0,'#444a4d');
       grad.addColorStop(1,['#64717a','#7f898d','#a5aba8','#87949c','#63666b'][(random()*5)|0]);
       rect(grad,x+3+i*(w-3)/n,y+3,(w-3)/n-3,h-6);
       if(random()>.74)rect('#e3d7c661',x+3+i*(w-3)/n,y+3,(w-3)/n-3,h-6);
     }
     rect('#e6e3d9',x-2,y+h-1,w+5,4);
   }
   for(let k=0;k<12;k++){
     const y=k*128;
     windowAt(4,y+12,108,68,5);rect('#9b8e80',0,y+82,117,43);rect('#333536',0,y+120,117,6);
     windowAt(140,y+18,51,60,2);
     windowAt(225,y+2,61,119,2);
     rect('#bbb5a8',225,y+30,61,3);rect('#bbb5a8',225,y+91,61,3);
     windowAt(362,y+15,55,61,2);
     windowAt(459,y+15,226,65,8);
     rect('#e3d2c2',455,y+82,235,3);rect('#6f594a',455,y+124,235,4);
     windowAt(710,y+18,46,57,2);
     if(random()>.58){
       rect('#695a52',396,y+87,35,23);rect('#d7d2c7',397,y+83,32,20);
       rect('#a6a59f',400,y+86,17,14);
     }
   }
 });
 const frost=texture(256,256,c=>{
   c.fillStyle='#e7e9e9';c.fillRect(0,0,256,256);
   for(let i=0;i<4200;i++){
      c.fillStyle=i%4?'#adad9f38':'#64584f33';
      c.fillRect(random()*256,random()*256,random()*3,random()*3);
   }
 });
 const group=new T.Group();group.name='Зимний квартал';scene.add(group);
 function batch(map){
   const v=[],uv=[],colors=[],indices=[];
   function quad(a,b,d,e,color,u=0,v0=0,u1=1,v1=1){
     const n=v.length/3, col=new T.Color(color);
     for(const pt of [a,b,d,e]){v.push(...pt);colors.push(col.r,col.g,col.b)}
     uv.push(u,v0,u1,v0,u1,v1,u,v1);
     indices.push(n,n+1,n+2,n,n+2,n+3);
   }
   function done(){
     const g=new T.BufferGeometry();
     for(const [name,arr,size] of [['position',v,3],['uv',uv,2],['color',colors,3]])
       g.setAttribute(name,new T.Float32BufferAttribute(arr,size));
     g.setIndex(indices);g.computeVertexNormals();
     group.add(new T.Mesh(g,new T.MeshLambertMaterial({map,vertexColors:true,side:T.DoubleSide})));
   }
   return {quad,done};
 }
 let solid=batch(null), wall=batch(facade), snow=batch(frost);
 function box(x,y,z,w,h,d,c){
    const l=x-w/2,r=x+w/2,b=y-h/2,t=y+h/2,p=z+d/2,q=z-d/2;
    solid.quad([l,b,p],[r,b,p],[r,t,p],[l,t,p],c);
    solid.quad([r,b,q],[l,b,q],[l,t,q],[r,t,q],c);
    solid.quad([l,b,q],[l,b,p],[l,t,p],[l,t,q],c);
    solid.quad([r,b,p],[r,b,q],[r,t,q],[r,t,p],c);
    solid.quad([l,t,p],[r,t,p],[r,t,q],[l,t,q],c);
    solid.quad([l,b,q],[r,b,q],[r,b,p],[l,b,p],c);
 }
 function strip(x,x2,z,z2,y,y2,c,tex=false){
    (tex?snow:solid).quad([x,y,z],[x2,y,z],[x2,y2,z2],[x,y2,z2],c,0,0,(x2-x)/5,(z-z2)/5);
 }
 function tower(x,z,n,h,col,band,dir=1){
    const depth=16;
    box(x+n*8,h/2,z-dir*depth/2,16*n,h,depth,'#ad947d');
    box(x+n*8,h+.1,z-dir*depth/2,16*n+.24,.25,depth+.2,'#edeff0');
    // Main facades are folded rather than flat.
    const bays=[[0,.05],[118,.05],[119,.92],[201,.92],[216,.40],[295,.40],[310,1.34],[342,1.34],[343,.69],[451,.69],[490,1.56],[657,1.56],[698,.69],[768,.69]];
    for(let i=0;i<n;i++){
      let ax=x+i*16;
      for(let f=1;f<bays.length;f++){
        let [a,b]=bays[f-1],[u,v]=bays[f];
        const p=ax+a/48,q=ax+u/48,s=z+dir*b,t=z+dir*v;
        wall.quad([p,4,s],[q,4,t],[q,h,t],[p,h,s],col,a/768,0,u/768,1);
        solid.quad([p,h,s],[q,h,t],[q,h,z],[p,h,z],'#f4f4f2');
      }
      box(ax+8,2,z+.02*dir,16,4,.28,'#85796d');
      for(let j=0;j<7;j++){
        box(ax+1.6+j*2.14,1.96,z+.19*dir,1.95,2.68,.16,'#505a60');
        box(ax+1.6+j*2.14,2.7,z+.32*dir,2,.07,.16,'#b9b6b0');
      }
      box(ax+8,3.8,z+.87*dir,16,.68,2,band);
      box(ax+8,4.18,z+.84*dir,16,.08,2.14,'#f3f5f5');
      if(i%2===0)box(ax+6,h+.65,z-8*dir,4,1.15,5,'#938c85');
    }
    for(const xx of [x-.04,x+n*16+.04]){
       wall.quad([xx,4,z],[xx,4,z-dir*16],[xx,h,z-dir*16],[xx,h,z],col,0,0,1,1);
    }
 }
 for(const sx of [-1,1])for(const sz of [-1,1]){
    const x=sz===1?(sx===1?1.5:-8.5):(sx===1?6:-14),z=sz===1?8.75:-15.75;
    const xf=115*sx,zf=115*sz;
    // Curbs, pedestrian pavement, a gently sloped snow bank and a service lane.
    box((x+xf)*.5,.075,z+sz*.105,Math.abs(xf-x),.15,.21,'#959493');
    box(x+sx*.105,.075,(z+zf)*.5,.21,.15,Math.abs(zf-z),'#959493');
    const u=x+sx*.2,v=z+sz*.2;
    strip(u,xf,v,z+sz*3.35,.143,.143,'#dcdfdf',true);
    strip(u,xf,z+sz*3.35,z+sz*5.7,.143,.62,'#f9fcff',true);
    strip(u,xf,z+sz*5.7,z+sz*10.8,.62,.27,'#f2f6f7',true);
    strip(u,xf,z+sz*10.8,z+sz*15,.15,.15,'#73787b');
    strip(u,xf,z+sz*15,zf,.22,.22,'#f0f3f5',true);
    const edge=x+sx*2.8;
    strip(u,edge,z+sz*3.35,zf,.14,.14,'#d7dcde',true);
    solid.quad([u,.14,z+sz*3.35],[u,.62,z+sz*5.7],[u,.27,z+sz*10.8],[u,.14,z+sz*10.8],'#cbd1d7');
    box((x+xf)/2,.23,z+sz*10.8,Math.abs(xf-x),.1,.2,'#a4a7a5');
    for(let i=0;i<115;i++){
       const a=x+sx*(.45+random()*70);
       box(a,.15,z+sz*(.24+random()*.35),.15+1.1*random(),.012+random()*.085,.15+random()*.19,'#e1e4e6');
    }
 }
 const ground=solid;
 for(let side of [-1,1]){
   const start=group.children.length;
   solid=batch(null);wall=batch(facade);
   if(side<0){
     tower(9,-35,5,39.6,'#fff9f4','#586367');
     tower(-81,-33,4,36.8,'#f5f7f9','#9b4c42');
   }else{
     tower(-82,34,4,29,'#e5e2dc','#747e81',-1);
     tower(10,38,5,33,'#f9f2e9','#747e81',-1);
   }
   wall.done();solid.done();
   group.children.slice(start).forEach(obj=>obj.userData.blockSide=side);
 }
 solid=ground;
 box(-26,2.14,-29,19,4.3,6.8,'#9b8872');
 box(-26,4.3,-29,19.5,1.4,7.3,'#377459');
 box(-26,5.05,-29,19.58,.13,7.42,'#e3eaef');
 for(let i=0;i<7;i++)box(-34+i*2.5,1.95,-25.5,2.3,2.7,.15,'#505c5e');
 // Compact tapered prisms for trunks, branches and lamp brackets.
 const colSteel='#69737a';
 function stem(a,b,r,s,color,n=5){
    const d=new T.Vector3(...b).sub(new T.Vector3(...a)).normalize();
    const u=new T.Vector3(1,0,0);
    if(Math.abs(d.x)>.95)u.set(0,0,1);
    u.cross(d).normalize();
    const v=new T.Vector3().crossVectors(d,u);let p,q;
    for(let i=0;i<=n;i++){
       const ang=i*2*Math.PI/n;
       const dir=u.clone().multiplyScalar(Math.cos(ang)).addScaledVector(v,Math.sin(ang));
       const e=new T.Vector3(...a).addScaledVector(dir,r).toArray(),f=new T.Vector3(...b).addScaledVector(dir,s).toArray();
       if(i)solid.quad(p,e,f,q,color);p=e;q=f;
    }
 }
 function tree(x,z){
    let h=2+random()*1.35;
    const trunk=[x+random()*.27,h,z+random()*.22];
    const bark=random()>.6?'#615650':'#544e4c';
    stem([x,.18,z],trunk,.161,.126,bark,7);
    function branch(origin,ang,slope,len,level){
      let end=[origin[0]+Math.cos(ang)*slope*len,origin[1]+len,origin[2]+Math.sin(ang)*slope*len];
      stem(origin,end,[.019,.034,.064,.10][level],[.008,.021,.039,.068][level],bark,level>1?5:3);
      if(!level)return;
      for(let k=0;k<(level===1?3:2);k++){
        const a=ang+(k?1:-1)*random()*1.8;
        branch(end,a,random()*.78+.12,len*(.53+random()*.29),level-1);
      }
    }
    for(let k=0;k<5;k++)branch(trunk,k*1.257+random(),k?random()*.56+.24:.07,1.36+random()*1.4,3);
 }
 for(let i=-8;i<=8;i++){
   let x=i*7.65+random()*2;
   if(x>7||x<-15)tree(x,-22-random()*2.5);
 }
 function lamp(x,z,sign){
    stem([x,.05,z],[x,8.35,z],.104,.061,colSteel,8);
    stem([x,.08,z],[x,.79,z],.20,.136,'#838885',8);
    stem([x,8.35,z],[x,8.9,z+.5*sign],.067,.06,colSteel);
    stem([x,8.9,z+.5*sign],[x,9.21,z+2.25*sign],.061,.043,colSteel);
    box(x,9.21,z+sign*2.48,.33,.15,.90,'#555f67');
    box(x,9.12,z+sign*2.48,.29,.035,.86,'#e7e8e4');
 }
 for(const x of [-43,-17,13,39,65])lamp(x,-16.37,1);
 // Neutral, unlit signals. Photographs cannot establish the phase at contact.
 for(const x of [-14.45,6.45]){
    const z=-16.25;
    stem([x,0,z],[x,5.65,z],.102,.073,colSteel,8);
    stem([x,4.56,z],[x,5.95,z+2.1],.062,.056,colSteel);
    stem([x,5.65,z],[x,6.16,z+3.46],.076,.052,colSteel);
    box(x,6.05,z+3.54,.29,1.36,.48,'#292f34');
    for(let k=-1;k<=1;k++){
       const y=6.05+k*.407;
       stem([x-.17,y,z+3.54],[x+.17,y,z+3.54],.15,.15,'#454e56',10);
       box(x,y+.13,z+3.54,.47,.045,.30,'#313b40');
    }
 }
 snow.done();solid.done();
 return group;
}
