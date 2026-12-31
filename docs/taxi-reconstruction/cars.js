// Procedural sedan models. Coordinates in metres, nose +X, passenger side +Z.
export function makeCar(T, yellow) {
  const car = new T.Group(), wheels=[], layers = {}, morph = [], scars=[];
  const paint=yellow?0xffb300:0xf0f3f5, gold=0xffb300, black=0x141920, dark=0x272d32, chrome=0xb3bcc3, glass=0x2d4556, red=0xce1a31, white=0xedf6fc;
  const {abs,sin,cos,sqrt,PI,exp,min,max,pow}=Math;
  const mix=(a,b,t)=>a+(b-a)*t, clamp=t=>min(1,max(0,t)), gauss=t=>exp(-t*t);
  function curve(knots,t){
    let i=0;
    while(i<knots.length-2&&t>knots[i+1][0])i++;
    const [x,a]=knots[i], [z,b]=knots[i+1], [x0,a0]=knots[max(i-1,0)], [z1,b1]=knots[min(i+2,knots.length-1)];
    const f=clamp((t-x)/(z-x));
    return mix(a,b,f*f*(3-2*f)) + f*(1-f)*(z-x)*((1-f)*(b-a0)/(z-x0)-f*(b1-a)/(z1-x));
  }
  const C=new T.Color();
  function patch(mat,color,nu,nv,fn){
    const l=layers[mat]??={pos:[],col:[],tri:[]}, k=l.pos.length/3, w=nu+1;
    C.setHex(color);
    for(let j=0;j<=nv;j++)for(let i=0;i<=nu;i++){
      const point=fn(i/nu,j/nv,i,j), h=point[1];
      l.pos.push(...point);
      const f=mat==='glass'?(.53+.78*clamp((h-.94)*2.5)+.113*sin(h*28+point[0]*2)):1;
      l.col.push(C.r*f,C.g*f,C.b*f);
      if(i&&j){const q=k+j*w+i;l.tri.push(q-w-1,q-w,q,q-w-1,q,q-1)}
    }
  }
  function rect(mat,col,x,y,z,w,h,d){
    const a=[x,y,z],s=[w,h,d];
    for(let k=0;k<3;k++)for(let r of [0,1])patch(mat,col,1,1,(u,v)=>a.map((p,i)=>p+s[i]*([r,u,v][(i+3-k)%3]-.5)));
  }
  function oval(mat,col,x,y,z,w,h,d){
    patch(mat,col,12,7,(u,v)=>[x+w*cos(2*PI*u)*sin(v*PI),y+h*cos(v*PI),z+d*sin(2*PI*u)*sin(v*PI)]);
  }
  function stripe(mat,col,fn,path,width,n=4){
    for(let i=1;i<path.length;i++){
      const [x,y]=path[i-1],[a,b]=path[i],r=width/Math.hypot(a-x,b-y);
      patch(mat,col,n,1,(u,v)=>fn(mix(x,a,u)+(v-.5)*r*(y-b),mix(y,b,u)+(v-.5)*r*(a-x)));
    }
  }
  function badge(mat,col,fn,x1,x2,y1,y2,steps=4){
    patch(mat,col,steps,2,(u,v)=>fn(mix(x1,x2,u),mix(y1,y2,v)));
  }
  function checks(fn,x,y,size,cols){
    for(let i=0;i<cols;i++)for(let j=0;j<2;j++)if(!((i+j)%2))badge('trim',black,fn,x+i*size,x+(i+1)*size,y+j*size,y+(j+1)*size,1);
  }
  const top=x=>curve([[-2.35,.90],[-2.14,.984],[-1.52,1.008],[-.65,.986],[.8,.938],[1.6,.91],[2,.855],[2.35,.769]],x);
  const waist=y=>curve([[.15,.84],[.216,.883],[.28,.897],[.35,.892],[.425,.904],[.66,.92],[.76,.913],[.795,.907],[.83,.916],[.925,.877],[1,.85]],y);
  const capZ=x=>.67+.25*sqrt(max(0,1-pow(max(0,abs(x)-2.10)/.25,2)));
  const sideZ=(x,y)=>waist(y)+capZ(x)-.92;
  const shift=(x,y)=>Math.sign(x)*clamp((abs(x)-1.9)/.3)*curve([[.15,-.086],[.25,-.03],[.46,0],[.57,-.006],[.72,-.03],[.84,-.062],[1,-.085]],y);
  const side=(s,o=0)=>(x,y)=>[x+shift(x,y),y,s*(sideZ(x,y)+o)];
  const end=(s,o=0)=>(z,y)=>{
    let a=max(0,abs(z)-waist(y)+.25),x=s*(2.10+sqrt(max(0,.0625-a*a)));
    return [x+shift(x,y)+s*o,y,z];
  };
  const lipY=x=>.323+sqrt(max(0,.375**2-(abs(x)-1.44)**2));
  const bottom=x=>abs(abs(x)-1.44)<=.375001?lipY(x):.157;
  const xs=[-2.35,-2.348,-2.337,-2.314,-2.277,-2.235,-2.18,-2.1,-2,-1.92,-1.85,-1.818];
  for(let i=0;i<=25;i++)xs.push(-1.44-.375*cos(PI*i/25));
  xs.push(-1.062,-1.03,-.986);
  for(let i=11;i>0;i--)xs.push(-i*.081);
  xs.push(0,...xs.slice().reverse().map(x=>-x));
  const band=[.157,.205,.226,.261,.31,.355,.393,.451,.49,.535,.57,.60,.642,.693,.73,.756,.78,.797,.813,.832,.855,.89,.932,.96,1.02];
  for(let s of [-1,1]){
    patch('paint',paint,xs.length-1,band.length-1,(u,v,i,j)=>{
      const x=xs[i];return side(s)(x,max(bottom(x),min(top(x),band[j])));
    });
    patch('trim',black,xs.length-1,1,(u,v,i)=>{
      const x=xs[i], y=bottom(x);return side(s,-v*.295)(x,y);
    });
    patch('paint',paint,14,band.length-1,(u,v,i,j)=>{
      const y=min(band[j],top(s*2.35));return end(s)((u*2-1)*(waist(y)-.25),y);
    });
    for(let t of [-1,1]){
      patch('paint',paint,26,4,(u,v)=>{
        const x=1.44*t+(.375+.058*v)*cos(u*PI),y=.323+(.375+.058*v)*sin(u*PI);
        return side(s,.014*(1-v)+.002)(x,y);
      });
      patch('trim',black,26,1,(u,v)=>side(s,.014)(1.44*t+(.372+.005*v)*cos(u*PI),.323+(.372+.005*v)*sin(u*PI)));
    }
    badge('trim',black,side(s,.003),-1.045,1.045,.158,.207,22);
    badge('metal',chrome,side(s,.005),-1.035,1.035,.206,.219,22);
  }
  const deck=(x,t,h=0)=>{
    const y=top(x), z=sideZ(x,y),f=1-abs(t);
    return [x+shift(x,y),y+(.042*(1-t*t)+.012*gauss((f-.18)*22))*clamp((2.35-abs(x))/.28)+h,t*z];
  };
  patch('paint',paint,xs.length-1,16,(u,v,i)=>deck(xs[i],2*v-1));
  rect('trim',black,0,.202,0,4.34,.10,1.34);
  // Upper body, frameless window surfaces and thin brightwork.
  const profile=yellow?[[-1.84,.981],[-1.58,1.08],[-1.03,1.355],[-.793,1.423],[-.51,1.447],[.026,1.434],[.283,1.38],[.774,1.142],[1.21,.917]]:[[-2.044,.951],[-1.71,1.031],[-1.066,1.31],[-.68,1.408],[-.31,1.43],[.128,1.402],[.321,1.343],[.777,1.132],[1.208,.916]];
  const roof=x=>curve(profile,x);
  const windowZ=(x,y)=>.811-.38*(y-.948)-.03*pow(x/1.76,2);
  const upper=(x,t,h=0)=>[x,roof(x)+.066*(1-t*t)+h,t*windowZ(x,roof(x))];
  const cabin=(s,o=0)=>(x,y)=>[x,y,s*(windowZ(x,y)+o)];
  const upperStart=profile[0][0];
  patch('paint',paint,46,10,(u,v)=>upper(mix(upperStart,1.21,u),v*2-1));
  for(let s of [-1,1]){
    patch('paint',paint,50,4,(u,v)=>{
      const x=mix(upperStart,1.21,u);
      return cabin(s)(x,mix(min(roof(x),top(x)-.034),roof(x),v));
    });
    const pane=(u,v,o)=>{
      let x=mix(mix(-1.417,-.844,v),mix(.971,.265,v),u);
      return cabin(s,o)(x,mix(top(x)+.024,roof(x)-.044,v));
    };
    patch('glass',glass,32,4,(u,v)=>pane(u,v,.007));
    for(let edge of [0,1]){
      for(let [c,f,o] of [[black,.087,.011],[chrome,.034,.014]]){
        patch('metal',c,38,1,(u,v)=>pane(u,mix(edge,1-edge,v*f),o));
        patch('trim',black,1,10,(u,v)=>pane(mix(edge,1-edge,u*.029),v,.012));
      }
    }
    for(let [x0,x1,w] of [[-.26,-.335,.14],[-1.08,-.916,.034],[.723,.739,.038]]){
      const frac=x0<-.9?.545:x0>0?.36:1;
      patch('trim',black,2,12,(u,v)=>{
        const f=v*frac, x=mix(x0,x1,f)+(u-.5)*w;
        return cabin(s,.015)(x,mix(top(x)+.027,roof(x)-.052,f));
      });
    }
    // Scripted taxi paint pattern, kept anonymous.
    const S=side(s,.008), door=side(s,.013);
    if(!yellow){
      patch('paint',gold,34,4,(u,v)=>{let x=mix(-1.36,2.035,u);return S(x,top(x)-.008-v*.139)});
      patch('trim',black,16,6,(u,v)=>door(mix(-.927+.29*v,-.207-.435*v,u),.222+.575*v));
      patch('paint',gold,18,6,(u,v)=>S(mix(-.953+.088*v,-.35-.515*v,u),.882-.546*v));
      badge('trim',black,S,-.95,1.01,.22,.262,21);
      checks(door,.528,.61,.047,5);checks(door,-1.794,.796,.038,5);
    }else{
      checks(door,-1.624,.789,.045,5);checks(door,1.467,.745,.042,5);
    }
    for(let path of [[[-1.309,.982],[-1.22,.727],[-1.032,.412],[-.969,.22]],[[-.262,.96],[-.242,.742],[-.237,.407],[-.223,.22]],[[.967,.932],[.968,.697],[.979,.408],[.943,.22]]]){
      stripe('trim',0x584c3c,side(s,.01),path,.009,6);
    }
    for(let x of [-1.019,-.079]){
      const y=top(x)-.144;
      oval('trim',yellow?0x996117:0x626568,x,y,s*(sideZ(x,y)+.003),.115,.032,.008);
      oval('metal',chrome,x,y+.012,s*(sideZ(x,y)+.009),.099,.02,.016);
    }
    rect('trim',dark,.828,1.006,s*.837,.112,.041,.19);
    oval('trim',black,.801,1.053,s*.94,.088,.062,.117);
    oval('paint',yellow?0xe93931:paint,.807,1.078,s*.94,.09,.049,.118);
    oval('metal',0x718999,.743,1.055,s*.942,.025,.048,.095);
  }
  for(let rear of [0,1]){
    const windshield=(u,v,o=0)=>{
      const t=(2*v-1);
      const x=rear?mix(yellow?-1.579:-1.664,-.786,u)+(.082-.039*u)*t*t:mix(.257,1.035,u)-(.041+.044*u)*t*t;
      return upper(x,t*(.94+.026*u),o);
    };
    patch('trim',black,18,16,(u,v)=>windshield(u,v,.006));
    patch('glass',rear?0x233440:glass,18,16,(u,v)=>windshield(.033+.921*u,.016+.968*v,.012));
    for(const s of [-1,1])patch('trim',dark,16,1,(u,v)=>deck(mix(rear?-2.25:1.034,rear?-1.66:2.307,u),s*(.746+.01*v),.004));
  }
  // Taxi light bar and antenna.
  const lampX=-.622,lampY=roof(lampX)+.064;
  rect('trim',dark,lampX,lampY+.008,0,.213,.043,.402);
  patch('amber',0xff890e,24,4,(u,v)=>[lampX+(.126-.051*v)*Math.sign(cos(u*2*PI))*pow(abs(cos(u*2*PI)),.5),lampY+.022+.1*v,(.218-.053*v)*Math.sign(sin(u*2*PI))*pow(abs(sin(u*2*PI)),.5)]);
  oval('amber',0xff9414,lampX,lampY+.122,0,.078,.01,.163);
  for(const s of [-1,1])checks((x,y)=>[lampX+s*(.13-(y-lampY-.022)*.51),y,x],-.104,lampY+.046,.026,8);
  oval('paint',paint,-.398,roof(-.398)+.064,0,.069,.043,.027);
  // Grilles, lower valances, inset plate panels and lamps.
  const fascia=(s,o=.01)=>(z,y)=>end(s,o)(z,y);
  const nose=fascia(1), tail=fascia(-1);
  patch('trim',black,30,7,(u,v)=>nose((u*2-1)*(yellow?.433+.076*v:.63-.143*v),.304+v*(yellow?.162:.395)));
  if(yellow){
    patch('metal',chrome,28,5,(u,v)=>nose((u*2-1)*(.411+.062*v),.565+.168*v));
    patch('trim',black,28,5,(u,v)=>fascia(1,.018)((u*2-1)*(.396+.059*v),.58+.14*v));
  }
  for(let i=0;i<5;i++){
    const y=yellow?.325+i*.028:.351+i*.069;
    const w=yellow?.429+i*.012:.59-i*.028;
    badge('trim',0x444b50,fascia(1,.021),-w,w,y,y+.009,18);
  }
  badge('trim',black,nose,-.672,.672,.166,.224,22);
  badge('trim',black,tail,-.753,.753,.175,.273,20);
  badge('metal',chrome,tail,-.676,.676,.292,.308,26);
  for(let s of [-1,1]){
    const face=fascia(s,.028);
    const y=s===1?.49:.556;
    badge('trim',dark,face,-.27,.27,y-.067,y+.067,18);
    badge('metal',0xd1d7dc,fascia(s,.034),-.258,.258,y-.054,y+.054,18);
    for(let d of [-1,1]){
      const head=s===1;
      const lens=(u,v,o)=>{
        let z=mix(head?.435:.335,.873,u)*d;
        let y=(head?.594:.706)+u*(head?.092:.062)+v*(head?.129:.15)*(1-.34*u);
        y+=.043*pow(u,7)*(1-v);
        let x;
        // Follow the bumper around its curved shoulder.
        let q=end(s)(z,y);
        if(u>.62){
          x=min(abs(q[0]),mix(abs(end(s)(d*(head?.706:.665),y)[0]),(head?1.881:1.754)+.127*(1-v),pow((u-.62)/.38,1.8)));
          let a=x+abs(shift(s*x,y));
          z=d*sideZ(min(2.35,a),y);
        } else x=abs(q[0]);
        return [s*(x+o*(1-pow(u,4))),y,z+d*o*u];
      };
      patch('trim',black,25,5,(u,v)=>lens(u,v,.011));
      patch(head?'lamp':'rear',head?0xb7d2e0:red,25,5,(u,v)=>lens(.038+.939*u,.102+.78*v,.017));
      patch(head?'lamp':'rear',head?white:0xff3941,25,2,(u,v)=>lens(.025+.93*u,.121+.149*v+.35*pow(u,4),.026));
      if(head){
        patch('trim',black,14,4,(u,v)=>nose(d*(.608+.167*u-.029*v),.27+.208*v));
        badge('lamp',white,fascia(1,.019),d*.667,d*.755,.329,.381);
      }else{
        badge('rear',red,tail,d*.523,d*.76,.37,.398);
        oval('metal',chrome,-2.323,.222,d*.589,.024,.044,.098);
        oval('trim',black,-2.333,.222,d*.589,.016,.034,.084);
      }
    }
  }
  if(!yellow)badge('rear',red,tail,-.498,.498,.825,.858,28);
  else badge('metal',chrome,tail,-.51,.51,.725,.741,26);
  // Dynamic deformation at the two observed damaged areas.
  function deform(x,y,z){
    if(yellow){
      if(z<.695||x>1.07||x< -1.14||y>1.01)return [x,y,z];
      const p=clamp((z-.695)/.16)*gauss((x+.411)/.578)*gauss((y-.482)/.262);
      const crease=.075*gauss((y-.345-.1*x)/.044)+.058*gauss((y-.593-.157*x)/.048)+.038*sin(x*18+11*y);
      return [x-.048*p,y+.04*p*sin(x*11+y*14),z-p*(.191+crease)];
    }
    const p=clamp((x-1.773)/.59),r=clamp((x-1.8)/.34)*gauss((y-.805)/.127);
    const h=.162+.204*gauss((z+.38)/.52)+.052*gauss((z+.389)/.085)+.044*gauss((y-.54)/.12);
    const fold=max(0,1-abs(z+.39)/.51)*.12+max(0,1-abs(z-.41)/.22)*.038+.038*max(0,1-abs(x-2.013)/.095);
    const snag=clamp((-z-.3)/.34)*clamp((x-1.865)/.26)*clamp((.69-y)/.17);
    const torn=p*clamp((z-.227)/.481)*clamp((.69-y)/.27);
    return [x-p*h+.042*torn-.083*snag,max(.038,y+r*(.052+fold)-.096*torn-.079*snag+.036*p*gauss((z+.451)/.27)),z*(1+.023*p)+.047*torn];
  }
  if(yellow){
    for(let i=0;i<23;i++){
      const a=-.319+.327*sin(i*3.67), w=.15+.386*(.5+.5*cos(i*4.29));
      const h=.293+.289*(.5+.5*cos(i*7.83));
      patch('scar',i%3===0?0x4c3e30:i%4===0?0xffdda2:0x80561d,20,1,(u,v)=>{
        const x=a+(2*u-1)*w;
        return side(1,.02)(x,h+.107*x+.027*cos(x*8+i)+.009*sin(i+x*33)+.026*v*sin(PI*u));
      });
    }
  }else{
    patch('scar',black,34,2,(u,v)=>fascia(1,.035)(u*1.55-.775,.693+.011*sin(25*u)+.069*v));
    patch('scar',dark,12,4,(u,v)=>fascia(1,.045)(-.749+.292*u,.576+.121*v-.069*(1-u)));
    patch('scar',black,12,4,(u,v)=>deck(mix(1.877,2.24,u),-.799+.231*u*v,.021));
    for(let i=0;i<5;i++){
      patch('scar',0x353a3e,22,1,(u,v)=>deck(2.255-.397*u,-.479+.032*i+.004*v+.032*cos(u*3.1+i),.014));
    }
    patch('scar',black,26,2,(u,v)=>deck(mix(1.38,2.214,u),.792+.051*v,.021));
    for(let i=0;i<14;i++){
      const z0=.488*sin(i*12.98);
      patch('scar',i%2?dark:0x616873,15,1,(u,v)=>fascia(1,.049)(z0+u*.318-.16,.267+.028*i+.026*sin(3*u+i)+.018*v*sin(PI*u)));
    }
    patch('scar',paint,20,5,(u,v)=>[1.889+u*.424-.118*(1-u)*v,.521-.079*u-.248*v,.846+.128*u+.052*v]);
  }
  // Wheel geometry is shared by all four wheels.
  const radius=.332;
  const ring=(col,a,b,r0,r1)=>patch('wheel',col,36,1,(u,v)=>[mix(r0,r1,v)*cos(PI*2*u),mix(r0,r1,v)*sin(2*PI*u),mix(a,b,v)]);
  ring(black,-.117,.088,.323,.323);
  ring(0x1b1e23,-.091,.084,radius,radius);
  ring(dark,.084,.104,radius,.307);
  ring(0x23262b,.104,.112,.307,.248);
  ring(black,.112,.104,.248,.232);
  ring(0xa6acb2,.107,.116,.232,.218);
  ring(0x38414a,.116,.09,.218,.204);
  ring(black,.089,.089,.218,0);
  ring(0x596068,.093,.093,.181,.074);
  ring(0x22282f,.098,.12,.08,.063);
  ring(0x535960,.12,.12,.063,0);
  ring(chrome,.123,.123,.034,.025);
  for(let i=0;i<5;i++){
    const angle=i*2*PI/5;
    for(let k of [-1,1]){
      const spoke=(u,v,z)=>{
        const a=angle+k*(.09+.184*u)+(v-.5)*(.441-.325*u);
        const r=.055+.165*u;
        return [r*cos(a),r*sin(a),z+.009*sin(u*PI)];
      };
      patch('wheel',dark,6,2,(u,v)=>spoke(u,v,.111));
      patch('wheel',yellow?0x7e8890:0xb0b9c3,6,1,(u,v)=>spoke(u,.43*v,.116));
    }
    patch('wheel',chrome,7,1,(u,v)=>[.048*cos(angle)+.006*cos(2*PI*u)*v,.048*sin(angle)+.006*sin(2*PI*u)*v,.124]);
  }
  const specs={
    paint:[.29,.21],glass:[.14,.28],trim:[.54,.06],metal:[.26,.55],
    rear:[.24,.15,0x64010c],lamp:[.18,.19,0x344656],amber:[.25,.04,0x652500],
    scar:[.69,.06],wheel:[.42,.19]
  };
  for(const [name,l] of Object.entries(layers)){
    const g=new T.BufferGeometry();
    if(name!=='wheel')for(let i=0;i<l.pos.length;i+=3){
      const x=l.pos[i], z=l.pos[i+2];
      l.pos[i]-=Math.sign(x)*clamp((abs(x)-1.96)/.36)*(x>0?.03478136:.03439155);
      l.pos[i+2]=z*.977729;
    }
    g.setAttribute('position',new T.Float32BufferAttribute(l.pos,3));
    g.setAttribute('color',new T.Float32BufferAttribute(l.col,3));g.setIndex(l.tri);
    g.computeVertexNormals();
    const [roughness,metalness,emissive=0]=specs[name];
    const mat=new T.MeshStandardMaterial({roughness,metalness,emissive,side:T.DoubleSide,vertexColors:true});
    const mesh=new T.Mesh(g,mat);mesh.name=name;
    if(name==='wheel'){
      for(const s of [-1,1])for(const x of [-1.44,1.44]){
        const w=mesh.clone(); w.position.set(x,radius,s*.791);w.rotation.y=s===1?0:PI;
        car.add(w);wheels.push(w);
      }
      continue;
    }
    const d=[];
    let changed=false;
    for(let i=0;i<l.pos.length;i+=3){
      const p=deform(l.pos[i],l.pos[i+1],l.pos[i+2]);
      if(p[0]!==l.pos[i]||p[1]!==l.pos[i+1]||p[2]!==l.pos[i+2])changed=true;
      d.push(...p);
    }
    if(changed){
      const target=new T.BufferGeometry();
      target.setAttribute('position',new T.Float32BufferAttribute(d,3));target.setIndex(g.index);target.computeVertexNormals();
      g.morphAttributes.position=[target.attributes.position];
      g.morphAttributes.normal=[target.attributes.normal];
      mesh.updateMorphTargets();morph.push(mesh);
    }
    if(name==='scar')scars.push(mesh);
    car.add(mesh);
  }
  car.userData.setDamage=f=>{
    for(const mesh of morph)mesh.morphTargetInfluences[0]=clamp(f);
    for(const mesh of scars)mesh.visible=f>.32;
  };
  car.userData.roll=m=>{for(const w of wheels)w.rotation.z=-Math.sign(w.position.z)*m/radius};
  car.userData.setDamage(0);
  return car;
}
