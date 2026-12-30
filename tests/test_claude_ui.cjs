const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const fixed=Date.now();class FixedDate extends Date{static now(){return fixed;}}
const sandbox={window:{},Intl,Date:FixedDate};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/claude.js'),'utf8'),sandbox);
const {single,overview,overviewPage,used,remaining,reset,activeAccount,formatTokens}=sandbox.window.TurzxClaude;
const now=fixed/1000;
const account=(id,utilization)=>({id,label:`账号 ${id}`,email:`a•••${id}@example.com`,subscription_type:'Max',updated_at:now,status:'live',slot:{start:'07:00',end:'12:00'},usage:{five_hour:{utilization,resets_at:now+3600},seven_day:{utilization:43,resets_at:now+86400},seven_day_fable:{utilization:12.5,resets_at:now+90000}}});
const data={accounts:[account('a',99),account('b',30),account('c',0)],active_account_id:'b',status:'live'};
assert.equal(activeAccount(data).id,'b');
assert.equal(used({utilization:0}),0);assert.equal(used({utilization:100}),100);
assert.equal(remaining({utilization:30}),70);
for(const value of [null,undefined,'99',NaN,Infinity,-1,101])assert.equal(used({utilization:value}),null);
assert.equal(reset({resets_at:now+3660}),'1小时1分后重置');
assert.equal(reset({resets_at:now+90000}),'1天1小时后重置');
assert.equal(reset({resets_at:new Date(fixed+60000).toISOString()}),'1分后重置');
for(const resets_at of [null,undefined,'bad',now,now-3600])assert.equal(reset({resets_at}),'');
assert.match(single(data),/30<small>%/);assert.doesNotMatch(single(data),/70<small>%/);
assert.doesNotMatch(single(data),/账号 a/);
assert.equal((overview(data).match(/<article/g)||[]).length,3);
assert.equal((overview(data).match(/active-account-badge/g)||[]).length,1);
assert.equal((overview(data).match(/class="claude-value"/g)||[]).length,9);
assert.equal((overview(data).match(/Fable · 7d/g)||[]).length,6); // heading + meter label
assert.match(overview(data),/aria-valuenow="99"/);
assert.match(overview(data),/width:99%/);
assert.match(overview(data),/0<small>%/);
assert.match(overview(data),/12.5<small>%/);
assert.match(overview(data),/account-wallpaper/);
const stale=structuredClone(data);stale.stale=true;stale.accounts[0].stale=true;stale.accounts[0].error='额度待刷新。';stale.error='数据待刷新';
const forbidden=/上次读取|充值时间|计划时段|北京|数据待刷新|额度待刷新|剩余|重置时间未提供|窗口|已使用|多账号|account-number|账号 [abc]|@example\.com/;
for(const render of [single,overview]){
 for(const state of [data,stale])assert.doesNotMatch(render(state,true),forbidden);
 assert.match(render(stale),/1小时后重置/);
 assert.doesNotMatch(render(stale).replace(/<[^>]*>/g,''),/cswap/i);
}
const statusText=html=>[...html.matchAll(/<span class="account-status[^"]*">([^<]*)<\/span>/g)].map(m=>m[1]);
for(const render of [single,overview]){
 assert.doesNotMatch(render(stale),/旧数据/);
 assert.doesNotMatch(render(data,true),/旧数据/);
 assert.doesNotMatch(render(stale),/账号失效/);
}
assert.deepEqual(statusText(overview(data)),['实时','实时','实时']);
assert.deepEqual(statusText(overview(stale)),[]);
const oneStale=structuredClone(data);oneStale.accounts[0].stale=true;oneStale.accounts[0].status='stale';
assert.deepEqual(statusText(overview(oneStale)),['实时','实时']);
const invalid=structuredClone(data);invalid.accounts[0].auth_invalid=true;invalid.accounts[0].stale=true;invalid.accounts[0].status='stale';
assert.deepEqual(statusText(overview(invalid)),['账号失效','实时','实时']);
assert.match(overview(invalid),/<span class="account-status invalid">账号失效<\/span>/);
assert.doesNotMatch(overview(invalid),/旧数据/);
const invalidActive=structuredClone(data);invalidActive.accounts[1].auth_invalid=true;
assert.deepEqual(statusText(single(invalidActive)),['账号失效']);
assert.deepEqual(statusText(single(invalidActive,true)),['账号失效']);
const missing=structuredClone(data);missing.accounts[1].usage.five_hour={utilization:null};missing.accounts[1].usage.seven_day_fable={};
assert.match(single(missing),/aria-label="额度未知"/);
assert.match(single(missing),/<div class="claude-reset"><strong><\/strong><\/div>/);
assert.match(single(missing),/Fable · 7d/);
assert.doesNotMatch(single(missing),/undefined|NaN|时间未知|未提供/);
const expired=structuredClone(data);expired.accounts[1].usage.five_hour.resets_at=now-60;
assert.match(single(expired),/<div class="claude-reset"><strong><\/strong><\/div>/);
assert.doesNotMatch(single(expired),/等待额度更新|负/);
const malicious=structuredClone(data);malicious.accounts[1].subscription_type='<img src=x onerror=alert(1)>';malicious.error='<script>bad</script>';
assert.match(single(malicious),/&lt;img/);assert.doesNotMatch(overview(malicious),/<img src=x/);assert.doesNotMatch(single(malicious),/<script>/);
assert.match(single({}),/等待连接当前账号/);
assert.equal((overview({}).match(/<article/g)||[]).length,0);assert.doesNotMatch(overview({}),/active-account-badge/);
const modelData=structuredClone(data);for(const name of ['sonnet','opus','haiku'])modelData.accounts[1].usage['seven_day_'+name]={utilization:12.5};
for(const name of ['Sonnet','Opus','Haiku'])assert.match(single(modelData),new RegExp(name+' 周额度'));
console.log('Claude used-quota semantics passed: 5h, 7d, Fable, one-line reset, missing/expired time, stale styling and escaping.');

for(let n=0;n<=5;n++){
 const result=overview({accounts:Array.from({length:n},(_,i)=>account(String(i),i*20)),active_account_id:'0'});
 assert.equal((result.match(/<article/g)||[]).length,n);
 assert.equal((result.match(/class="claude-value"/g)||[]).length,n*3);
 assert.match(result,new RegExp('data-count="'+n+'"'));
}
const manyAccounts={accounts:Array.from({length:7},(_,i)=>account(String(i),i*10)),active_account_id:'6'};
const many=overview(manyAccounts);
assert.equal((many.match(/<article/g)||[]).length,4);
assert.match(many,/data-layout="rows"/);
assert.match(many,/>2 \/ 2</);
assert.match(many,/<article class="account-card is-active">[^]*?aria-valuenow="60"/);
assert.doesNotMatch(many,/账号 [0-9]/);
for(let count=6;count<=75;count++){
  const accounts=Array.from({length:count},(_,i)=>account(String(i),50));
  const state={accounts,active_account_id:String(count-1)};
  const {pageCount,index}=overviewPage(state);
  assert.equal(index,pageCount-1);
  const pages=Array.from({length:pageCount},(_,i)=>Array.from(overviewPage(state,i).accounts));
  assert.deepEqual(pages.flat(),accounts);
  assert(pages.every(page=>page.length>=3&&page.length<=5));
  assert.equal(overviewPage(state,-1).index,index);
  assert.equal(overviewPage(state,pageCount).index,0);
}

for(const render of [single,overview]){
 for(const [value,file] of [['stand','claude-v3-decorated-stand'],['thought','claude-v3-decorated-thought'],['greeting','claude-v3-decorated-greeting'],...['floral','celestial','atelier','botanical','paperland','glasswave'].map(key=>[key,'claude-v4-'+key])]){const html=render(data,false,value);assert.ok(html.includes(file+'-landscape.png'));assert.ok(html.includes(file+'-portrait.png'));assert.match(html,/max-aspect-ratio: 1\/1/);}
 assert.doesNotMatch(render(data,false,'none'),/account-wallpaper/);
 assert.match(render(data,false,'__proto__'),/claude-v3-decorated-stand-landscape.png/);
}

for(const [value,expected] of [[0,'0.0K'],[846,'0.8K'],[1550,'1.6K'],[1234567,'1.2M'],[2362441260,'2.4B'],[3456789012345,'3.5T']])assert.equal(formatTokens(value),expected);
for(const value of [null,undefined,'123',NaN,Infinity,-1])assert.equal(formatTokens(value),'—');
const withTokens={...data,token_usage:{status:'ok',updated_at:now,today:{tokens:2362441260,cost_usd:899.53285},yesterday:{tokens:1876543210,cost_usd:765.4321},week:{tokens:3428385686,cost_usd:1392.562672},last_week:{tokens:5432100789,cost_usd:2500.01},month:{tokens:12800123456,cost_usd:12345.67}}};
const summary=overview(withTokens);
assert.doesNotMatch(summary,/≈/);
assert.match(summary,/今日 Token/);assert.match(summary,/昨日 Token/);assert.ok(summary.indexOf('今日 Token')<summary.indexOf('昨日 Token')&&summary.indexOf('昨日 Token')<summary.indexOf('本周 Token'));assert.match(summary,/<th scope="row">昨日<\/th><td>[^<]*<\/td><td>[^<]*<\/td><td>1\.9B<\/td>/);assert.match(summary,/本周 Token/);assert.match(summary,/上周 Token/);assert.match(summary,/本月 Token/);
for(const value of ['2.4B','1.9B','3.4B','5.4B','12.8B'])assert.ok(summary.includes(value));
assert.match(summary,/token-detail-trigger/);assert.match(summary,/<b>Token 明细<\/b>/);
for(const name of ['今日','昨日','本周','上周','本月'])assert.match(summary,new RegExp('<th scope="row">'+name+'</th>'));
for(const html of [summary,overview({token_usage:{today:{tokens:1234,cost_usd:null},week:{tokens:0}}}),overview({token_usage:{today:{tokens:1234},week:null}})])assert.doesNotMatch(html,/claude-token-cost|cost_usd|≈|\$|USD|美元|美金|金额|价格|折算|NaN|undefined/i);
assert.doesNotMatch(single(withTokens),/claude-token-summary/);
for(const rendered of [summary,many,overview({})])assert.doesNotMatch(rendered.replace(/<[^>]*>/g,''),/\d+\s*个/);
console.log('Token summary passed: daily/weekly counts, K/M/B/T, missing data, no cost or account count.');
