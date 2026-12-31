/* Display-only Claude views. Account credentials never belong in this module. */
(() => {
  'use strict';
  const safe = value => String(value ?? '').replace(/cswap/ig, '账号服务').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const stamp = value => finite(value) ? value * 1000 : typeof value === 'string' && value ? Date.parse(value) : NaN;
  const old = (account, offline=false) => offline || account?.stale===true || ['stale','error'].includes(account?.status) || (Number.isFinite(stamp(account?.updated_at)) && Date.now()-stamp(account.updated_at)>300000);
  const used = quota => finite(quota?.utilization) && quota.utilization>=0 && quota.utilization<=100 ? quota.utilization : null;
  const remaining = quota => used(quota)===null ? null : 100-used(quota);
  const percent = value => finite(value) ? new Intl.NumberFormat('zh-CN', {maximumFractionDigits:1}).format(value) : '—';
  const formatTokens = value => {
    if(!finite(value)||value<0)return '—';
    const units=[[1e12,'T'],[1e9,'B'],[1e6,'M'],[1e3,'K']];
    const [divisor,unit]=units.find(([n])=>value>=n)||units[3];
    return (value/divisor).toFixed(1)+unit;
  };
  function formatTokenRate(value){
    if(!finite(value)||value<0)return '—';
    const number=value>=1e6?(value/1e6).toFixed(1)+'M':value>=1000?(value/1000).toFixed(1)+'K':Math.round(value);
    return number+' tok/s';
  }
  const agentCount=value=>Number.isSafeInteger(value)&&value>=0?String(value):'—';
  function realtimeCard(stats,offline){
    const {claude,codex,claude_tokens_per_second:claudeRate,codex_tokens_per_second:codexRate}=stats;
    const metrics=[
      ['Claude 工作中 Agent',agentCount(claude)],
      ['Codex 工作中 Agent',agentCount(codex)],
      ['Claude 实时 Token',formatTokenRate(claudeRate)],
      ['Codex 实时 Token',formatTokenRate(codexRate)]
    ];
    const age=Date.now()-stats.updated_at*1000;
    const stale=offline||stats.status!=='ok'||!finite(stats.updated_at)||age<0||age>12000||
      metrics.some(([,value])=>value==='—');
    const state=stale?' is-stale':!claude&&!codex&&!claudeRate&&!codexRate?' is-idle':'';
    const items=metrics.map(([label,value],index)=>{
      const [number,unit]=stale?['—']:value.split(' ');
      const wide=unit&&number.length>6?' wide-rate':'';
      const note=stale&&index===metrics.length-1?'<span class="rt-note">统计暂未更新</span>':'';
      return `<div class="rt-item">
        <span class="rt-label"><i class="rt-dot"></i>${label}</span>
        <span class="rt-value${wide}">${number}${unit?`<small>${unit}</small>`:''}${note}</span>
      </div>`;
    });
    return `<div class="rt-card${state}">${items.join('')}</div>`;
  }
  function peakTable(peaks){
    const rows=[['本日峰值',peaks?.today],['本周峰值',peaks?.week]];
    return `<section class="peak"><table>
      <thead><tr><th>峰值 Agent</th><th>Claude</th><th>Codex</th><th>合计</th></tr></thead>
      <tbody>${rows.map(([label,row])=>`<tr><th scope="row">${label}</th><td>${agentCount(row?.claude)}</td><td>${agentCount(row?.codex)}</td><td>${agentCount(row?.total)}</td></tr>`).join('')}</tbody>
    </table><p class="peak-note">合计为同一时刻 Claude+Codex 之和的最大值</p></section>`;
  }
  function tokenSummary(usage,stats){
    const groups=[['今日',usage?.today],['昨日',usage?.yesterday],['本周',usage?.week],['上周',usage?.last_week],['本月',usage?.month]];
    const rows = groups.map(([name, row]) => `<tr><th scope="row">${name}</th><td>${formatTokens(row?.claude_tokens)}</td><td>${formatTokens(row?.codex_tokens)}</td><td>${formatTokens(row?.tokens)}</td></tr>`).join('');
    const details = `<button type="button" class="token-detail-trigger" aria-haspopup="dialog" aria-label="查看 Token 明细">明细</button><template><form method="dialog"><header><b>Token 明细</b><button aria-label="关闭明细">关闭</button></header><div class="token-tables"><table><thead><tr><th>时段</th><th>Claude</th><th>Codex</th><th>合计</th></tr></thead><tbody>${rows}</tbody></table>${stats?peakTable(stats.peaks):''}</div></form></template>`;
    const updated=finite(usage?.updated_at)?new Date(usage.updated_at*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'';
    const freshness=usage?.status==='ok'?'': '；统计暂未更新';
    return `<div class="claude-token-summary" aria-label="本机 Claude + Codex 使用统计" title="本机 Claude + Codex 使用记录；含输入、输出与缓存；UTC+8，自然周从周一开始，本月从 1 日开始${updated?`；统计时间 ${safe(updated)}`:''}${freshness}">${groups.map(([name,row])=>`<div class="claude-token-period"><span class="claude-token-label">${name} Token</span><strong class="claude-token-amount">${formatTokens(row?.tokens)}</strong></div>`).join('')}${details}</div>`;
  }
  function refreshTokenDialog(root){
    const dialog=document.querySelector('.token-detail-dialog[open]');
    if(dialog){
      const template=root.querySelector('.token-detail-trigger + template');
      if(!template)dialog.close();
      else{
        const tables=template.content.querySelector('.token-tables');
        dialog.querySelector('.token-tables').replaceWith(tables.cloneNode(true));
      }
    }
  }
  if (typeof document !== 'undefined') document.addEventListener('click', event => {
    const trigger = event.target.closest('.token-detail-trigger');
    if (!trigger) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'token-detail-dialog';
    dialog.setAttribute('aria-label', 'Token 明细');
    dialog.append(trigger.nextElementSibling.content.cloneNode(true));
    document.body.append(dialog);
    dialog.addEventListener('close', () => {
      dialog.remove();
      document.querySelector('.token-detail-trigger')?.focus();
    }, {once: true});
    dialog.showModal();
  });
  const activeAccount = data => (data.accounts || []).find(a=>a.id===data.active_account_id) || (data.accounts || []).find(a=>a.is_active);
  const mark = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2v28M2 16h28M6 6l20 20M6 26 26 6M10 3l12 26M3 10l26 12M3 22 29 10M10 29 22 3"/></svg>';
  function reset(quota) {
    const ms=stamp(quota?.resets_at);
    if(!Number.isFinite(ms)||ms<=Date.now())return '';
    const minutes=Math.ceil((ms-Date.now())/60000);
    const days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60);
    return days?`${days}天${hours?hours+'小时':''}后重置`:hours?`${hours}小时${minutes%60?minutes%60+'分':''}后重置`:`${minutes}分后重置`;
  }
  function quotaCell(title,quota,stale){
    const value=used(quota),expired=Number.isFinite(stamp(quota?.resets_at))&&stamp(quota.resets_at)<=Date.now();
    const unavailable=value===null,high=!unavailable&&value>=99;
    return `<section class="claude-quota ${stale||expired?'old':''} ${high?'low':''}">
      <h3>${safe(title)}</h3>
      <div class="claude-value">${percent(value)}${unavailable?'':'<small>%</small>'}</div>
      <div class="claude-meter ${unavailable?'unknown':''}"${unavailable?' aria-label="额度未知"':` role="meter" aria-label="${safe(title)} 用量" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}"`}><i style="width:${unavailable?0:value}%"></i></div>
      <div class="claude-reset"><strong>${safe(reset(quota))}</strong></div>
    </section>`;
  }
  function quotas(usage,stale){
    return quotaCell('5h',usage?.five_hour,stale)+quotaCell('7d',usage?.seven_day,stale)+quotaCell('Fable · 7d',usage?.seven_day_fable,stale);
  }
  function models(account){
    const rows=[['Sonnet',account?.usage?.seven_day_sonnet],['Opus',account?.usage?.seven_day_opus],['Haiku',account?.usage?.seven_day_haiku]].filter(([,q])=>used(q)!==null);
    return rows.length?`<div class="claude-models">${rows.map(([name,q])=>`<div><span>${name} 周额度</span><strong>${percent(used(q))}%</strong></div>`).join('')}</div>`:'';
  }
  function wallpaper(background){
    if(background==='none')return '';
    const files={stand:'claude-v3-decorated-stand',thought:'claude-v3-decorated-thought',greeting:'claude-v3-decorated-greeting',floral:'claude-v4-floral',celestial:'claude-v4-celestial',atelier:'claude-v4-atelier',botanical:'claude-v4-botanical',paperland:'claude-v4-paperland',glasswave:'claude-v4-glasswave'};
    const prefix=Object.hasOwn(files,background)?files[background]:files.stand;
    return `<picture class="account-wallpaper" aria-hidden="true"><source media="(max-aspect-ratio: 1/1)" srcset="assets/claude/${prefix}-portrait.png"><img src="assets/claude/${prefix}-landscape.png" alt=""></picture>`;
  }
  function accountCard(account,data,offline){
    const active=(account.id!=null&&account.id===data.active_account_id)||account.is_active===true,stale=old(account,offline);
    const invalid=account.auth_invalid===true;
    const status=invalid?'账号失效':stale?'':account.status==='live'||account.status==='ok'?'实时':'未知';
    return `<article class="account-card ${active?'is-active':''}">
      <header class="account-meta">
        ${account.subscription_type?`<span class="account-plan">${safe(account.subscription_type)}</span>`:''}
        ${status?`<span class="account-status ${invalid?'invalid':status==='实时'?'live':'unknown'}">${status}</span>`:''}
        ${active?'<span class="active-account-badge">当前</span>':''}
      </header>
      <div class="account-card-quotas">${quotas(account.usage,stale)}</div>
    </article>`;
  }
  function scene(accounts,data,offline,singleView=false,background='stand',page=null,interactive=false){
    const count=accounts.length;
    const paged=page?.pageCount>1;
    const stats=singleView?null:data.realtime_agents;
    const realtime=stats?' has-realtime'+(paged?' has-pager':''):'';
    const layout=paged||count>=4?'rows':count>=2?'columns':'single';
    const title=singleView?'Claude 订阅':'Claude';
    return `<section class="claude-screen account-scene${realtime}" data-count="${count}" data-layout="${layout}" aria-label="${title}">
      <div class="account-content">
        <header class="claude-head">
          <h1>${mark}${title}</h1>
          ${singleView?'':tokenSummary(data.token_usage,stats)}
        </header>
        ${count?`<div class="account-cards">${accounts.map(account=>accountCard(account,data,offline||data.stale===true)).join('')}</div>
          ${singleView?models(accounts[0]):''}`:`<div class="claude-empty">
          <h2>${singleView?'等待连接当前账号':'还没有可显示的账号'}</h2>
          <p>连接账号服务后显示额度。</p>
        </div>`}
        ${paged?`<div class="account-pager">
          ${interactive?'<button type="button" data-step="-1" aria-label="上一页">‹</button>':''}
          <span aria-label="第 ${page.index+1} 页，共 ${page.pageCount} 页">${page.index+1} / ${page.pageCount}</span>
          ${interactive?'<button type="button" data-step="1" aria-label="下一页">›</button>':''}
        </div>`:''}
        ${stats?realtimeCard(stats,offline):''}
      </div>
      ${wallpaper(background)}
    </section>`;
  }
  function single(data={},offline=false,background='stand'){
    const account=activeAccount(data);
    return scene(account?[account]:[],data,offline,true,background);
  }
  function overviewPage(data={},index){
    const all=Array.isArray(data.accounts)?data.accounts:[];
    const pageCount=Math.max(1,Math.ceil(all.length/5));
    if(pageCount===1)return {accounts:all,index:0,pageCount};
    if(index===undefined){
      const active=activeAccount(data);
      index=active?Math.ceil((all.indexOf(active)+1)*pageCount/all.length)-1:0;
    }
    const current=(index%pageCount+pageCount)%pageCount;
    const start=Math.floor(current*all.length/pageCount);
    const end=Math.floor((current+1)*all.length/pageCount);
    return {accounts:all.slice(start,end),index:current,pageCount};
  }
  function overview(data={},offline=false,background='stand',page=overviewPage(data),interactive=false){
    return scene(page.accounts,data,offline,false,background,page,interactive);
  }
  window.TurzxClaude={single,overview,overviewPage,used,remaining,reset,activeAccount,formatTokens,formatTokenRate,refreshTokenDialog};
})();
