const numbers = new Set(['cap_min','cap_max','price_min','price_max','change_min','change_max','volume_min','pe_min','pe_max','yield_min','within_pct','score_min']);
const enums = {horizon:['trade','invest'],position:['high','low'],sentiment:['positive','neutral','negative'],liquid:['yes'],preset:['score','dividend','momentum','value']};
/** Parse only explicit, bounded string filters. No user ID comes from the form. */
export function parseSavedScreen(form) {
  const rawName=form.get('name');
  const name=typeof rawName === 'string' ? rawName.trim() : '';
  if (!name || name.length>80 || /[\u0000-\u001f\u007f]/.test(name)) throw new Error('Invalid screen name');
  const filters={};
  for (const [key,raw] of form.entries()) {
    if (key==='name' || key.startsWith('$ACTION_')) continue;
    if (key in filters || typeof raw!=='string') throw new Error('Invalid screen filter');
    const value=raw.trim(); if (!value) continue;
    if (key==='sector'||key==='q') {
      if (value.length>100 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Invalid screen filter');
    } else if (numbers.has(key)) {
      if (!/^-?\d{1,15}(?:\.\d{1,4})?$/.test(value) || !Number.isFinite(Number(value)) || (Number(value)<0 && !key.startsWith('change_'))) throw new Error('Invalid screen filter');
    } else if (!(key in enums) || !enums[key].includes(value)) throw new Error('Invalid screen filter');
    filters[key]=value;
  }
  return {name,filters};
}
