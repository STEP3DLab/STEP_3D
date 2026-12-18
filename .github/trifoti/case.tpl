<!doctype html>
<html lang="ru">
<head><meta name="format-detection" content="telephone=no">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>@@name@@ — @@kind@@ · ТРИФОТИ</title>
<meta name="description" content="@@intro@@">
<link rel="canonical" href="@@url@@"><link rel="icon" href="mark.webp">
<meta property="og:type" content="article"><meta property="og:locale" content="ru_RU">
<meta property="og:site_name" content="ТРИФОТИ"><meta property="og:url" content="@@url@@">
<meta property="og:title" content="@@name@@ · ТРИФОТИ">
<meta property="og:description" content="@@intro@@">
<meta property="og:image" content="@@image@@"><meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="@@caption@@">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="@@image@@">
<meta name="theme-color" content="#080808">
<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<script type="application/ld+json">@@schema@@</script>
<style>
@font-face{font-family:Mont;src:url(mont-latin.woff2);font-weight:200 800;font-display:swap}
@font-face{font-family:Mont;src:url(mont-cyrillic.woff2);font-weight:200 800;font-display:swap;unicode-range:U+0400-045F,U+0490-0491,U+2116}
*{box-sizing:border-box}html{scroll-padding-top:78px}body{margin:0;background:#0b0b0b;color:white;font:470 16px/1.55 Mont,Arial,sans-serif;letter-spacing:-.018em}
header,nav,footer,.row,.logo,.cta{display:flex;align-items:center}
header,footer,nav{justify-content:space-between;gap:16px}
header{background:black;position:sticky;top:0;z-index:2;padding:0 3vw;height:58px;font-size:13px;font-weight:560}
.logo{position:absolute;left:50%;transform:translateX(-50%);font-size:18px;gap:8px;letter-spacing:-.05em;font-weight:740}
.logo img{width:30px;height:30px}a,button{cursor:pointer;text-decoration:none;color:inherit;font:inherit;border:0;background:none;padding:0}a:hover,button:hover{color:#abcbff}
.cta{background:#0047d7;color:white;border-radius:60px;justify-content:center;padding:0 21px;min-height:46px;font-size:14px;font-weight:570}
.cta:hover{background:#1359ec;color:#fff}header .cta{min-height:36px;font-size:13px}
main,footer{width:min(92%,1540px);margin:auto}nav{font-size:14px;padding:26px 0;color:#ddd}button{min-height:40px}
.hero{display:grid;grid-template-columns:1.12fr 1fr;align-items:center;gap:5vw;margin-bottom:clamp(35px,6vw,96px)}
figure,h1,h2,p{margin:0}figure img{width:100%;display:block;background:#191919}
.hero img{height:clamp(420px,65vh,820px);object-fit:cover}
.hero .portrait img{object-fit:contain;background:#121212}
figcaption,.note{font-size:13px;color:#bcbcbc;margin-top:11px}
h1,h2{font-weight:550;line-height:1.06;letter-spacing:-.055em;text-wrap:balance}
h1{font-size:clamp(41px,4.8vw,82px);margin:20px 0 24px}
h2{font-size:clamp(27px,2.45vw,49px)}
p{font-size:clamp(16px,1.32vw,24px);max-width:53ch;color:#e0e0df;text-wrap:pretty}
.row{gap:18px;flex-wrap:wrap;font-size:14px;margin-top:27px}
.story{display:grid;grid-template-columns:1fr 1.3fr;gap:5vw;padding:35px 0;border-top:1px solid #383838}
.photos{display:flex;gap:14px;flex-wrap:wrap;margin:14px 0 48px}
.photos figure{flex:1 1 330px}.photos img{height:clamp(340px,43vw,750px);object-fit:contain;background:#121212}
footer{border-top:1px solid #444;padding:27px 0 42px;flex-wrap:wrap;font-size:14px}
.end{padding:0 0 60px}
@media(max-width:760px){
 header{font-size:12px;height:56px}.logo{font-size:10px;gap:2px;flex-direction:column}.logo img{width:26px;height:26px}
 header .cta{font-size:12px;padding-inline:13px}main,footer{width:91%}nav{padding:10px 0;font-size:13px}
 .hero,.story{display:block}.hero img{height:clamp(267px,77vw,460px)}.hero figcaption{display:none}
 .hero .note{margin-top:24px}.story{padding:24px 0}.story h2{margin-bottom:16px}h1{font-size:clamp(34px,9vw,48px);margin:12px 0 16px}.row{margin-top:17px;gap:14px}.row .cta{width:100%}.photos img{height:auto}.photos{margin-bottom:30px}.end{padding-bottom:32px}
}
@@case_styles@@</style></head>
<body>
<header><span class="phonePending">8 495 99999… <small>· звонки пока недоступны</small></span><a class="logo" href="./"><img src="mark.webp" alt="">ТРИФОТИ</a><a class="cta" href="./?case=@@id@@#request-project">Связаться</a></header>
<main>
<nav><a href="./#showcase">Все проекты</a><button id="share">Скопировать ссылку</button></nav>
<article>
<div class="hero">
<figure id="photo-1" class="@@portrait@@"><a href="@@gallery@@"><img src="@@cover@@" alt="@@caption@@" fetchpriority="high"></a><figcaption>@@caption@@</figcaption></figure>
<div><div class="note">@@place@@ · @@status@@</div><h1>@@name@@</h1><p>@@intro@@</p><div class="note">@@credit@@</div>
<div class="row"><a href="@@gallery@@" class="cta">@@view@@</a><a href="#story">@@story_link@@</a></div></div>
</div>
<section id="story" class="story"><h2>Задача</h2><p>@@task@@</p></section>
<section class="story"><h2>Что сделали</h2><p>@@work@@</p></section>
@@process@@<div class="photos">@@photos@@</div>
<section class="story"><h2>Материалы и технология</h2><p>@@tech@@</p></section>
<section class="story"><h2>Результат</h2><p>@@result@@</p></section>
@@next_step@@<div class="row end"><a class="cta" href="./?case=@@id@@#request-project">Обсудить похожий проект</a><a href="./?case=@@id@@#request-assistant">Составить заявку</a></div>
</article></main>
<footer><a href="./">ТРИФОТИ</a><a href="mailto:@@email@@">Почта ТРИФОТИ</a><span class="phonePending">8 495 99999… <small>· звонки пока недоступны</small></span><a href="@@next@@">Далее · @@nextname@@</a></footer>
<script>
const current=new URL(location.href),ref=current.searchParams.get('ref');
if(/^A[0-9A-F]{8}$/i.test(ref||''))document.querySelectorAll('a').forEach(a=>{const u=new URL(a.href);if(u.origin===current.origin&&u.protocol==='https:'){u.searchParams.set('ref',ref);a.href=u.href}});
const share=document.getElementById('share');
share.onclick=async()=>{try{await navigator.clipboard.writeText(current.href);share.textContent='Ссылка скопирована';setTimeout(()=>share.textContent='Скопировать ссылку',2300)}catch{prompt('Скопируйте ссылку',current.href)}};
</script></body></html>
