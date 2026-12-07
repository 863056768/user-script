// ==UserScript==
// @name         Initium Article to Markdown Extractor
// @namespace    https://theinitium.com/
// @version      2026-12-08T03:05:22
// @description  提取端传媒文章并上传到 Instapaper inbox
// @author       Hueizhi
// @match        https://theinitium.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=theinitium.com
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      api.github.com
// @run-at       context-menu
// ==/UserScript==

(() => {
  'use strict';

  const TOKEN_KEY = 'instapaper_inbox_upload_token';
  const INBOX_REPOSITORY = '863056768/instapaper-inbox';

  function extractArticleMarkdown() {
    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

    function cleanText(value) {
      return (value || '').replace(/\s+/g, ' ').trim();
    }

    function getMeta(name, attribute = 'content') {
      return $('meta[name="' + name + '"]')?.getAttribute(attribute) || '';
    }

    function getProperty(property) {
      return $('meta[property="' + property + '"]')?.content || '';
    }

    function yamlString(value) {
      return JSON.stringify(String(value ?? ''));
    }

    function yamlDate(value, fieldName) {
      const date = new Date(value);
      if (!value || Number.isNaN(date.getTime())) {
        throw new Error('文章的 ' + fieldName + ' 不是有效日期：' + value);
      }

      // Keep ISO 8601 as an unquoted YAML timestamp so Astro receives a Date.
      return date.toISOString();
    }

    function localISOString() {
      const date = new Date();
      const offset = -date.getTimezoneOffset();
      const pad = n => String(n).padStart(2, '0');

      return (
        date.getFullYear() + '-' +
        pad(date.getMonth() + 1) + '-' +
        pad(date.getDate()) + 'T' +
        pad(date.getHours()) + ':' +
        pad(date.getMinutes()) + ':' +
        pad(date.getSeconds()) + '.' +
        String(date.getMilliseconds()).padStart(3, '0') +
        (offset >= 0 ? '+' : '-') +
        pad(Math.floor(Math.abs(offset) / 60)) + ':' +
        pad(Math.abs(offset) % 60)
      );
    }

    function getImageURL(img) {
      if (!img) return '';

      const src = img.getAttribute('src');
      if (src && !/\/size\/w30\//.test(src)) {
        return new URL(src, location.href).href;
      }

      const srcset = img.getAttribute('srcset');
      if (srcset) {
        const candidates = srcset
          .split(',')
          .map(item => {
            const parts = item.trim().split(/\s+/);
            return {
              url: parts[0],
              width: parseInt(parts[1], 10) || 0
            };
          })
          .filter(item => item.url);

        if (candidates.length) {
          candidates.sort((a, b) => b.width - a.width);
          return new URL(candidates[0].url, location.href).href;
        }
      }

      return '';
    }

    function getFigureCaption(figure) {
      const caption = $('figcaption', figure);
      return caption ? cleanText(caption.textContent) : '';
    }

    function imageToMarkdown(img, caption = '') {
      const url = getImageURL(img);
      if (!url) return '';

      const title = caption
        ? ' "caption=' + encodeURIComponent(caption) + '"'
        : '';

      return '![](' + url + title + ')';
    }

    function figureToMarkdown(figure) {
      const img = $('img', figure);
      if (!img) return '';
      return imageToMarkdown(img, getFigureCaption(figure));
    }

    const ignoredTags = new Set([
      'script', 'style', 'noscript',
      'button', 'svg', 'iframe'
    ]);

    function shouldIgnore(node) {
      return node.nodeType === Node.ELEMENT_NODE &&
        ignoredTags.has(node.tagName.toLowerCase());
    }

    function inlineToMarkdown(node) {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
      if (node.nodeType !== Node.ELEMENT_NODE || shouldIgnore(node)) return '';

      const tag = node.tagName.toLowerCase();
      if (tag === 'br') return '\n';
      if (tag === 'img') return imageToMarkdown(node);

      const content = () =>
        [...node.childNodes].map(inlineToMarkdown).join('');

      switch (tag) {
        case 'strong':
        case 'b':
          return '**' + content() + '**';

        case 'em':
        case 'i':
          return '*' + content() + '*';

        case 'del':
        case 's':
        case 'strike':
          return '~~' + content() + '~~';

        case 'code': {
          const tick = String.fromCharCode(96);
          return tick + content() + tick;
        }

        case 'a': {
          const text = content();
          const href = node.getAttribute('href');
          if (!href) return text;

          const url = new URL(href, location.href).href;
          return '[' + text + '](' + url + ')';
        }

        default:
          return content();
      }
    }

    function blockToMarkdown(node) {
      if (node.nodeType === Node.TEXT_NODE) return cleanText(node.nodeValue);
      if (node.nodeType !== Node.ELEMENT_NODE || shouldIgnore(node)) return '';

      const tag = node.tagName.toLowerCase();

      if (tag === 'figure') return figureToMarkdown(node);
      if (tag === 'p') return inlineToMarkdown(node).trim();

      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag[1]);
        return '#'.repeat(level) + ' ' + inlineToMarkdown(node).trim();
      }

      if (tag === 'blockquote') {
        return childrenToMarkdown(node)
          .split('\n')
          .map(line => line.trim() ? '> ' + line : '>')
          .join('\n');
      }

      if (tag === 'ul') {
        return $$(':scope > li', node)
          .map(li => '- ' + childrenToMarkdown(li).trim())
          .join('\n');
      }

      if (tag === 'ol') {
        return $$(':scope > li', node)
          .map((li, index) => (index + 1) + '. ' + childrenToMarkdown(li).trim())
          .join('\n');
      }

      if (tag === 'li') return childrenToMarkdown(node);
      if (tag === 'hr') return '---';

      if (tag === 'pre') {
        const code = $('code', node);
        const language = [...(code?.classList || [])]
          .find(name => name.startsWith('language-'))
          ?.slice('language-'.length) || '';
        const fence = String.fromCharCode(96).repeat(3);

        return fence + language + '\n' +
          (code?.textContent || node.textContent) + '\n' + fence;
      }

      return childrenToMarkdown(node);
    }

    function childrenToMarkdown(element) {
      return [...element.childNodes]
        .map(blockToMarkdown)
        .filter(Boolean)
        .join('\n\n');
    }

    const article = $('article.ghost-content');
    const hero = $('[data-post-hero]');
    const heroContent = $('[data-post-hero-content]');

    if (!article || !hero) {
      throw new Error('未找到端传媒文章主体，请确认当前页面。');
    }

    const title =
      getProperty('og:title') ||
      $('h1', heroContent)?.textContent.trim() ||
      document.title;

    const description = cleanText(getMeta('description'));
    const sourceURL = $('link[rel="canonical"]')?.href || location.href;

    const author =
      getProperty('article:author') ||
      cleanText($('[data-post-info] .author-name')?.textContent);

    const sourcePublished = getProperty('article:published_time') || '';

    const tags = $$('meta[property="article:tag"]')
      .map(meta => cleanText(meta.content))
      .filter(Boolean);

    const coverFigure = $('figure', hero);
    const coverImage = $('img', coverFigure);

    const cover =
      getImageURL(coverImage) ||
      getProperty('og:image') ||
      '';

    const coverCaption = coverFigure ? getFigureCaption(coverFigure) : '';
    const coverPreview = coverImage ? imageToMarkdown(coverImage, coverCaption) : '';

    const body = childrenToMarkdown(article)
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const frontMatter = [
      '---',
      'title: ' + yamlString(title),
      'published: ' + yamlDate(localISOString(), 'published'),
      'source_url: ' + yamlString(sourceURL),
      'author: ' + yamlString(author),
      ...(sourcePublished
        ? ['source_published: ' + yamlDate(sourcePublished, 'source_published')]
        : []),
      'description: ' + yamlString(description),
      'cover: ' + yamlString(cover),
      'cover_caption: ' + yamlString(coverCaption),
      'cover_original: ""',
      'tags: ' + JSON.stringify(tags),
      'category: ""',
      'draft: false',
      '---'
    ].join('\n');

    const content = [
      frontMatter,
      '> ' + description,
      coverPreview,
      '---',
      body
    ]
      .filter((value, index) => value !== '' || index === 2)
      .join('\n\n')
      .trim() + '\n';

    const slug = new URL(sourceURL).pathname
      .split('/')
      .filter(Boolean)
      .at(-1);

    if (!slug) throw new Error('无法从文章 URL 中提取文件名。');

    return {
      filename: slug + '.md',
      content
    };
  }

  function getUploadToken() {
    let token = GM_getValue(TOKEN_KEY, '');

    if (!token) {
      token = prompt(
        '请输入 GitHub Fine-grained Personal Access Token。\n' +
        'Token 仅保存在 Tampermonkey 的脚本存储中，不会写入源码。'
      )?.trim();

      if (!token) throw new Error('未设置 GitHub Token，已取消上传。');
      GM_setValue(TOKEN_KEY, token);
    }

    return token;
  }

  function configureUploadToken() {
    const currentToken = GM_getValue(TOKEN_KEY, '');
    const token = prompt(
      '设置 Instapaper inbox 上传 Token。\n留空则不修改当前 Token。',
      currentToken
    );

    if (token === null || token.trim() === '') return;

    GM_setValue(TOKEN_KEY, token.trim());
    alert('GitHub Token 已保存在 Tampermonkey 脚本存储中。');
  }

  function encodeBase64UTF8(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = '';
    const chunkSize = 0x8000;

    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }

    return btoa(binary);
  }

  function uploadMarkdown(article) {
    const token = getUploadToken();
    const uploadId = crypto.randomUUID();
    const uploadPath = 'inbox/theinitium/' + uploadId + '.md';
    const endpoint =
      'https://api.github.com/repos/' + INBOX_REPOSITORY +
      '/contents/' + uploadPath;

    const payload = {
      message: 'Inbox article: ' + article.filename,
      content: encodeBase64UTF8(article.content)
    };

    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'PUT',
        url: endpoint,
        headers: {
          'Accept': 'application/vnd.github+json',
          'Authorization': 'Bearer ' + token,
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28'
        },
        data: JSON.stringify(payload),
        timeout: 30000,
        onload(response) {
          let result;

          try {
            result = JSON.parse(response.responseText);
          } catch {
            reject(new Error('GitHub 返回了无法解析的响应（HTTP ' + response.status + '）。'));
            return;
          }

          if (response.status !== 201) {
            reject(new Error(
              'GitHub 上传失败（HTTP ' + response.status + '）：' +
              (result.message || '未知错误')
            ));
            return;
          }

          resolve({
            path: result.content?.path || uploadPath,
            url: result.content?.html_url || '',
            commit: result.commit?.sha || ''
          });
        },
        onerror() {
          reject(new Error('无法连接 GitHub API，请检查网络或代理设置。'));
        },
        ontimeout() {
          reject(new Error('GitHub API 请求超时。'));
        },
        onabort() {
          reject(new Error('GitHub API 请求已中止。'));
        }
      });
    });
  }

  async function uploadCurrentArticle() {
    try {
      const article = extractArticleMarkdown();
      const result = await uploadMarkdown(article);

      console.info('[Initium → Instapaper] Upload succeeded:', result);
      alert(
        '文章已提交到 Instapaper inbox。\n\n' +
        '文章：' + article.filename + '\n' +
        '中转文件：' + result.path + '\n' +
        (result.commit ? 'Commit：' + result.commit.slice(0, 12) + '\n' : '') +
        '\n后续将由 GitHub Actions 自动归档图片并部署。'
      );

      return result;
    } catch (error) {
      console.error('[Initium → Instapaper] Upload failed:', error);
      alert('剪藏或上传失败：\n' + (error.message || error));
      throw error;
    }
  }

  window.extractArticleMarkdown = extractArticleMarkdown;
  window.uploadInitiumArticleToInstapaper = uploadCurrentArticle;

  GM_registerMenuCommand('设置 Instapaper 上传 Token', configureUploadToken);

  // 只有用户主动从 Tampermonkey 菜单运行此脚本时才会执行上传。
  uploadCurrentArticle().catch(() => {});
})();
