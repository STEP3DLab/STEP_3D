const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const ROOT = new URL('https://step3dlab.github.io/STEP_3D/trifoti/');
const TYPES = { html:'text/html; charset=utf-8', css:'text/css; charset=utf-8', js:'text/javascript; charset=utf-8', jpg:'image/jpeg', webp:'image/webp', png:'image/png' };

async function run(){
 const [siteDir, target, mode='compact'] = process.argv.slice(2);
 assert(siteDir && target && ['compact','original'].includes(mode),'Usage: node export-catalog-pdf.cjs <published directory> <output PDF> [compact|original]');
 const site = path.resolve(siteDir);
 const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
 try {
  const page = await browser.newPage({viewport:{width:1280,height:900},deviceScaleFactor:1,javaScriptEnabled:true,serviceWorkers:'block'});
  const failures = [];
  page.on('pageerror',e=>failures.push(e.message));
  await page.route('**/*', async route => {
   const url = new URL(route.request().url());
   const name = decodeURIComponent(url.pathname.slice(ROOT.pathname.length));
   const local = path.resolve(site,name);
   if(url.origin!==ROOT.origin || !url.pathname.startsWith(ROOT.pathname) ||
      !local.startsWith(site+path.sep) || route.request().method()!=='GET'){
    failures.push(url.href); return route.abort();
   }
   try {
    const body=await fs.readFile(local);
    return route.fulfill({body,contentType:TYPES[path.extname(local).slice(1)]||'application/octet-stream'});
   } catch(error){failures.push(url.href+' '+error.code);return route.abort();}
  });
  await page.goto(new URL('catalog.html',ROOT).href,{waitUntil:'networkidle'});
  const stats = await page.evaluate(async mode => {
   const covers = [...document.querySelectorAll('.catalog-case img')];
   const cases = [...document.querySelectorAll('.catalog-case')];
   if (!covers.length || covers.length!==cases.length) throw Error('Missing case covers');
   let encoded = 0;
   for (const image of document.images) await image.decode();
   if(mode==='compact')for(const image of covers){
    if(!new URL(image.currentSrc).pathname.endsWith('.webp')) continue;
    const canvas=document.createElement('canvas');
    canvas.width=image.naturalWidth;
    canvas.height=image.naturalHeight;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(image,0,0);
    const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    for(let i=3;i<data.length;i+=4)if(data[i]!==255)throw Error('Refusing to flatten a transparent case cover');
    const jpeg=canvas.toDataURL('image/jpeg',0.94);
    if(!jpeg.startsWith('data:image/jpeg;base64,'))throw Error('JPEG encoder unavailable');
    image.closest('picture')?.querySelectorAll('source').forEach(source=>source.remove());
    image.removeAttribute('srcset');
    image.src=jpeg;
    await image.decode();
    encoded++;
   }
   await document.fonts.ready;
   return { count:covers.length, encoded };
  },mode);
  assert.deepEqual(failures,[]);
  await page.pdf({path:target,preferCSSPageSize:true,printBackground:true,tagged:true,outline:true});
  assert.deepEqual(failures,[]);
  console.log(JSON.stringify({ ...stats, bytes:(await fs.stat(target)).size }));
 } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
