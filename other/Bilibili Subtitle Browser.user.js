// ==UserScript==
// @name         Bilibili 字幕列表
// @namespace    http://tampermonkey.net/
// @version      0.2.0
// @description  在弹幕列表下浏览、搜索字幕，双击跳转到对应时间
// @match        https://www.bilibili.com/video/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(function createSubtitleBrowser(beObserver) {
    'use strict';

    const lifetime = new AbortController();
    const { signal } = lifetime;
    const host = document.createElement('div');
    host.id = 'bili-subtitle-browser';
    host.dataset.source = beObserver ? 'be' : 'userscript';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
        <style>
            :host { display:block; margin-bottom:18px; color:var(--text1,#18191c);
                --soft:var(--graph_bg_regular,#f1f2f3); --blue:var(--brand_blue,#00aeec);
                --muted:var(--text2,#61666d); font-family:inherit }
            [hidden] { display:none !important }
            details { border-radius:6px; overflow:hidden; font-size:13px; line-height:1.5 }
            summary { display:flex; align-items:center; height:44px; padding:0 16px;
                background:var(--soft); font-size:15px; cursor:pointer; user-select:none }
            summary::after { content:""; width:7px; height:7px; border:solid currentColor;
                border-width:0 1.5px 1.5px 0; transform:translateY(-2px) rotate(45deg) }
            details[open] summary::after { transform:translateY(2px) rotate(225deg) }
            small { margin:0 auto 0 8px; color:var(--muted); font-size:12px }
            header, footer { display:flex; align-items:center; gap:8px; padding:10px 12px }
            input,select,button { font:inherit; color:inherit; min-width:0; border:0;
                border-radius:5px; background:var(--soft); padding:5px 8px }
            input { flex:1 }
            select { max-width:45% }
            button { cursor:pointer; color:var(--blue) }
            main { position:relative; overflow:auto; max-height:min(42vh,390px);
                overscroll-behavior:contain; scrollbar-width:thin }
            article { display:grid; grid-template-columns:56px 1fr; padding:6px 14px;
                cursor:pointer; user-select:none; overflow-wrap:anywhere; white-space:pre-line }
            time { font-size:12px; font-variant-numeric:tabular-nums; color:var(--muted) }
            article:hover { background:var(--soft) }
            article.active { background:rgba(0,174,236,.09); box-shadow:inset 3px 0 var(--blue) }
            .active, .active time { color:var(--blue) }
            footer { justify-content:space-between; font-size:12px; color:var(--muted);
                border-top:1px solid var(--soft) }
            p { text-align:center; color:var(--muted); margin:16px 0 }
        </style>
        <details>
            <summary>字幕列表<small></small></summary>
            <header hidden><input type="search" placeholder="搜索字幕" aria-label="搜索字幕">
                <select aria-label="字幕语言"></select></header>
            <main></main>
            <p role="status"><span></span> <button>重试</button></p>
            <footer hidden>双击字幕跳转<button>跟随播放中</button></footer>
        </details>`;

    const $ = selector => root.querySelector(selector);
    const panel = $('details'), list = $('main'), search = $('input'), language = $('select');
    let key, request, tracks = [], cues = [], current, following = true;

    function route() {
        const id = location.pathname.match(/^\/video\/(BV\w+|av\d+)/i)?.[1];
        return id && [id, Number(new URLSearchParams(location.search).get('p')) || 1].join(':');
    }

    async function json(url, signal) {
        const response = await window.fetch(url, {
            credentials: url.hostname === 'api.bilibili.com' ? 'include' : 'omit',
            signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
        });
        if (!response.ok) throw Error('HTTP ' + response.status);
        return response.json();
    }

    async function api(path, params, signal) {
        const url = new URL('/x/' + path, 'https://api.bilibili.com');
        url.search = new URLSearchParams(params);
        const result = await json(url, signal);
        if (result.code !== 0) throw Error(result.message || result.code);
        return result.data;
    }

    async function getTracks(signal) {
        const [id, part] = key.split(':');
        const params = /^av/i.test(id) ? { aid: id.slice(2) } : { bvid: id };
        const info = await api('web-interface/view', params, signal);
        const cid = info.pages?.[part - 1]?.cid ?? (part === '1' && info.cid);
        if (!cid) throw Error('找不到当前分P');
        // player/v2 曾为同一视频返回不同稿件的字幕，改用按分 P 查询的弹幕视图。
        const view = await api('v2/dm/view', { aid: info.aid, oid: cid, type: 1 }, signal);
        const subs = view.subtitle?.subtitles ?? [];
        const published = part === '1' ? info.subtitle?.list : null;
        return subs.filter(track => {
            if (!track.subtitle_url) return false;
            const path = new URL(track.subtitle_url, location.href).pathname;
            // 部分 AI 字幕文件名为 aid + cid + 32 位摘要。
            const prefix = path.match(/\/ai_subtitle\/prod\/(\d+)[a-f\d]{32}(?:\.json)?$/i)?.[1];
            if (prefix && prefix !== String(info.aid) + cid) return false;
            if (track.id_str && published?.some(item => item.lan === track.lan && item.id_str)) {
                return published.some(item => item.id_str === track.id_str);
            }
            return true;
        });
    }

    function status(message, retry = false) {
        $('p').hidden = !message;
        $('span').textContent = message;
        $('p button').hidden = !retry;
    }

    function reset() {
        request?.abort();
        cues = [];
        current = null;
        list.replaceChildren();
        $('header').hidden = $('footer').hidden = true;
        $('small').textContent = '';
        search.value = '';
        status('正在加载字幕…');
    }

    async function load(refresh = true) {
        reset();
        request = new AbortController();
        const { signal } = request;
        try {
            if (refresh) {
                tracks = [];
                const data = await getTracks(signal);
                if (signal.aborted) return;
                tracks = data;
                if (!tracks.length) {
                    $('small').textContent = '暂无可用字幕';
                    status('当前视频暂无可用字幕', true);
                    return;
                }
                language.replaceChildren(...tracks.map((item, i) => new Option(item.lan_doc || item.lan, i)));
                language.selectedIndex = Math.max(0, tracks.findIndex(item => /^zh/i.test(item.lan)));
            }
            const url = new URL(tracks[language.selectedIndex].subtitle_url, location.href);
            if (!/^https?:$/.test(url.protocol) || !/\.(bilivideo\.(com|cn)|bilibili\.com|hdslb\.com)$/i.test(url.hostname)) {
                throw Error('未知字幕来源：' + url.hostname);
            }
            url.protocol = 'https:';
            const { body } = await json(url, signal);
            if (signal.aborted || key !== route()) return;
            cues = body.filter(c => Number.isFinite(c.from) && c.from >= 0 && c.content)
                .sort((a, b) => a.from - b.from);
            $('header').hidden = false;
            $('footer').hidden = !cues.length;
            if (!cues.length) return status('该字幕轨为空', true);
            follow(true);
            render();
        } catch (error) {
            if (signal.aborted) return;
            console.warn('[字幕列表]', error);
            $('small').textContent = '加载失败';
            status('字幕加载失败：' + error.message, true);
            if (tracks.length > 1) $('header').hidden = false;
        }
    }

    function stamp(seconds) {
        const parts = [Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)];
        if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
        return parts.map(n => String(n).padStart(2, '0')).join(':');
    }

    function render() {
        const query = search.value.trim().toLowerCase();
        const fragment = document.createDocumentFragment();
        for (const cue of cues) {
            cue.row = null;
            if (!cue.content.toLowerCase().includes(query)) continue;
            const row = document.createElement('article');
            const time = document.createElement('time');
            time.textContent = stamp(cue.from);
            row.append(time, cue.content);
            row.ondblclick = () => {
                const video = media();
                if (video && key === route()) video.currentTime = cue.from;
            };
            cue.row = row;
            fragment.append(row);
        }
        const count = fragment.childElementCount;
        $('small').textContent = query ? count + ' / ' + cues.length : cues.length + ' 条';
        status(count ? '' : '没有匹配的字幕');
        list.replaceChildren(fragment);
        list.scrollTop = 0;
        sync(true);
    }

    function media() {
        return document.querySelector('#playerWrap :is(video,bwp-video), #bilibili-player :is(video,bwp-video)');
    }

    function sync(force = false) {
        if (!panel.open || !cues.length) return;
        const t = media()?.currentTime;
        if (!Number.isFinite(t)) return;
        let lo = 0, hi = cues.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (cues[mid].from <= t) lo = mid + 1;
            else hi = mid;
        }
        const cue = cues[lo - 1];
        const row = cue && t < cue.to ? cue.row : null;
        if (!force && row === current) return;
        current?.classList.remove('active');
        current = row;
        row?.classList.add('active');
        if (following && row && !search.value.trim()) {
            list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
        }
    }

    function follow(enabled) {
        following = enabled;
        $('footer button').textContent = enabled ? '跟随播放中' : '恢复跟随';
        if (enabled) sync(true);
    }

    list.onwheel = list.ontouchmove = () => follow(false);
    list.onpointerdown = e => { if (e.target === list) follow(false); };
    $('footer button').onclick = () => follow(!following);
    $('p button').onclick = () => load();
    search.oninput = render;
    language.onchange = () => load(false);
    root.addEventListener('keydown', e => e.stopPropagation());
    function updateVideo() {
        if (signal.aborted) return;
        const next = route();
        if (next !== key) {
            key = next;
            reset();
            request = null;
            tracks = [];
        }
        if (key && panel.open && !request) load();
    }

    function onPlayback(e) {
        if (e.target === media()) sync();
    }

    panel.ontoggle = () => {
        if (panel.open) {
            updateVideo();
            document.addEventListener('timeupdate', onPlayback, { capture: true, signal });
            document.addEventListener('seeked', onPlayback, { capture: true, signal });
            sync(true);
        } else {
            document.removeEventListener('timeupdate', onPlayback, true);
            document.removeEventListener('seeked', onPlayback, true);
            if (request && !cues.length) {
                request.abort();
                request = null;
            }
        }
    };

    // 只观察侧栏所在路径的直接子节点，避免监听滚动弹幕或轮询整个页面。
    function checkMount() {
        if (!host.isConnected || !host.previousElementSibling?.matches('#danmukuBox, .danmaku-box')) mount();
    }
    let retry, observer;
    function mount(attempt = 0) {
        if (signal.aborted) return;
        window.clearTimeout(retry);
        observer?.disconnect();
        // 两种安装方式共用同一挂载点，先挂载的一方负责本页。
        const existing = document.getElementById(host.id);
        if (existing && existing !== host) return;
        updateVideo();
        // 服务端 HTML 已有弹幕容器，Vue 接管之前不能改变它的兄弟节点。
        const anchor = key && document.querySelector('#danmukuBox, .right-container .danmaku-box');
        if (!anchor?.querySelector('.bpx-player-filter')) {
            host.remove();
            if (key && attempt < 20) retry = window.setTimeout(() => mount(attempt + 1), 1500);
            return;
        }
        if (anchor.nextElementSibling !== host) anchor.after(host);
        const parents = [];
        for (let el = anchor.parentElement; el; el = el.parentElement) parents.push(el);
        if (beObserver) {
            [observer] = beObserver.childList(parents, checkMount);
        } else {
            observer = new MutationObserver(checkMount);
            for (const el of parents) observer.observe(el, { childList: true });
        }
        sync(true);
    }

    function start() {
        // 等页面的 load 处理和首轮渲染结束，之后再跟踪分 P 和侧栏重建。
        retry = window.setTimeout(mount, 1000);
        if (beObserver) beObserver.videoChange(updateVideo, { signal });
        window.navigation?.addEventListener('currententrychange', updateVideo, { signal });
        window.addEventListener('popstate', updateVideo, { signal });
        document.addEventListener('loadedmetadata', e => {
            if (e.target !== media()) return;
            if (!host.isConnected) {
                window.clearTimeout(retry);
                retry = window.setTimeout(mount, 1000);
            } else updateVideo();
        }, { capture: true, signal });
    }
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true, signal });

    return () => {
        lifetime.abort();
        request?.abort();
        window.clearTimeout(retry);
        observer?.disconnect();
        panel.ontoggle = null;
        host.remove();
    };
})();
