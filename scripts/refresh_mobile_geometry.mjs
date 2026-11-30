import assert from 'node:assert/strict';
export class MobileGeometryError extends Error{constructor(code,geometry){super(`Phone header ${code}: ${JSON.stringify(geometry)}`);this.code=code;}}
export function assertMobileGeometry(g){
 for(const key of ['header','account','refresh','brand','status'])assert.ok(g[key]&&g[key].width>0&&g[key].height>0,`Missing visible phone ${key}`);
 if(g.account.bottom+8>g.refresh.top+1)throw new MobileGeometryError('account-refresh-gap',g);
 for(const key of ['account','refresh']){const r=g[key],h=g.header;if(r.left<h.left-1||r.right>h.right+1||r.top<h.top-1||r.bottom>h.bottom+1)throw new MobileGeometryError('header-containment',g);assert.ok(r.width>=44&&r.height>=44,`${key} must be a 44px target`);assert.equal(g.hits[key],true,`${key} center must hit its own control`);}
 assert.ok(Math.abs((g.brand.top+g.brand.bottom)/2-(g.account.top+g.account.bottom)/2)<=1,'Brand and account must share row one');assert.ok(g.brand.right<=g.account.left+1,'Brand must be beside the account');assert.ok(g.status.top>=g.account.bottom+7,'Live status must be in row two');assert.ok(g.scrollWidth<=391,'No page-wide horizontal overflow');
 return g;
}
export async function inspectMobileHeader(page){
 await page.locator('.mobile-header .refresh-status time').waitFor({state:'visible'});
 await page.locator('.mobile-header>.brand').waitFor({state:'visible'});
 const g=await page.evaluate(()=>{
  const select=s=>{const e=document.querySelector(s);if(!e)throw Error(`Missing fixture geometry control ${s}`);return e;};
  const header=select('.mobile-header'),account=select('.mobile-account summary'),refresh=select('.refresh-toolbar-mobile .refresh-button'),brand=select('.mobile-header>.brand'),status=select('.refresh-toolbar-mobile .refresh-status');
  const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
  const hit=e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));};
  return {header:rect(header),account:rect(account),refresh:rect(refresh),brand:rect(brand),status:rect(status),hits:{account:hit(account),refresh:hit(refresh)},scrollWidth:document.documentElement.scrollWidth};
 });
 console.log(JSON.stringify({phoneGeometry:{route:new URL(page.url()).pathname,...g}}));return assertMobileGeometry(g);
}
