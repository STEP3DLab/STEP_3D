import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function catalogPdfManifest(site){
 const bytes = name => readFileSync(new URL(name,site));
 const html = bytes('catalog.html').toString('utf8');
 const names = [...new Set(['catalog.html','portfolio-resources.css','catalog.js',...[...html.matchAll(/<img\b[^>]*?\bsrc="([^"]+)"/g)].map(match=>match[1])])].sort();
 return { inputs:Object.fromEntries(names.map(name=>[name,hash(bytes(name))])), pdf:hash(bytes('trifoti-catalog.pdf')) };
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 const manifest=new URL('./catalog-pdf-manifest.json',import.meta.url);
 writeFileSync(manifest,JSON.stringify(catalogPdfManifest(new URL('../dist/',import.meta.url)),null,2)+'\n');
}
