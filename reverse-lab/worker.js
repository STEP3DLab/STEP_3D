const MAX_BYTES=64*1024*1024,MAX_POINTS=2_000_000,MAX_TRI=100_000,MAX_PAIRS=10_000_000;
const dec=new TextDecoder('utf-8',{fatal:true});
const TYPES={char:[1,'getInt8',-128,127],int8:[1,'getInt8',-128,127],uchar:[1,'getUint8',0,255],uint8:[1,'getUint8',0,255],short:[2,'getInt16',-32768,32767],int16:[2,'getInt16',-32768,32767],ushort:[2,'getUint16',0,65535],uint16:[2,'getUint16',0,65535],int:[4,'getInt32',-2147483648,2147483647],int32:[4,'getInt32',-2147483648,2147483647],uint:[4,'getUint32',0,4294967295],uint32:[4,'getUint32',0,4294967295],float:[4,'getFloat32'],float32:[4,'getFloat32'],double:[8,'getFloat64'],float64:[8,'getFloat64']};
const fail=m=>{throw Error(m)};
const number=s=>{if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s))fail('Некорректное число');let v=Number(s);if(!Number.isFinite(v))fail('Некорректное число');return v};
const coord=x=>{if(!Number.isFinite(x)||Math.abs(x)>1e12)fail('Координаты вне допустимого диапазона');return x};
function checkBuffer(buf){if(!(buf instanceof ArrayBuffer)||buf.byteLength>MAX_BYTES||buf.byteLength===0)fail('Размер файла должен быть от 1 байта до 64 МБ')}
function lines(s){return s.replace(/\r\n/g,'\n').split('\n')}
function parseScan(buf,name){
 checkBuffer(buf);if(/\.csv$/i.test(name)){let raw=lines(dec.decode(buf));if(raw.at(-1)==='')raw.pop();let headers=raw.shift().split(',').map(s=>s.trim().toLowerCase());if(new Set(headers).size!==headers.length)fail('Дублированные колонки CSV');let idx=['x','y','z'].map(k=>headers.indexOf(k));if(idx.includes(-1)||!raw.length||raw.length>MAX_POINTS)fail('CSV: требуются x,y,z, до 2 млн строк');let out=new Float64Array(raw.length*3);raw.forEach((s,i)=>{let a=s.split(',');if(a.length!==headers.length)fail('Неверное число колонок CSV');idx.forEach((j,k)=>out[3*i+k]=coord(number(a[j].trim())))});return out;}
 if(!/\.ply$/i.test(name))fail('Поддерживаются PLY и CSV');let b=new Uint8Array(buf),end=0,hs=[];while(end<Math.min(b.length,65536)){let j=b.indexOf(10,end);if(j<0||j>65535)break;let l=dec.decode(b.subarray(end,j)).replace(/\r$/,'');hs.push(l);end=j+1;if(l==='end_header')break;}if(hs[0]!=='ply'||hs.at(-1)!=='end_header')fail('Некорректный заголовок PLY');
 let fmt=null,n=null,props=[],vertex=false;for(let l of hs.slice(1,-1)){let t=l.trim().split(/\s+/);if(t[0]==='comment'||t[0]==='obj_info')continue;if(t[0]==='format'){if(fmt||t.length!==3||t[2]!=='1.0'||!['ascii','binary_little_endian','binary_big_endian'].includes(t[1]))fail('Неизвестный формат PLY');fmt=t[1]}else if(t[0]==='element'){if(t[1]!=='vertex'||n!==null||!/^\d+$/.test(t[2]))fail('PLY должен содержать только вершины');n=Number(t[2]);vertex=true;}else if(t[0]==='property'){if(!vertex||t.length!==3||!Object.hasOwn(TYPES,t[1])||props.some(p=>p.name===t[2])||props.length>=32)fail('Некорректные свойства PLY');props.push({type:t[1],name:t[2]});}else fail('Неподдерживаемый заголовок PLY');}
 if(!fmt||!n||n>MAX_POINTS)fail('PLY: до 2 млн точек');let idx=['x','y','z'].map(k=>props.findIndex(p=>p.name===k));if(idx.includes(-1))fail('Нет координат x,y,z');let out=new Float64Array(n*3);
 if(fmt==='ascii'){let rows=lines(dec.decode(b.subarray(end)));if(rows.at(-1)==='')rows.pop();if(rows.length!==n)fail('Число точек не соответствует заголовку');for(let i=0;i<n;i++){let vals=rows[i].trim().split(/\s+/);if(vals.length!==props.length)fail('Неверная строка PLY');for(let j=0;j<props.length;j++){let v=number(vals[j]),type=TYPES[props[j].type];if(type.length===4&&(!Number.isInteger(v)||v<type[2]||v>type[3]))fail('Неверное целочисленное свойство');if(type[1]==='getFloat32'){v=Math.fround(v);if(!Number.isFinite(v))fail('Переполнение float32')}let k=idx.indexOf(j);if(k>=0)out[3*i+k]=coord(v)}}}
 else{let stride=props.reduce((s,p)=>s+TYPES[p.type][0],0);if(end+stride*n!==buf.byteLength)fail('Размер бинарного PLY не соответствует заголовку');let d=new DataView(buf),le=fmt==='binary_little_endian',pos=end;for(let i=0;i<n;i++)for(let j=0;j<props.length;j++){let [sz,method]=TYPES[props[j].type],v=d[method](pos,le);pos+=sz;if(!Number.isFinite(v))fail('Некорректное свойство PLY');let k=idx.indexOf(j);if(k>=0)out[3*i+k]=coord(v)}}
 return out;
}
function parseSTL(buf){checkBuffer(buf);let d=new DataView(buf),n=buf.byteLength>=84?d.getUint32(80,true):0;if(n>0&&84+n*50===buf.byteLength){if(n>MAX_TRI)fail('Слишком много треугольников STL');let out=[];for(let i=0;i<n;i++){let a=[];for(let k=0;k<9;k++)a.push(coord(d.getFloat32(84+50*i+12+4*k,true)));out.push(a)}return out}
 let s=dec.decode(buf).trim(),re=/\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/g,verts=[];if(!/^solid(?:\s|$)/i.test(s)||!/endsolid(?:\s|$)/i.test(s))fail('Неверный STL');for(let m of s.matchAll(re)){verts.push(...m.slice(1).map(x=>coord(number(x))));if(verts.length>9*MAX_TRI)fail('Слишком много треугольников STL')}if(!verts.length||verts.length%9)fail('Неверные вершины STL');let out=[];for(let i=0;i<verts.length;i+=9)out.push(verts.slice(i,i+9));return out;
}
const sub=(a,b)=>a.map((v,i)=>v-b[i]);const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];const add=(a,b,t)=>a.map((v,i)=>v+t*b[i]);const sq=(a,b)=>dot(sub(a,b),sub(a,b));
function triangle(t){let [a,b,c]=[t.slice(0,3),t.slice(3,6),t.slice(6,9)],ab=sub(b,a),ac=sub(c,a),n=cross(ab,ac),nn=dot(n,n);if(!(nn>1e-20*dot(ab,ab)*dot(ac,ac)))fail('Вырожденный треугольник STL');return{a,b,c,ab,ac,n,nn}}
const seg=(p,a,b)=>{let d=sub(b,a),t=Math.max(0,Math.min(1,dot(sub(p,a),d)/dot(d,d)));return sq(p,add(a,d,t))};
function dist2(p,t){const{a,b,c,ab,ac,n,nn}=t;let shift=dot(sub(p,a),n)/nn,q=add(p,n,-shift);if(dot(cross(ab,sub(q,a)),n)>=0&&dot(cross(sub(c,b),sub(q,b)),n)>=0&&dot(cross(sub(a,c),sub(q,c)),n)>=0)return shift*shift*nn;return Math.min(seg(p,a,b),seg(p,b,c),seg(p,c,a))}
function analyze(points,mesh,scale,meshScale,tol){if(!(points instanceof Float64Array)||!points.length||points.length%3)fail('Некорректные точки');if(scale!==null&&![1,10,1000].includes(scale))fail('Некорректные единицы');let n=points.length/3,lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity],set=n<=250000?new Set():null,preview=[],stride=Math.max(1,Math.ceil(n/3500));let units=scale?'мм':'исходные единицы',dist=null,ts=null;if(mesh){if(!scale||![1,10,1000].includes(meshScale)||!(Number.isFinite(tol)&&tol>0))fail('Укажите единицы и положительный порог');if(n*mesh.length>MAX_PAIRS)fail('Для этой пары слишком много операций; используйте уменьшенный набор или локальный прототип');ts=mesh.map(t=>triangle(t.map(v=>coord(v*meshScale))));dist=new Float64Array(n)}
 let sum=0,inside=0,max=-1,critical=null;for(let i=0;i<n;i++){let p=[0,1,2].map(k=>coord(points[i*3+k]*(scale??1)));p.forEach((v,k)=>{lo[k]=Math.min(lo[k],v);hi[k]=Math.max(hi[k],v)});if(set)set.add(p.join(','));let dd=null;if(ts){let d=Infinity;for(let t of ts)d=Math.min(d,dist2(p,t));dd=Math.sqrt(d);dist[i]=dd;sum+=d;if(dd<=tol)inside++;if(dd>max){max=dd;critical=[...p,dd]}}if(i%stride===0)preview.push([...p,dd]);}
 let metrics=null;if(dist){dist.sort();metrics={triangles:ts.length,rms:Math.sqrt(sum/n),p95:dist[Math.ceil(.95*n)-1],max,within:inside/n,threshold_mm:tol};if(critical)preview.push(critical)}
 return {schema:'reverse-lab-web-0.2',point_count:n,duplicate_count:set?n-set.size:null,units,minimum:lo,maximum:hi,span:hi.map((x,i)=>x-lo[i]),comparison:metrics,preview,coverage:'UNKNOWN',physical_accuracy:'UNKNOWN',competence:'UNKNOWN'};
}
function demo(mask=false){let p=[],sites=[];for(let x=0;x<=40;x++)for(let y=0;y<=20;y++){sites.push(x,y,0);if(mask&&x>10&&x<30&&y>5&&y<15)continue;p.push(x,y,.1)}let mesh=[[0,0,0,40,0,0,40,20,0],[0,0,0,40,20,0,0,20,0]],scan=new Float64Array(p),r=analyze(scan,mesh,1,1,.15);r.site_coverage=scanCoverage(scan,new Float64Array(sites),.15);return r}

// Diagnostic reference-site visibility; no physical or competence verdict.
function scanCoverage(scan,sites,r,budget=30_000_000){
 const unknown=(reason)=>({status:'UNKNOWN',reason,threshold_mm:r,unique_sites:null,detected:null,missing:null,borderline:null,interval:null,preview:[]});
 if(!(scan instanceof Float64Array)||!(sites instanceof Float64Array)||scan.length%3||sites.length%3||scan.length>6_000_000||sites.length>300_000||!Number.isSafeInteger(budget)||budget<0||budget>50_000_000)return unknown('Недопустимый размер или бюджет расчёта');
 if(!(r>=1e-9&&r<=1e9))return unknown('Радиус вне допустимого диапазона 1e-9…1e9 мм');
 const n=scan.length/3,m=sites.length/3;if(!m)return unknown('Нет эталонных точек');
 const capacity=count=>{let c=1;while(c<2*count)c*=2;return c};
 let bits,heads,next,seen;try{bits=new DataView(new ArrayBuffer(8));heads=new Int32Array(capacity(n));next=new Int32Array(n);seen=new Int32Array(capacity(m))}catch(e){if(e instanceof RangeError)return unknown('Недостаточно памяти');throw e}
 bits.setFloat64(0,r);const exp=(bits.getUint32(0)>>>20)&2047;bits.setUint32(0,(exp+2)<<20);bits.setUint32(4,0);const w=bits.getFloat64(0);
 // Division by a normal power of two is exact when the result is normal.
 // The conservative cell width is >2r, so any possible hit (including the review band) is in one of 27 neighbors.
 for(const xyz of [scan,sites])for(let i=0;i<xyz.length;i++){let x=xyz[i],q=Math.abs(x/w);if(!(q<=2**30)||(x!==0&&q<1e-300))return unknown('Отношение координат к радиусу слишком велико или мало')}
 const cell=x=>Math.floor(x/w),mix=x=>{x=Math.imul(x^(x>>>16),0x85ebca6b);x=Math.imul(x^(x>>>13),0xc2b2ae35);return x^(x>>>16)};
 const hash=(a,b,c)=>mix(a^Math.imul(b,0x9e3779b1)^Math.imul(c,0x85ebca77));
 const hashFloat=x=>{bits.setFloat64(0,x===0?0:x);return mix(bits.getInt32(0)^mix(bits.getInt32(4)))};
 let left=budget;const gm=heads.length-1,sm=seen.length-1;
 function gridSlot(a,b,c){for(let p=hash(a,b,c)&gm;;p=(p+1)&gm){if(left--<=0)return -1;let id=heads[p];if(!id)return p;let j=3*(id-1);if(cell(scan[j])===a&&cell(scan[j+1])===b&&cell(scan[j+2])===c)return p}}
 for(let i=0,k=0;i<n;i++,k+=3){let p=gridSlot(cell(scan[k]),cell(scan[k+1]),cell(scan[k+2]));if(p<0)return unknown('Лимит работы исчерпан');next[i]=heads[p];heads[p]=i+1}
 // Numerical review band is a heuristic, not a certified uncertainty interval.
 const lo=r*(1-32*Number.EPSILON),hi=r*(1+32*Number.EPSILON);
 let unique=0,hits=0,amb=0,miss=0,preview=[],stride=Math.max(1,Math.ceil(m/3500));const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(let i=0,k=0;i<m;i++,k+=3){let x=sites[k],y=sites[k+1],z=sites[k+2],p=hash(hashFloat(x),hashFloat(y),hashFloat(z))&sm;for(;;){if(left--<=0)return unknown('Лимит работы исчерпан');let id=seen[p];if(!id)break;let j=3*(id-1);if(sites[j]===x&&sites[j+1]===y&&sites[j+2]===z)break;p=(p+1)&sm}if(seen[p])continue;seen[p]=i+1;unique++;
 [x,y,z].forEach((v,j)=>{min[j]=Math.min(min[j],v);max[j]=Math.max(max[j],v)});
 let hit=false,borderline=false,a=cell(x),b=cell(y),c=cell(z);
 neighbors:for(let u=a-1;u<=a+1;u++)for(let v=b-1;v<=b+1;v++)for(let t=c-1;t<=c+1;t++){let slot=gridSlot(u,v,t);if(slot<0)return unknown('Лимит работы исчерпан');for(let id=heads[slot];id;id=next[id-1]){if(left--<=0)return unknown('Лимит работы исчерпан');let j=3*(id-1),d=Math.hypot(scan[j]-x,scan[j+1]-y,scan[j+2]-z);if(d<lo){hit=true;break neighbors}if(d<=hi)borderline=true}}
 const kind=hit?'observed':borderline?'boundary':'missing';if(hit)hits++;else if(borderline)amb++;else miss++;if((unique-1)%stride===0)preview.push([x,y,z,kind]);
 }
 return {status:amb?'UNKNOWN':'OK',reason:amb?'Есть точки на численной границе порога':null,threshold_mm:r,unique_sites:unique,duplicate_sites:m-unique,detected:hits,missing:miss,borderline:amb,interval:[hits/unique,(hits+amb)/unique],fraction:amb?null:hits/unique,numerical_review_band_mm:[lo,hi],cell_width_mm:w,work_units:budget-left,preview,minimum:min,maximum:max};
}
const scaledPoints=(pts,scale)=>{if(![1,10,1000].includes(scale))fail('Укажите единицы всех облаков');return Float64Array.from(pts,v=>coord(v*scale))};
async function analyzeSubmission(v){
 const sha=async buf=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)),x=>x.toString(16).padStart(2,'0')).join('');
 if(v.demo){let r=demo(v.masked);r.source={type:'synthetic',masked:v.masked};return r}
 if((v.mesh||v.ref)&&v.aligned!==true)fail('Подтвердите совмещение координатных систем');
 let scan=parseScan(v.scan,v.scanName),r=analyze(scan,v.mesh?parseSTL(v.mesh):null,v.scale,v.meshScale,v.tol);
 if(v.ref){let sites=parseScan(v.ref,v.refName);r.site_coverage=scanCoverage(scaledPoints(scan,v.scale),scaledPoints(sites,v.refScale),v.radius)}
 r.source={type:'user_file',scan_sha256:await sha(v.scan),mesh_sha256:v.mesh?await sha(v.mesh):null,reference_sha256:v.ref?await sha(v.ref):null,scan_mm_per_unit:v.scale,mesh_mm_per_unit:v.mesh?v.meshScale:null,reference_mm_per_unit:v.ref?v.refScale:null,reference_independence:'not_verified',prealignment_status:v.mesh||v.ref?'declared_by_user_not_verified':'not_required'};return r;
}

self.onmessage=async e=>{try{self.postMessage({report:await analyzeSubmission(e.data)})}catch(err){self.postMessage({error:err.message})}};
