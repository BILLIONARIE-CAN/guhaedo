// 단지 하나만 필요할 때, 그 단지가 든 작은 조각만 읽는다.
import { AsyncLocalStorage } from 'node:async_hooks';
export const ctxStore = new AsyncLocalStorage();
const SHARDS = 512;   // ⚠️ cf/build.mjs 와 같아야 한다
export function shardOf(code) { let h = 2166136261; for (let i = 0; i < code.length; i++) h = Math.imul(h ^ code.charCodeAt(i), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return (h >>> 0) % SHARDS; }
export async function loadApt(code) {
  code = String(code || '');
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(code)) return undefined;
  const { env } = ctxStore.getStore();
  const r = await env.ASSETS.fetch('https://assets.local/_d/apt/' + shardOf(code) + '.json');
  if (!r.ok) throw new Error('조각 읽기 실패 ' + r.status);
  const s = await r.json();
  return Object.hasOwn(s, code) ? s[code] : undefined;
}
