const {chromium,webkit}=require(process.env.PLAYWRIGHT_MODULE||process.env.HOME+'/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
const {planHousehold}=require(process.cwd()+'/public/member-tools');
const plan=planHousehold({householdType:'with_partner',moneySplit:'separate',income:[{who:'me',label:'Sample workshop',amount:3200,frequency:'monthly'},{who:'partner',label:'Sample shop',amount:1800,frequency:'monthly'}],billsMonthly:2100,debts:[{name:'Sample card',who:'me',balance:4500,minimum:100,interestRate:19},{name:'Sample loan',who:'shared',balance:7000,minimum:180,interestRate:6}],cashSavings:500});
const {inputs,...storedPlan}=plan;
const snapshot={createdAt:'2026-09-01T12:00:00Z',answers:inputs,plan:storedPlan};
(async()=>{fs.mkdirSync('docs/v32-review',{recursive:true});const browser=process.env.BROWSER==='webkit'?await webkit.launch():await chromium.launch({channel:'chrome'});
try{for(const width of process.env.WIDTHS?process.env.WIDTHS.split(',').map(Number):process.env.QUICK?[1440]:[390,1440,320,768,1024])for(const theme of process.env.THEMES?process.env.THEMES.split(','):['dark','light']){
const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'no-preference',hasTouch:width<700,...(width===1440&&theme==='dark'&&process.env.BROWSER!=='webkit'?{recordVideo:{dir:'docs/v32-review',size:{width:1440,height:900}}}:{})}),errors=[];let saved=null,fail=false;
page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message)});
await page.addInitScript(()=>{window.welcomeFlash=false;new MutationObserver(()=>{if(document.querySelector('#wizard.open')||document.querySelector('#myPlanHome .plan-welcome'))window.welcomeFlash=true}).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['class']})});
await page.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='http://127.0.0.1:3473')return r.abort();
if(u.pathname==='/api/member/session'){const response=await r.fetch(),data=await response.json();data.member.onboarding={};return r.fulfill({json:data})}
if(u.pathname==='/api/member/snapshot')return r.fulfill({json:{snapshot,started:process.env.LONG?{...snapshot,createdAt:'2025-08-01T12:00:00Z'}:snapshot}});
if(u.pathname==='/api/member/checkins'){
 if(r.request().method()==='POST'){if(fail)return r.fulfill({status:503,json:{error:'Try again'}});const response=await r.fetch();saved=(await response.json()).checkin;return r.fulfill({response})}
 return r.fulfill({json:{checkins:[{month:'2026-10-01',debtTotal:11000,savingsTotal:900,sideIncome:0},{month:'2026-11-01',debtTotal:10500,savingsTotal:1250,sideIncome:250},...(saved?[saved]:[])]}})}
return r.continue()});
await page.goto('http://127.0.0.1:3473/surplus-member.html');await page.locator('.ios-summary').waitFor({timeout:8000}).catch(async e=>{console.log(await page.locator('#myPlanHome').innerText());throw e});await page.waitForTimeout(1000);assert.equal(await page.evaluate(()=>window.welcomeFlash),false,'existing snapshot must not flash the welcome wizard');
await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
assert.match(await page.locator('#section-home .greet').innerText(),/Alex/);
assert.equal(await page.locator('.v3-quick').isVisible(),false);
for(const id of ['home','money','debt','progress','modules','community','spreadsheets']){
await page.evaluate(id=>navigateTo(id),id);await page.waitForTimeout(650);
const over=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);if(over)console.log(await page.evaluate(()=>Array.from(document.querySelectorAll('.section.active *')).filter(n=>n.getBoundingClientRect().right>innerWidth+1).slice(0,10).map(n=>[n.className,n.getBoundingClientRect().width])));assert.equal(over,false,id+' overflow '+width);
assert.ok(await page.locator('#section-'+id).isVisible());
if(id==='money'){
 assert.match(await page.locator('#moneyPlan').innerText(),/Sample workshop/);
 const allocation=page.locator('#moneyPlan .ios-money>.ios-tile [data-allocation]');
 await allocation.locator('button[data-category]').first().focus();await page.keyboard.press('ArrowRight');await page.waitForTimeout(230);
 assert.equal(await allocation.locator('circle[aria-pressed=true]').getAttribute('data-category'),'1');
 assert.equal(await allocation.locator('[data-allocation-amount]').textContent(),'$280');
 assert.equal(await allocation.locator('circle[data-part="0"]').evaluate(el=>getComputedStyle(el).opacity),'0.22');
 await page.locator('#moneyPlan details>summary').click();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'expanded details overflow');
 const bars=page.locator('.snapshot-person-svg');await bars.scrollIntoViewIfNeeded();await bars.focus();await page.keyboard.press('End');
 assert.match(await bars.locator('..').locator('.mini-chart-tip').innerText(),/Household.*11,500/);
 await page.locator('#moneyPlan details>summary').click();
 await allocation.locator('button[data-category]').first().click();await page.waitForTimeout(230);
 assert.match(await allocation.locator('[data-allocation-label]').innerText(),/Bills/);
}
if(id==='debt')assert.match(await page.locator('#debtPlan').innerText(),/Sample card/);
if(id==='progress'){
await page.locator('.inspect-plot').scrollIntoViewIfNeeded();await page.waitForTimeout(900);
await page.evaluate(()=>window.motionSVG=document.querySelector('.inspect-plot svg'));
const plot=page.locator('.inspect-plot'),bounds=await plot.boundingBox();
await page.mouse.move(bounds.x+bounds.width*.1,bounds.y+bounds.height*.5);
await page.mouse.move(bounds.x+bounds.width*.6,bounds.y+bounds.height*.5);
assert.ok(await page.evaluate(()=>motionSVG===document.querySelector('.inspect-plot svg')),'inspection must retain SVG');
assert.ok((await page.locator('.inspect-tip').innerText()).includes('$'));
const selectedMetric=await page.locator('[data-inspect-metric][aria-pressed=true]').getAttribute('data-inspect-metric');
await page.locator('[data-inspect-metric][aria-pressed=true]').click();
assert.ok(await page.evaluate(()=>motionSVG===document.querySelector('.inspect-plot svg')),'unchanged metric must not redraw');
for(const metric of ['debt','savings','net']){
 await page.locator('[data-inspect-metric="'+metric+'"]').click();await page.waitForTimeout(850);
 await plot.focus();await page.keyboard.press('ArrowLeft');
 assert.match(await page.locator('.inspect-status').innerText(),/2026/);
}
for(const button of await page.locator('[data-inspect-range]').all()){await button.click();await page.waitForTimeout(120)}
if(await page.locator('[data-inspect-range="all"]').count())await page.locator('[data-inspect-range="all"]').click();await page.waitForTimeout(900);
await page.locator('.inspect-plot').scrollIntoViewIfNeeded();await page.locator('.inspect-plot').focus();await page.keyboard.press('ArrowLeft');await page.keyboard.press('Escape');
if(width===390&&theme==='dark'&&process.env.BROWSER!=='webkit'){
 const cdp=await page.context().newCDPSession(page);
 const b=await plot.boundingBox(), y=b.y+b.height*.5;
 const touch=(type,x,yy)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y:yy}]});
 await touch('touchStart',b.x+b.width*.15,y);
 for(let step=1;step<=6;step++){await touch('touchMove',b.x+b.width*(.15+step*.12),y);await page.waitForTimeout(25)}
 await touch('touchEnd',0,0);
 assert.ok(await page.locator('.inspect-tip').isVisible(),'horizontal drag inspects');
 const initial=await page.evaluate(()=>scrollY);
 await touch('touchStart',b.x+b.width*.5,y);
 for(let step=1;step<=5;step++){await touch('touchMove',b.x+b.width*.5,y-step*22);await page.waitForTimeout(30)}
 await touch('touchEnd',0,0);await page.waitForTimeout(180);
 const after=await page.evaluate(()=>scrollY);
 if(after<=initial+15)console.log('TOUCH DIAGNOSTIC',await page.evaluate(()=>({scrollY,body:document.body.className,overflow:getComputedStyle(document.body).overflow,viewport:innerHeight,plot:document.querySelector('.inspect-plot').getBoundingClientRect().toJSON(),scrollHeight:document.scrollingElement.scrollHeight,touch:getComputedStyle(document.querySelector('.inspect-plot')).touchAction})),{initial,after,b,y});
 assert.ok(after>initial+15,'vertical chart gesture scrolls page');
 await cdp.detach();
}
await plot.focus();await page.keyboard.press('End');await page.waitForTimeout(250);
await page.locator('.inspect-readout').click();assert.ok(await page.locator('#planSheet').isVisible());await page.keyboard.press('Escape');assert.ok(await page.locator('#planSheet').isHidden());
await page.evaluate(()=>document.activeElement.blur());
const labelBounds=await plot.locator('.inspect-xlabel').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()).sort((a,b)=>a.left-b.left));
for(let i=1;i<labelBounds.length;i++)assert.ok(labelBounds[i].left>=labelBounds[i-1].right+2,'x axis labels must not overlap');
const yLabels=await plot.locator('.inspect-ylabel').allTextContents();assert.equal(new Set(yLabels).size,yLabels.length,'axis ticks must not have duplicate rounded labels');
}
if(false&&width===1440&&id==='home')console.log(await page.evaluate(()=>({scrollY,app:document.querySelector('.app').getBoundingClientRect().y,main:document.querySelector('.main').getBoundingClientRect().y,children:[...document.body.children].filter(el=>el.getBoundingClientRect().height>100).slice(0,7).map(el=>[el.id,el.className,getComputedStyle(el).position,el.getBoundingClientRect().y,el.getBoundingClientRect().height])})));
if(id==='money')await page.evaluate(()=>scrollTo(0,0));
await page.waitForTimeout(240);
if(width===390||width===1440)await page.screenshot({path:'docs/v32-review/'+(process.env.BROWSER==='webkit'?'webkit-':'')+width+'-'+theme+'-'+id+'.png'});
}
if(width<700){await page.locator('#mobileMoreTrigger').click();await page.waitForTimeout(100);assert.ok(await page.locator('#mobileMoreOverlay').isVisible());await page.locator('.mobile-more-close').click();assert.ok(await page.locator('#mobileMoreOverlay').isHidden())}
if(width===390&&theme==='dark'){
 await page.evaluate(()=>navigateTo('progress'));await page.waitForTimeout(300);
 const field=page.locator('[name="debtTotal"]');await field.fill('invalid');
 await page.locator('[data-checkin-next]').click();assert.ok(await page.locator('#checkinError').isVisible());await field.fill('10000');
 await page.locator('[data-checkin-next]').click();await page.locator('[name="savingsTotal"]').fill('1400');
 assert.ok(await page.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('surplus-checkin-draft:alex%40localhost.test:'))));
 await page.evaluate(()=>SurplusPlanHome.reload());await page.locator('[name="debtTotal"]').waitFor();
 assert.equal(await page.locator('[name="debtTotal"]').inputValue(),'10000');
 assert.equal(await page.locator('[name="savingsTotal"]').inputValue(),'1400');
 await page.locator('[data-checkin-next]').click();
 for(let n=0;n<4;n++)await page.locator('[data-checkin-next]').click();
 fail=true;await page.locator('#checkinForm [type="submit"]').click();await page.locator('#checkinError').waitFor();assert.equal(await page.locator('#checkinForm [type="submit"]').innerText(),'Save this month');
 fail=false;await page.locator('#checkinForm [type="submit"]').click();await page.locator('.checkin-complete').waitFor();assert.ok(saved);await page.evaluate(()=>navigateTo('home'));assert.ok(!await page.evaluate(()=>document.body.classList.contains('checkin-open')));
}
await page.evaluate(()=>{for(const id of ['money','debt','progress','modules','home','community','home'])navigateTo(id)});await page.waitForTimeout(400);assert.equal(await page.locator('.section.active').getAttribute('id'),'section-home');assert.equal(await page.evaluate(()=>document.querySelector('.app').getBoundingClientRect().y),0);
await page.evaluate(()=>{
 const value=document.createElement('div');value.id='motion-probe';value.textContent='$1,234.56';document.body.append(value);
 SurplusMotion.number(value,'-$9,876.54');
 if(value.querySelector('.motion-sr').textContent!=='-$9,876.54')throw Error('final value must be immediately accessible');
 const active=value.getAnimations({subtree:true});if(!active.length)throw Error('changing digits should animate');
 SurplusMotion.number(value,'-$9,876.54');
 if(!active.every(a=>value.getAnimations({subtree:true}).includes(a)))throw Error('unchanged value replayed');
});
await page.emulateMedia({reducedMotion:'reduce'});await page.evaluate(()=>navigateTo('home'));await page.waitForTimeout(60);
assert.equal(await page.locator('#motion-probe').evaluate(el=>el.getAnimations({subtree:true}).length),0,'live reduced motion cancels digit animation');
await page.locator('#motion-probe').evaluate(el=>el.remove());
assert.equal(await page.locator('#section-home').evaluate(el=>el.getAnimations().length),0);
assert.deepEqual(errors,[]);await page.evaluate(()=>{
 const value=document.createElement('div');value.id='motion-probe';value.textContent='$1,234.56';document.body.append(value);
 SurplusMotion.number(value,'-$9,876.54');
 if(value.querySelector('.motion-sr').textContent!=='-$9,876.54')throw Error('final accessible value unavailable');
 SurplusMotion.number(value,'-$9,876.54');
 if(value.getAnimations({subtree:true}).length)throw Error('reduced motion did not stop digits');
 value.remove();
});
const video=page.video();await page.close();if(video){await video.saveAs('docs/v32-review/motion-desktop.webm');await video.delete();}console.log(width,theme,'PASS');
}}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
