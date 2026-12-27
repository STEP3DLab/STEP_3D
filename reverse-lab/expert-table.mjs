// Display state only. Rows, labels, diagnostics and exported reports remain authoritative in the caller.
export function expertPageView(rows,filter='all',page=1,size=20){
 if(!Array.isArray(rows)||!Number.isInteger(size)||size<1||size>100)throw Error('Invalid expert table input');
 const statuses=['all','observed','missing','boundary','planned'];
 if(!statuses.includes(filter))filter='all';
 const match=rows.map((row,index)=>({row,index})).filter(({row})=>filter==='all'||(row.status??'planned')===filter);
 const pages=Math.max(1,Math.ceil(match.length/size)),current=Math.min(pages,Math.max(1,Number.isFinite(page)?Math.trunc(page):1)),first=(current-1)*size;
 return{filter,page:current,pages,total:rows.length,matched:match.length,first:match.length?first+1:0,last:Math.min(match.length,first+size),rows:match.slice(first,first+size)};
}
