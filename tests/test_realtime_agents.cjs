const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const context={window:{}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/claude.js'),'utf8'),context);
const {formatTokenRate,overview}=context.window.TurzxClaude;

test('rate rounds within each unit and never uses the cumulative K fallback',()=>{
  for(const [value,text] of [[0,'0'],[0.75,'1'],[860,'860'],[999,'999'],[1000,'1.0K'],
      [125400,'125.4K'],[999999,'1000.0K'],[1000000,'1.0M'],[1200000,'1.2M']]){
    assert.equal(formatTokenRate(value),text+' tok/s');
  }
  for(const value of [null,'860',undefined,Infinity,NaN,-1])assert.equal(formatTokenRate(value),'—');
});

test('overview distinguishes absent data, zero, active, failed and expired readings',()=>{
  const stats={status:'ok',updated_at:Date.now()/1000,claude:0,codex:0,tokens_per_second:0};
  const render=patch=>overview({realtime_agents:{...stats,...patch}});
  assert.doesNotMatch(overview({}),/rt-card|峰值 Agent/);
  assert.match(render({}),/rt-card is-idle/);
  assert.match(render({}),/本日峰值<\/th><td>—<\/td><td>—<\/td><td>—/);
  assert.match(render({codex:1}),/class="rt-card"/);
  assert.match(render({tokens_per_second:1}),/近 60 秒平均/);
  for(const patch of [{status:'error'},{updated_at:stats.updated_at-13},{claude:null}]){
    assert.match(render(patch),/rt-card is-stale[^]*统计暂未更新/);
    assert.doesNotMatch(render(patch),/tok\/s/);
  }
});
