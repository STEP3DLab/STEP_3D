async function makePdf(all){
 const list=(all?items.slice():selected()).sort((a,b)=>(get(a)||4)-(get(b)||4)||a.c-b.c||a.id-b.id)
 if(!list.length)return
 const msg=by('msg')
 by('chosen').disabled=by('all').disabled=true
 msg.textContent='Подготовка документов…'
 try{
 const pdf=new window.jspdf.jsPDF({unit:'pt',format:'a4',compress:true,putOnlyUsedFonts:true})
 let f=await (await fetch('../trifoti/assets/fonts/manrope.ttf')).arrayBuffer(),raw=''
 const bytes=new Uint8Array(f)
 for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
 pdf.addFileToVFS('M.ttf',btoa(raw));pdf.addFont('M.ttf','Manrope','normal');pdf.setFont('Manrope')
 const text=(s,x,y,size,color='#262520')=>pdf.setTextColor(color).setFontSize(size).text(s,x,y)
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
 let missing=0
 async function thumb(x){
  let image=new Image();image.src='../'+x.path
  try{await image.decode()
   let k=Math.min(400/image.width,260/image.height)
   canvas.width=Math.round(image.width*k);canvas.height=Math.round(image.height*k)
   ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height)
   return [canvas.toDataURL('image/jpeg',.78),canvas.width*.38,canvas.height*.38]
  }catch{missing++;return null}
 }
 for(let i=0;i<list.length;i+=5){
  if(!box.open)return
  msg.textContent='Готовим PDF · '+Math.min(i+5,list.length)+' из '+list.length
  const part=list.slice(i,i+5),pics=await Promise.all(part.map(thumb))
  if(i)pdf.addPage()
  text('TRIFOTI   /   Отбор портфолио',28,40,18)
  text((i/5+1)+' / '+Math.ceil(list.length/5),510,39,10)
  text('На главную — показать в приоритете. В раздел — только в галерею соответствующего раздела.',28,63,10)
  text('Не брать и без решения — не публиковать. Использовать только отмеченные кадры.',28,79,10)
  part.forEach((x,j)=>{
   const y=96+j*141,p=pics[j],url=new URL('../'+x.path,location.href).href
   pdf.setDrawColor('#d6d4cf').line(28,y,566,y)
   if(p)pdf.addImage(p[0],'JPEG',28+(152-p[1])/2,y+(138-p[2])/2,p[1],p[2])
   else text('Открыть по ссылке',28,y+60,10)
   pdf.link(28,y,152,136,{url})
   text('№ '+number(x)+'    /    '+labels[get(x)]+'    /    '+cats[x.c],196,y+19,11,'#923c28')
   text(pdf.setFontSize(12).splitTextToSize(x.n,367).slice(0,2),196,y+38,12)
   text(pdf.setFontSize(9).splitTextToSize(x.d,368).slice(0,1),196,y+66,9)
   if(note(x))text(pdf.setFontSize(9).splitTextToSize(note(x).replace(/\s+/g,' '),367).slice(0,5),196,y+80,9)
   text(x.path,196,y+132,8,'#455e79')
   pdf.link(196,y+119,369,20,{url})
  })
  text('https://step3dlab.github.io/STEP_3D/   +   путь под каждой работой',28,821,9)
 }
 download(pdf.output('blob'),'TRIFOTI-'+(all?'all':'selected')+'.pdf')
 msg.textContent='Готово · '+list.length+' кадр(ов)'+(missing?' · Без миниатюры '+missing:'')
 }catch(e){console.error(e);msg.textContent='Ошибка выгрузки. Проверьте подключение и повторите.'}
 finally{by('chosen').disabled=!selected().length;by('all').disabled=false}
}
by('chosen').onclick=()=>makePdf(false)
by('all').onclick=()=>makePdf(true)
