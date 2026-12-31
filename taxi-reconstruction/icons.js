const paths={
  cube:'M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5',
  plan:'M9 3H4a1 1 0 0 0-1 1v5M15 3h5a1 1 0 0 1 1 1v5M21 15v5a1 1 0 0 1-1 1h-5M9 21H4a1 1 0 0 1-1-1v-5M8 8h8v8H8z',
  route:'M6 17a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM18 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5ZM8.5 19.5h8a3.75 3.75 0 1 0 0-7.5h-9a3.75 3.75 0 1 1 0-7.5h8',
  reset:'M20 9a8 8 0 1 0-1 8M20 3v6h-6M12 10a2 2 0 1 0 0 4 2 2 0 1 0 0-4',
  restart:'M4 10a8.3 8.3 0 1 1 .8 6M4 4v6h6',turn:'M3 9h18m-5-5 5 5-5 5M7 21v-3a9 9 0 0 1 9-9',
  merge:'M3 6h18m-4-4 4 4-4 4M3 19h4c6 0 4-10 10-10',
  both:'M5 3v3a6 6 0 0 0 6 6h10m-5-5 5 5-5 5M5 21v-3a6 6 0 0 1 6-6',
  tune:'M3 7h3m5 0h10M3 17h10m5 0h3M8.5 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5Zm7 10a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5Z',
  info:'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM12 11v6M12 7v.25',
  target:'M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16Zm0-2v5m0 10v5M2 12h5m10 0h5M12 12h.1',
  dent:'M9.5 3a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13Zm5 11.5L21 21M6 10l2-2 2 3 2-2',
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  plus:'M5 12h14M12 5v14',minus:'M5 12h14',close:'M5 5l14 14m0-14L5 19',
  play:'M7 4.5v15L20 12z',pause:'M6 5h4v14H6zM14 5h4v14h-4z'
};
export const icon=k=>'<svg width="20" height="20" viewBox="0 0 24 24" fill="'+(['pause','play'].includes(k)?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[k]+'"/></svg>';
