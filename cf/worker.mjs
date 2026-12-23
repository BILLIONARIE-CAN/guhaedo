// =============================================================
//  아구구 — Cloudflare 진입점
//  정적 파일(지도·이미지·JSON·지역 페이지)은 여기를 거치지 않고 바로 나간다(무료·무제한).
//  여기로 오는 것: /api/*, /apt/{코드}, /rank, /about, /contact, /b/{id}
//  기존 api/*.js 를 그대로 쓰기 위해 Vercel 의 req/res 모양을 흉내낸다.
// =============================================================
import './.gen/env.mjs';            // ⚠️ 맨 위여야 한다 (아래 파일들이 켜질 때 바로 읽는다)
import { ctxStore } from './data.mjs';
import aptpage from './.gen/aptpage.cjs';
import search from './.gen/search.cjs';
import trade from './.gen/trade.mjs';
import apt from '../api/apt.js';
import building from '../api/building.js';
import land from '../api/land.js';

// 원본에는 '저장은 던져놓고 바로 응답' 하는 곳이 있다(실거래 캐시 등).
// Cloudflare 는 응답 뒤 남은 일을 끊으므로, 요청 중에 시작한 호출은 끝까지 기다려 준다.
const rawFetch = globalThis.fetch;
globalThis.fetch = (...a) => { const p = rawFetch(...a); const s = ctxStore.getStore(); if (s) s.ctx.waitUntil(p.then(() => {}, () => {})); return p; };

const API = { apt, building, land, search, trade };

// 주소 → [처리기, 쿼리]  (vercel.json 의 rewrites 와 같다)
function route(p) {
  let m;
  if ((m = p.match(/^\/api\/([a-z-]+)\/?$/))) return Object.hasOwn(API, m[1]) ? [API[m[1]], {}] : null;
  if ((m = p.match(/^\/apt\/([^/]+)\/?$/))) return [aptpage, { code: m[1] }];
  if ((m = p.match(/^\/b\/([^/]+)\/?$/))) return [apt, { type: 'brief', id: m[1] }];
  if ((m = p.match(/^\/(about|contact)\/?$/))) return [aptpage, { info: m[1] }];
  if ((m = p.match(/^\/region\/([^/]+)\/?$/))) return [aptpage, { region: m[1] }];   // 있는 지역은 정적 파일이 먼저 나간다
  if (/^\/rank\/?$/.test(p)) return [aptpage, { rank: 'index' }];
  if ((m = p.match(/^\/rank\/([^/]+)\/?$/))) return [aptpage, { rank: m[1] }];
  if ((m = p.match(/^\/rank\/([^/]+)\/([^/]+)\/?$/))) return [aptpage, { rank: m[1], scope: m[2] }];
  return null;
}

function run(handler, query, request) {
  return new Promise((resolve, reject) => {
    const headers = new Headers();
    const res = {
      statusCode: 200,
      setHeader(k, v) { headers.set(k, v); return res; },
      getHeader(k) { return headers.get(k); },
      status(c) { res.statusCode = c; return res; },
      json(o) { if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json; charset=utf-8'); return res.end(JSON.stringify(o)); },
      send(b) { return res.end(b); },
      end(b) { resolve(new Response(b == null ? null : b, { status: res.statusCode, headers })); return res; },
    };
    const req = { method: request.method, url: request.url, query, headers: Object.fromEntries(request.headers) };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

const NOT_FOUND = '<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>페이지를 찾을 수 없습니다 | 아구구</title></head><body style="font-family:sans-serif;text-align:center;padding:60px"><h1>페이지를 찾을 수 없습니다</h1><p><a href="/">아구구 홈으로</a></p></body></html>';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    let path; try { path = decodeURIComponent(url.pathname); } catch { path = url.pathname; }
    const hit = route(path);
    if (!hit) return new Response(NOT_FOUND, { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 });

    // 같은 주소는 저장해 둔 것을 그대로 준다 (서버 일·DB 조회를 줄인다)
    const cache = caches.default, key = new Request(url.toString());
    const saved = await cache.match(key);
    if (saved) return saved;

    const query = { ...Object.fromEntries(url.searchParams), ...hit[1] };
    let out;
    try {
      out = await ctxStore.run({ env, ctx }, () => run(hit[0], query, request));
    } catch (e) {
      console.error(path, e && e.stack || e);
      return new Response('일시적인 오류입니다. 잠시 후 다시 시도해 주세요.', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    if (out.status === 200 && /s-maxage=\d/.test(out.headers.get('Cache-Control') || '')) ctx.waitUntil(cache.put(key, out.clone()));
    return out;
  },
};
