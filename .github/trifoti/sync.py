"""Run from repository root using python3 .github/trifoti/sync.py [--check].
Edit trifoti-studio/index.html. The arrays collection, people, services, profiles
and groups are JSON. Keep the four project statuses explicit. Use --check in CI.
"""
from pathlib import Path
import json,html,re,ast,sys,collections
root=Path('trifoti-studio')
here=Path(__file__).resolve().parent
doc=(root/'index.html').read_text()
check='--check' in sys.argv
outputs={}
def jsfield(key):
 raw=doc.split('const '+key+'=',1)[1]
 try:return json.JSONDecoder().raw_decode(raw)[0]
 except ValueError:return ast.literal_eval(raw.split('];',1)[0]+']')
j={k:jsfield(k) for k in ['collection','categories','people','profiles','services','groups','markets','workKeys','priority']}
category_first=json.JSONDecoder().raw_decode(doc.split('const categoryFirst=',1)[1])[0]
showcase=set(re.findall(r'data-project="([^"]+)"',doc.split('<section id="showcase">',1)[1].split('</section>',1)[0]))
assert set(category_first)==set(j['workKeys'][1:])
j['steps']=ast.literal_eval(doc.split('function setSteps(){')[1].split('const parts=')[1].split('];')[0]+']')
reading=ast.literal_eval(doc.split('const reading=')[1].split('};')[0].replace(' yalta:'," 'yalta':")+'}')
base=re.search("const liveURL='(.*?)'",doc)[1]
org=json.loads(re.search('<script type="application/ld\\+json">(.*?)</script>',doc)[1])
email=org['contactPoint']['email']
chat=re.search("const chatTarget='(.*?)'",doc)[1]
assert 'telephone' not in org['contactPoint']
assert not re.search(r'href="tel:',doc)
assert set(re.findall('href="mailto:([^"?]+)',doc))=={email}
assert "const mailbox='"+email+"'" in doc and org['url']==base
assert set(re.findall('href="(https://t.me/[^"?]+)',doc))=={chat}
assert all(p['status'] in {'Реализовано','Концепция','Макет','Статус не подтверждён'} and p['credit'] for p in j['collection'])
assert len(set(p['id'] for p in j['collection']))==len(j['collection'])
assert all(p['status']!='Реализовано' or p['credit']!='Визуализация' for p in j['collection'])
assert '||completedWork(p)' in doc and '||!rendered(p)' not in doc
def project_url(key):
 p=next(p for p in j['collection'] if p['id']==key)
 return base+p.get('page','#project/'+key)
def write(path,data):
 outputs[path]=data.strip()+'\n'
escaped=html.escape
def clean(s):return ' '.join(html.unescape(re.sub(r'<[^>]*>',' ',s)).split())

def dump(path,obj):write(path,json.dumps(obj,ensure_ascii=False,indent=2))
def form(n,one='проект',several='проекта',many='проектов'):
 return str(n)+' '+(many if 11<=n%100<=14 else one if n%10==1 else several if 2<=n%10<=4 else many)
def render(p,im):
 if im.get('refined'):return 'Визуализация · ретушь'
 if p['credit']=='Визуализация' or im['src']=='pick-356':return 'Визуализация'
 if p['id']=='bear':return 'Фотография'
 return ''
items=[]
for p in j['collection']:
 key=p['id']
 shots=[]
 for k,im in enumerate(p['photos'],1):
  shot={'caption':im['caption'],'url':base+im['src']+'.webp','view':project_url(key)+(('#photo-' if p.get('page') else '/')+str(k) if k>1 else '')}
  label=render(p,im)
  if label:shot['label']=label
  if im.get('isolated'):shot['isolated']=True
  shots.append(shot)
 items.append(dict(id=key,name=p['name'],status=p['status'],category=j['categories'][p['cat']],category_id=j['workKeys'][p['cat']],kind=p['kind'],credit=p['credit'],description=p['story'],work=p['work'],audiences=[a for a,ids in j['groups'][1:] if key in ids.split()],url=project_url(key),record=base+'ai.html#work-'+key,images=shots))
index={p['id']:p for p in items}
n=len(items); photos=sum(len(p['images']) for p in items)
def ref(ident):
 p=index[ident]
 return {'id':ident,'name':p['name'],'url':p['url']}
cats=[]
meta=dict(studio='ТРИФОТИ',language='ru',site=base,directory=base+'ai.html',info=base+'studio.json')
def collection(rows):
 return {**meta,'project_count':len(rows),'image_count':sum(len(p['images']) for p in rows),'projects':rows}
for cid,name in zip(j['workKeys'][1:],j['categories'][1:]):
 rows=[row for row in items if row['category_id']==cid]
 first=category_first[cid]
 assert len(first)==len(set(first))==min(3,len(rows)),cid
 assert set(first)<={row['id'] for row in rows} and not set(first)&showcase,cid
 rows=[index[ident] for ident in first]+[row for row in rows if row['id'] not in first]
 file='catalog/'+cid+'.json'
 cats.append(dict(id=cid,name=name,count=len(rows),url=base+'#works/'+cid,json=base+file))
 dump(file,collection(rows))
dump('projects.json',collection(items))
faq=[{'question':clean(q),'answer':clean(a)} for q,a in re.findall('<details><summary>(.*?)</summary><p>(.*?)</p></details>',doc.split('id="faq">')[1].split('</section>')[0],re.S)]
press=[dict(url=u,publisher=clean(p),title=clean(t)) for u,p,t in re.findall('<a href="(.*?)"[^>]*><span><small>(.*?)</small>(.*?)</span>',doc.split('id="press"')[1].split('</section>')[0],re.S)]
assert len(faq)==4 and len(press)==4,(faq,press)
tour=re.search('<iframe class="tourEmbed"[^>]*src="([^"]+)"',doc)[1]
team=[dict(name=nm,role=role,description=desc,url=base+'#team/'+profile[0],projects=[ref(i) for i in profile[5]]) for (_,nm,role,desc,_),profile in zip(j['people'],j['profiles'])]
services=[dict(name=name,description=text,inputs=inputs,url=base+'#service/'+key,example=ref(example)) for (name,text,inputs,_,example),key in zip(j['services'],['interiors','art','awards','objects'])]
audiences=[dict(name=nm,title=t,description=desc,inputs=inputs,tasks=tasks.split('|'),examples=[ref(i) for i in ids.split()],url=base+'#for/'+cid) for cid,nm,t,desc,inputs,tasks,ids,*_ in j['markets']]
steps=[dict(step=int(no),name=title,description=desc) for _,no,_,title,desc in j['steps']]
directions=[clean(opt) for opt in re.findall('<option>(.*?)</option>',doc.split('<select id="type">')[1].split('</select>')[0])]
intro='ТРИФОТИ — творческий комбинат в Москве. Проектируем интерьеры, создаём скульптуры, панно, награды и подарки, разрабатываем макеты и прототипы.'
billing='Стоимость и сроки согласуются по проекту. Для оценки нужны задача, размеры или тираж, город, желаемый срок и примеры. Бюджет можно указать по желанию.'
sending='Форма готовит текст заявки. Отправьте его из своей почты или в Telegram.'
demo=base+'#selection/std,rto,feather'
studio=dict(name='ТРИФОТИ',alternate_name='TRIFOTI',language='ru',location='Москва, Россия',timezone='Europe/Moscow',description=intro,url=base,logo=base+'mark.webp',
 contacts=dict(email=email,telegram=chat,contact_page=base+'#contact',primary_channel='email'),
 inquiry=dict(human=base+'#request-project',callback=base+'#request-callback',guided_brief=base+'#request-assistant',directions=directions,delivery=sending,estimate=billing),
 portfolio=dict(project_count=n,image_count=photos,directory=base+'ai.html',index=base+'llms.txt',catalog=base+'projects.json',short_catalog=base+'portfolio.md',categories=cats,recommended=[ref(i) for i in ['ilove','red7','znamenka','std','yalta','alisa']],selection=dict(prefix=base+'#selection/',separator=',',example=demo,description='Для подборки перечислите id проектов через запятую без пробелов. Для одной работы используйте её поле url.'),image_notes='Поле credit воспроизводит подпись проекта. В images поле label отмечает визуализации и ретушь. Отсутствие пометки само по себе не подтверждает реализацию. В поле url указан файл, в view — кадр на сайте.'),
 services=services,audiences=audiences,team=team,process=steps,faq=faq,publications=press,resources=dict(tour_360_vr=tour,studio_film=base+'selection-film.mp4',partner_materials=base+'agents.html'))
dump('studio.json',studio)
catlinks='\n'.join(f"- [{cat['name']}]({cat['json']}) — {form(cat['count'])}" for cat in cats)
write('llms.txt',f"""# ТРИФОТИ / TRIFOTI

> {intro}

## Основные материалы

- [О ТРИФОТИ](<{base}studio.json>) — контакты, услуги, входные данные для оценки, команда, этапы, ответы на вопросы, публикации и подборки для клиентов.
- [Краткий каталог]({base}portfolio.md) — названия работ, типы, вклад команды, подписи проектов и ссылки.
- [Всё портфолио]({base}projects.json) — {form(n)}, {form(photos,'изображение','изображения','изображений')}. В projects у каждой работы есть id, name, category_id, kind, credit, description, work, audiences, url, record и images.
- [Справочник HTML]({base}ai.html) — все проекты и сведения о студии доступны без выполнения JavaScript.

## Каталоги по направлениям

{catlinks}

## Как показать работы

- Поле record ведёт к тексту о работе в справочнике, url проекта открывает галерею. У каждого кадра images[].url ведёт к WebP, images[].view — в галерею. Пометка images[].label уточняет тип кадра. Сохраняйте авторство из credit и пометки о визуализациях. Отсутствие пометки не гарантирует, что это фотография реализованного объекта.
- [Пример подборки наград]({demo}). После #selection/ перечислены id через запятую без пробелов.
- [Дуб и олива]({tour}) — тур по квартире, панорамы 360° и VR.

## Связь

- [Обсудить проект]({base}#request-project) · [почта ТРИФОТИ](mailto:{email}).
- [Заказать звонок]({base}#request-callback) — номер и время по Москве.
- [Подготовить заявку]({base}#request-assistant) — {billing} {sending}
- [Материалы для партнёров]({base}agents.html) — подборки и презентации для работы с клиентами.

Все файлы относятся только к разделу сайта {base}
""".replace('](<','](').replace('>) —',') —'))
lines=['# ТРИФОТИ · Портфолио',intro,'[Полные сведения и ракурсы]('+base+'projects.json) · [Студия и контакты]('+base+'studio.json)']
for cat in cats:
 lines.append(f"## [{cat['name']}]({cat['json']})")
 for row in items:
  if row['category_id']!=cat['id']:continue
  lines.append(f"- [{row['name']}]({row['url']}) · {row['kind']} · {row['status']} · {row['credit']}. {row['work']} [Обложка]({row['images'][0]['url']})")
write('portfolio.md','\n\n'.join(lines))
print('catalog',len(items),photos,len(cats),len(team),len(services),len(audiences),len(faq))

template=(here/'ai.tpl').read_text()
copy='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V3H3v12h2"/></svg>'
def resource(file,title,desc):
 return f'<div class="files"><a href="{file}"><b>{escaped(title)} ↗</b><small>{escaped(desc)}</small></a><code>{file.split("/")[-1]}</code><button type="button" hidden data-address="{file}" aria-label="Скопировать ссылку на {escaped(title)}" title="Скопировать ссылку">{copy}</button></div>'
def card(p):
 name=escaped(p['name'])
 images=''.join(f'<a href="{shot["url"].removeprefix(base)}">{escaped(shot["caption"])}{escaped(" · "+shot["label"]) if shot.get("label") else ""} ↗</a>' for shot in p['images'])
 tags=escaped(' '.join(p['audiences']+[p['category']]))
 return f'''<details class="card" id="work-{p['id']}" data-tags="{tags}" data-group="{p['category_id']}"><summary><img src="{p['images'][0]['url'].removeprefix(base)}" loading="lazy" decoding="async" alt=""><span>{name}</span><small>{escaped(p['kind'])}</small></summary>
<div class="desc"><p class="note">{escaped(p['category'])} · {escaped(p['status'])} · {escaped(p['credit'])}</p><p>{escaped(p['description'])}</p><p>{escaped(p['work'])}</p><div class="links"><a href="{p['url']}">Открыть проект ↗</a>{images}</div></div></details>'''
def detail(title,desc,link='',cta=''):
 return '<details><summary>'+escaped(title)+'</summary><p>'+escaped(desc)+'</p>'+('<a href="'+link+'">'+cta+' ↗</a>' if link else '')+'</details>'
rfiles=[('studio.json','Справочник ТРИФОТИ','Услуги, команда, контакты и ответы на вопросы'),('projects.json','Полное портфолио',f'{form(n)}, {form(photos,"изображение","изображения","изображений")} и прямые ссылки'),('portfolio.md','Краткий каталог','По одной записи на проект, с обложкой и ссылкой')]
metadata={'@context':'https://schema.org','@type':'Dataset','name':'ТРИФОТИ · Справочник ТРИФОТИ и портфолио','description':intro,'url':base+'ai.html','inLanguage':'ru','creator':{'@type':'Organization','name':'ТРИФОТИ','url':base,'email':studio['contacts']['email']},'distribution':[{'@type':'DataDownload','name':name,'contentUrl':base+f,'encodingFormat':'application/json' if f.endswith('json') else 'text/markdown'} for f,name,_ in rfiles]}
fill=dict(base=base,count=form(n),n=str(n),intro=intro,billing=billing,sending=sending,metadata=json.dumps(metadata,ensure_ascii=False),resources='\n'.join(resource(*r) for r in rfiles),tabs=''.join(f'<button data-type="{c["id"]}" aria-pressed="false">{c["name"]} <small>{c["count"]}</small></button>' for c in cats),works='\n'.join(card(p) for p in items),categories='\n'.join(resource(c['json'][len(base):],c['name'],form(c['count'])) for c in cats),services='\n'.join(detail(r['name'],r['description']+' '+r['inputs'],r['url'],'Подробнее') for r in services),team='\n'.join(detail(r['name'],r['role']+'. '+r['description'],r['url'],'Посмотреть работы') for r in team),faq='\n'.join(detail(r['question'],r['answer']) for r in faq))
for k,v in fill.items():template=template.replace('@@'+k+'@@',v)
assert '@@' not in template
template=template.replace('↗','<svg aria-hidden="true" width="0.96em" height="0.96em" viewBox="0 0 20 20" style="vertical-align:-.1em" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="M4 16 16 4M4 4H16V16"/></svg>')
write('ai.html',template)


studio['resources']['bear_3d']=base+'#lab/object'
outputs['llms.txt']+='\nТолько статус «Реализовано» подтверждает реализацию. Статусы и авторство указаны в portfolio.md и projects.json.\n'
partner=re.sub('<title>.*?</title>','<title>Для партнёров — ТРИФОТИ</title><meta name="robots" content="noindex">',doc,count=1).replace('<body>','<body class="partners">').replace('<link rel="preload" href="pick-001.webp" as="image" fetchpriority="high">','').replace('id="still" src="pick-001.webp" fetchpriority="high"','id="still" src="pick-001.webp" loading="lazy"')
write('agents.html',partner)
case_tpl=(here/'case.tpl').read_text()
keys=['znamenka','red7','yalta','std','dub-oliva']
pages={k:index[k]['name'] if k in index else re.search('id="tourTpl".*?<h3>(.*?)</h3>',doc)[1] for k in keys}
for i,k in enumerate(keys):
 name=pages[k]
 url=base+k+'.html'
 image=base+'og-'+k+'.jpg'
 gallery='./#project/'+k
 if k in index:
  p=index[k]
  assert p['url']==url
  place,task,work,result,tech=reading[k][:5]
  caption=p['images'][0]['caption']
  cover=p['images'][0]['url'][len(base):]
  kind,credit,status,lead=p['kind'],p['credit'],p['status'],p['description']
  view='Галерея и PDF'
  shots=''.join(f'<figure id="photo-{num}"><a href="{gallery}/{num}"><img loading="lazy" src="{im["url"][len(base):]}" alt="{escaped(im["caption"])}"></a><figcaption>{escaped(im["caption"])}</figcaption></figure>' for num,im in enumerate(p['images'][1:],2))
 else:
  place='Москва · 360° / VR'
  task,work,tech,result=re.findall('<p>(.*?)</p>',doc.split('<section class="tourCase">')[1].split('</section>')[0])
  kind='Виртуальный тур'
  status='Концепция'
  caption='Гостиная · 3D-визуализация'
  cover='og-dub-oliva.jpg'
  credit='Панорамная визуализация · 360° / VR'
  lead='Квартира с отделкой из дуба и оливковыми акцентами. Панорамы позволяют пройти по комнатам и рассмотреть интерьер с разных точек.'
  view='Открыть тур 360° / VR'
  gallery='./#tour'
  shots=''
  studio['resources']['tour_case']={'name':name,'url':url,'status':status,'credit':credit}
 nxt=keys[(i+1)%len(keys)]
 data=dict(name=name,url=url,id=k,kind=kind,place=place,status=status,intro=lead,task=task,work=work,result=result,tech=tech,credit=credit,cover=cover,image=image,caption=caption,portrait='portrait' if k=='red7' else '',gallery=gallery,view=view,email=email,next=nxt+'.html',nextname=pages[nxt])
 page=case_tpl
 for field,val in data.items():page=page.replace('@@'+field+'@@',escaped(val))
 ld={'@context':'https://schema.org','@type':'CreativeWork','name':name,'description':lead,'url':url,'image':image,'creditText':credit,'publisher':org}
 process=next_step=case_styles=''
 if k=='red7':
  archive='../trifoti/warm/photos/red7/'
  frames=[
   (archive+'finishing.webp','Подготовка основания','Мастер обрабатывает круглое основание с пазами.'),
   (archive+'ring-workshop.webp','Панно после сборки рёбер','Синие и лиловые рёбра на основании в мастерской.'),
   (cover,'Готовое панно в холле','Кольцо на стене холла RED7.'),
  ]
  sequence=''.join(f'<li><figure><a href="{url}" aria-label="Открыть фото: {escaped(title)}"><img src="{url}" alt="{escaped(alt)}" loading="lazy" decoding="async"></a><figcaption>{escaped(title)}</figcaption></figure></li>' for url,title,alt in frames)
  process=f'''<section class="process" aria-labelledby="process-title">
<div class="processIntro"><h2 id="process-title">От основания до готового панно</h2><p>Три кадра одного кольца: подготовка основания, панно после сборки и готовая работа в холле RED7.</p></div>
<ol class="processFrames">{sequence}</ol>
<p class="processCredit">Фотографии производства: <a href="../trifoti/warm/cases/red7-panels.html">архив проекта RED7</a>.</p>
</section>
<section class="story secondPanel" aria-labelledby="second-panel-title"><h2 id="second-panel-title">Второе панно</h2><p>Отдельная работа с медным оттенком. На фотографиях видны панно в интерьере и фактура вблизи.</p></section>
'''
  next_step='<section class="story" aria-labelledby="next-step-title"><h2 id="next-step-title">Планируете панно для своего проекта?</h2><p>Для первой оценки достаточно фото или плана места, примерных размеров и срока. Если уже есть развёртка стены или требования к креплению, приложите их.</p></section>\n'
  case_styles='''.process{padding:clamp(24px,4vw,54px) 0;border-top:1px solid #383838}
.processIntro{display:grid;grid-template-columns:1fr 1.3fr;gap:5vw;margin-bottom:24px}
.processFrames{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;list-style:none;margin:0;padding:0;counter-reset:frame}
.processFrames li{counter-increment:frame}
.processFrames a{display:block;background:#121212}
.processFrames img{height:clamp(200px,25vw,390px);object-fit:contain;background:transparent}
.processFrames figcaption{font-size:14px;color:#efefef}
.processFrames figcaption::before{content:counter(frame,decimal-leading-zero) " / ";color:#bcbcbc}
.processCredit{font-size:13px;margin-top:16px}
.processCredit a{text-decoration:underline;text-underline-offset:3px}
.secondPanel{padding-bottom:0}
@media(max-width:760px){header{display:grid;grid-template-columns:1fr auto 1fr;gap:6px;padding:0 3vw}header .logo{position:static;transform:none}header .phonePending{font-size:10px;line-height:1.2;white-space:nowrap}header .phonePending small{display:block;font-size:8px}header .cta{justify-self:end}.processIntro,.processFrames{display:block}.processIntro h2{margin-bottom:15px}.processFrames li+li{margin-top:21px}.processFrames img{height:auto;max-height:460px}.processFrames figcaption{margin-top:7px}}
'''
 page=page.replace('@@case_styles@@',case_styles).replace('@@process@@',process).replace('@@next_step@@',next_step).replace('@@story_link@@','Как сделали' if k=='red7' else 'История проекта')
 page=page.replace('@@photos@@',shots).replace('@@schema@@',json.dumps(ld,ensure_ascii=False).replace('</','<\\/'))
 assert '@@' not in page
 assert (root/cover).is_file() and (root/('og-'+k+'.jpg')).is_file()
 write(k+'.html',page)
dump('studio.json',studio)
write('sitemap.xml','<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+''.join(f'  <url><loc>{base}{f}</loc></url>\n' for f in ['','ai.html']+[k+'.html' for k in keys])+'</urlset>')
outputs['llms.txt']+='\n## Страницы проектов\n\n'+''.join(f'- [{nm}]({base}{k}.html)\n' for k,nm in pages.items())
for f in ['agents.html','ai.html','studio.json','llms.txt']:
 assert email in outputs[f],f
for member in team:
 for f in ['agents.html','ai.html','studio.json']:
  assert member['name'] in outputs[f] and member['role'] in outputs[f]
for p in items:
 for f in ['projects.json','catalog/'+p['category_id']+'.json','portfolio.md','ai.html','agents.html']:
  assert all((escaped(p[k]) if f=='ai.html' else p[k]) in outputs[f] for k in ['status','credit','name']), (p['id'],f)
 for im in p['images']:assert (root/im['url'][len(base):]).is_file()
for f in re.findall(r'(?:src|href)="((?:s-|og-)[\w.-]+)"',doc):
 assert (root/f).is_file(),f
outputs['index.html']=doc
for path,content in outputs.items():
 for folder in (root,Path('docs')/root):
  file=folder/path
  if check:
   assert file.read_bytes()==content.encode(),f'Out of sync: {file}. Run python3 .github/trifoti/sync.py'
  else:
   file.parent.mkdir(exist_ok=True,parents=True);file.write_bytes(content.encode())
print('Verified',len(outputs),'pages and catalogs per location.',collections.Counter(p['status'] for p in items))

