const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');
const base=process.env.ACCOUNT_APP_URL||'http://127.0.0.1:8766';
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    let state={style:{claude_background:'thought',image_brightness:112,image_saturation:85,image_fade:12},busy:false,claude:{status:'ok',stale:false,token_usage:{status:'ok',today:{tokens:2362441260,cost_usd:899.53285},week:{tokens:3428385686,cost_usd:1392.562672}},active_account_id:'2',accounts:Array.from({length:3},(_,i)=>({id:String(i+1),label:['jackey2','jackey','账号 3'][i],status:'ok',updated_at:Date.now()/1000,subscription_type:'Max',usage:{five_hour:{utilization:20+i*10,resets_at:Date.now()/1000+7200},seven_day:{utilization:44,resets_at:Date.now()/1000+86400},seven_day_fable:{utilization:12,resets_at:Date.now()/1000+90000}}}))}};
    state.realtime_agents={status:'ok',claude:6,codex:3,claude_tokens_per_second:999999,
      codex_tokens_per_second:1200000,tokens_per_second:2199999,
      peaks:{today:{claude:9,codex:4,total:11},week:{claude:14,codex:6,total:18}}};
    await page.route('**/api/session',r=>r.fulfill({json:{token:'test'}}));
    await page.route('**/api/app-state',r=>r.fulfill({json:{...state,realtime_agents:{...state.realtime_agents,updated_at:Date.now()/1000}}}));
    let requests=0,release;
    await page.route('**/api/switch',async r=>{requests++;assert.equal(r.request().headers()['x-app-token'],'test');const id=r.request().postDataJSON().account_id;await new Promise(resolve=>release=resolve);state.claude.active_account_id=id;await r.fulfill({json:{ok:true,account_id:id,state}});});
    fs.mkdirSync('runtime/account-app-validation',{recursive:true});
    for(const [w,h] of [[1280,720],[720,1280],[390,844],[390,420]]){
      await page.setViewportSize({width:w,height:h});await page.goto(base);await page.waitForFunction(()=>document.querySelectorAll('.account-hit:not(:disabled)').length===3);await page.evaluate(()=>document.fonts.ready);
      await page.locator('.account-wallpaper img').evaluate(img=>img.decode());
      for(const card of await page.locator('.account-card').all()){
        const box=await card.boundingBox();assert(box.x>=0&&box.y>=0&&box.x+box.width<=w+1&&box.y+box.height<=h+1,JSON.stringify(box));
        assert(box.width>=44&&box.height>=44);
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth||document.documentElement.scrollHeight>innerHeight),false);
      assert.equal(await page.locator('.claude-token-amount').allTextContents().then(x=>x.join(',')),'2.4B,—,3.4B,—,—');
      assert.deepEqual(await page.locator('.claude-token-label').allTextContents(),['今日 Token','昨日 Token','本周 Token','上周 Token','本月 Token']);
      assert.equal(await page.locator('.claude-token-cost').count(),0);
      assert.doesNotMatch(await page.locator('.claude-token-summary').evaluate(e=>e.outerHTML),/claude-token-cost|cost_usd|≈|[\$]|USD|美元|美金|金额|价格|折算/i);
      assert(!/\d+\s*个/.test(await page.locator('.claude-head').innerText()));
      const card=page.locator('.rt-card');
      assert.deepEqual(await card.locator('.rt-label').allTextContents(),
        ['Claude 工作中 Agent','Codex 工作中 Agent','Claude 实时 Token','Codex 实时 Token']);
      assert.deepEqual(await card.locator('.rt-value').allTextContents(),['6','3','1000.0Ktok/s','1.2Mtok/s']);
      assert.doesNotMatch(await card.innerText(),/60\s*秒|平均/);
      const bounds=await card.boundingBox(),feedback=await page.locator('#feedback').boundingBox();
      assert(bounds.x>=0&&bounds.x+bounds.width<=w&&bounds.y+bounds.height<=feedback.y);
      const canvas=await page.locator('#display').boundingBox();
      assert(Math.abs(bounds.width-(w>h?880:400*canvas.width/720))<0.1);
      assert(await card.locator('.rt-item').evaluateAll(items=>items.every(item=>{
        const [label,value]=Array.from(item.children,e=>e.getBoundingClientRect());
        return value.right<=item.getBoundingClientRect().right&&
          (innerWidth>innerHeight?label.bottom<=value.top:label.right<=value.left);
      })));
      await page.screenshot({path:`runtime/account-app-validation/${w}x${h}.png`});
    }
    await page.click('.token-detail-trigger');
    const dialog=page.locator('dialog[open]');
    assert.deepEqual(await dialog.locator('.peak th').allTextContents(),['峰值 Agent','Claude','Codex','合计','本日峰值','本周峰值']);
    assert.deepEqual(await dialog.locator('.peak td').allTextContents(),['9','4','11','14','6','18']);
    assert.equal(await dialog.locator('.peak-note').innerText(),'合计为同一时刻 Claude+Codex 之和的最大值');
    assert(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth&&e.scrollHeight<=e.clientHeight));
    const handle=await dialog.elementHandle();
    state.realtime_agents.peaks.today.total=12;
    state.claude.token_usage.today.tokens=88e6;
    await page.waitForFunction(()=>document.querySelector('dialog .peak td:last-child')?.innerText==='12'
      &&document.querySelector('dialog td:last-child')?.innerText==='88.0M',null,{timeout:6000});
    assert(await handle.evaluate(e=>e.open&&e.isConnected&&e.querySelector('button')===document.activeElement));
    await dialog.locator('button').click();
    assert.equal(requests,0);
    await page.getByRole('button',{name:'切换到账号 3',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#feedback').textContent==='正在切换账号…');
    assert.equal(await page.locator('.account-hit:disabled').count(),3);
    assert.equal(requests,1);release();
    await page.waitForFunction(()=>document.querySelector('[data-account-id="3"]').getAttribute('aria-pressed')==='true');
    await page.locator('[data-account-id="1"]').focus();
    await page.waitForTimeout(2200);
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.accountId),'1');
    await page.route('**/api/switch',r=>r.fulfill({status:409,json:{error:'账号登录已失效，请重新登录。'}}));
    await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#feedback').dataset.error==='true');
    assert.equal(await page.locator('[data-account-id="3"]').getAttribute('aria-pressed'),'true');
    state.claude.stale=true;
    await page.waitForFunction(()=>document.querySelectorAll('.account-hit:disabled').length===3);
    assert.deepEqual(errors,[]);
    console.log('Passed: 4 sizes, split rates, live dialog, 3 accounts, successful switch, busy lock, keyboard/focus, failed switch and stale data.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
