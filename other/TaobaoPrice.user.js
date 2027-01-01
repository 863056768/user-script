// ==UserScript==
// @name         淘宝天猫 · 历史价格（购物党）
// @namespace    https://github.com/863056768/user-script
// @version      0.1.0
// @description  点击查询商品或 SKU 的历史价，显示区间统计与走势。仅发送精简商品链接，不携带 Cookie。
// @match        https://item.taobao.com/item.htm*
// @match        https://detail.tmall.com/item.htm*
// @grant        GM_xmlhttpRequest
// @connect      browser.gwdang.com
// @run-at       document-idle
// @noframes
// @updateURL    https://raw.githubusercontent.com/863056768/user-script/main/other/TaobaoPrice.user.js
// @downloadURL  https://raw.githubusercontent.com/863056768/user-script/main/other/TaobaoPrice.user.js
// ==/UserScript==

(() => {
  'use strict';
  const hour = 3600000, day = 24 * hour;
  const cache = new Map();
  function item() {
    const params = new URLSearchParams(location.search);
    const id = params.get('id'), sku = params.get('skuId');
    if (!/^[1-9]\d*$/.test(id)) return null;
    const base = location.origin + '/item.htm?id=' + id;
    const key = /^[1-9]\d*$/.test(sku) ? 'https://sku-taobao.com/item.htm?id=' + id + '-' + sku : base;
    return {base, key, sku: key !== base ? sku : ''};
  }

  function parse({status, responseText: body, finalUrl}) {
    if ([403, 429].includes(status)) throw Error('购物党限制访问（HTTP ' + status + '），请稍后再试。');
    if (status !== 200) throw Error('请求失败（HTTP ' + status + '）');
    if (/slider\/verify/.test(finalUrl || '') || /^\s*</.test(body)) throw Error('返回了网页，可能需要在购物党完成验证。');
    let data;
    try { data = JSON.parse(body); } catch { throw Error('购物党未返回有效 JSON。'); }
    if (data?.is_ban) throw Error('购物党要求验证，请前往官网查询。');
    if (!Array.isArray(data?.store)) throw Error('无法识别接口响应。');
    const store = data.store[0];
    if (!data.store.length || store?.all_line?.length === 0) throw Error('暂无历史记录。');
    const start = Number(store?.all_line_begin_time);
    const step = store?.all_equal_short ? hour : day;
    if (!Array.isArray(store?.all_line) || !(start >= Date.UTC(2000,0) && start <= Date.now()+day))
      throw Error('无法识别历史价格或时间格式。');
    // 保留缺失点的位置，避免后续日期前移。
    const points = store.all_line.map((v,i) => ({
      t: start + i * step,
      p: ['number','string'].includes(typeof v) && Number.isFinite(+v) && +v > 0 ? +v : null
    }));
    if (!points.some(v => v.p !== null)) throw Error('暂无可用价格。');
    return {points, step, time: Date.now()};
  }

  function query(key) {
    // Match the protocol revision used by GWDang's 4.3.1 client. No tracking IDs or page parameters.
    const params = new URLSearchParams({url:key, ver:1, format:'json', version:'1784862848092',
      from_device:'default', union:'union_gwdang', crc64:1});
    return new Promise((resolve,reject) => GM_xmlhttpRequest({
      method:'GET', url:'https://browser.gwdang.com/extension/price_towards?' + params,
      anonymous:true, timeout:15000,
      onload(r) { try { resolve(parse(r)); } catch (e) { reject(e); } },
      onerror:() => reject(Error('网络请求失败，请检查油猴的跨域权限。')),
      ontimeout:() => reject(Error('查询超时，请稍后再试。')),
      onabort:() => reject(Error('查询已取消。'))
    }));
  }

  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;right:16px;bottom:18%;z-index:2147483646';
  const root = host.attachShadow({mode:'closed'});
  root.innerHTML = `
    <style>
      :host{color-scheme:light}*{box-sizing:border-box}
      section,button,select{font:14px/1.5 system-ui,sans-serif;color:#193343}
      button,select{cursor:pointer;background:#edf3f5;border:0;border-radius:8px;padding:6px 10px}
      button:hover{filter:brightness(.95)}button:disabled{opacity:.55;cursor:wait}
      #open,#reload{background:#07675f;color:white}#open{padding:10px 16px;border-radius:24px;box-shadow:0 3px 14px #002a3033}
      section{padding:16px;width:min(388px,calc(100vw - 32px));border-radius:16px;background:white;box-shadow:0 6px 36px #05273d33;max-height:75vh;overflow:auto}
      header,footer,nav,#stats{display:flex;align-items:center;justify-content:space-between;gap:6px}
      h3{font-size:17px;margin:0}p{margin:12px 0}small,footer,a{font-size:12px;color:#516777}
      #stats{margin-top:12px}strong{display:block;font-size:16px}#stats div:first-child{color:#047267}
      canvas{display:block;width:100%;height:134px;cursor:crosshair}footer{margin-top:12px}
      [hidden]{display:none!important}a{color:#07675f}
    </style>
    <button id="open" title="点击向购物党发送商品或 SKU 链接">历史价</button>
    <section hidden>
      <header><h3>历史价格</h3><button id="close" aria-label="关闭">✕</button></header>
      <p><small id="scope"></small></p>
      <nav><button id="switch"></button><select aria-label="时间范围"><option value="30">近 30 天</option><option value="90">近 90 天</option><option value="0" selected>全部记录</option></select><button id="reload">刷新</button></nav>
      <p role="status"></p>
      <div id="plot" hidden><div id="stats"></div><canvas width="700" height="268"></canvas><small id="detail"></small></div>
      <footer>数据来自购物党 · 仅供参考<a target="_blank" rel="noopener noreferrer">官网查商品</a></footer>
    </section>`;
  const $ = selector => root.querySelector(selector);
  const panel = $('section'), open = $('#open'), status = $('[role=status]'), canvas = $('canvas');
  const money = n => '¥' + n.toFixed(2);
  const date = (t, hourly=false) => new Date(t+8*hour).toISOString().slice(0,hourly?16:10).replace('T',' ');
  let product, series, ticket = 0, bySku;
  function draw() {
    if (!series) return;
    const {points,step} = series;
    const days = +$('select').value;
    const rows = days ? points.filter(r => r.t > Date.now() - days*day) : points;
    const valid = rows.filter(r => r.p !== null);
    $('#plot').hidden = !valid.length;
    if (!valid.length) { status.textContent='这段时间没有记录，可切换到全部记录。'; return; }
    const low = valid.reduce((a,b) => a.p < b.p ? a : b);
    const high = valid.reduce((a,b) => a.p > b.p ? a : b);
    const avg = valid.reduce((s,r) => s+r.p,0)/valid.length;
    const label = t => date(t,step===hour);
    status.textContent = label(rows[0].t)+' 至 '+label(rows.at(-1).t);
    $('#stats').replaceChildren(...[['最低',low.p],['最高',high.p],['均价',avg]].map(([title,n]) => {
      const box=document.createElement('div'), value=document.createElement('strong');
      value.textContent=money(n); box.append(title,value); return box;
    }));
    const c=canvas.getContext('2d'), span=high.p-low.p;
    const x=i => rows.length===1 ? 350 : 12+676*i/(rows.length-1);
    const y=p => span ? 244-220*(p-low.p)/span : 134;
    const note='最近最低价出现于 '+label(low.t);
    function paint(index) {
      c.clearRect(0,0,700,268);
      c.fillStyle='#e7efef';
      for(let i=24;i<=244;i+=55) c.fillRect(12,i,676,2);
      c.strokeStyle=c.fillStyle='#078479'; c.lineWidth=4; c.beginPath();
      rows.forEach(({p},i) => {
        if(p===null) return;
        if(i && rows[i-1].p!==null) c.lineTo(x(i),y(p));
        else c.moveTo(x(i),y(p));
        c.fillRect(x(i)-3,y(p)-3,6,6);
      });
      c.stroke();
      const r=rows[index];
      if(r?.p != null) {
        c.beginPath(); c.arc(x(index),y(r.p),9,0,Math.PI*2); c.fill();
      }
      $('#detail').textContent=r ? label(r.t)+' · '+(r.p===null?'无记录':money(r.p)) : note;
    }
    canvas.onpointermove=e => paint(Math.max(0,Math.min(rows.length-1,Math.round((e.offsetX/canvas.clientWidth*700-12)/676*(rows.length-1)))));
    canvas.onpointerleave=()=>paint();
    paint();
  }

  async function load(refresh=false) {
    if(item()?.key!==product.key) return close();
    const current = ++ticket, key = bySku ? product.key : product.base;
    $('#scope').textContent = bySku ? '按 SKU '+product.sku+' 查询 · 可能返回商品级数据' : '商品级记录 · 不区分规格';
    $('#switch').hidden = !product.sku;
    $('#switch').textContent = bySku ? '查整件商品' : '查当前 SKU';
    $('a').href='https://www.gwdang.com/search?crc64=1&s_product='+encodeURIComponent(product.base);
    $('#reload').disabled=true;
    series=null; $('#plot').hidden=true; status.textContent='正在查询购物党…';
    try {
      let data=cache.get(key);
      if(refresh || !data || Date.now()-data.time>15*60000) {
        data=await query(key);
        if(current!==ticket) return;
        if(item()?.key!==product.key) return close();
        cache.set(key,data);
      }
      series=data; draw();
    } catch(e) {
      if(current===ticket) status.textContent=e.message;
    } finally {
      if(current===ticket) $('#reload').disabled=false;
    }
  }
  function close() { ticket++; panel.hidden=true; open.hidden=!item(); series=null; }
  open.onclick=()=>{
    product=item();
    if(!product) return close();
    bySku=!!product.sku; open.hidden=true; panel.hidden=false; load();
  };
  $('#switch').onclick=()=>{bySku=!bySku; load();};
  $('#reload').onclick=()=>load(true);
  $('#close').onclick=close;
  $('select').onchange=draw;
  document.body.append(host);
  close();
  let last=location.href;
  setInterval(()=>{
    if(last===location.href) return;
    last=location.href;
    if(panel.hidden || item()?.key!==product.key) close();
  },500);
})();
