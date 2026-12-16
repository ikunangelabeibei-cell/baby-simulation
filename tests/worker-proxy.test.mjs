import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  allowedOrigin,
  prepareBody,
  geminiUrl,
  modelChain,
  MAX_BODY_BYTES,
} from '../worker/gemini-proxy.js';

const GOOD_ORIGIN = 'https://ikunangelabeibei-cell.github.io';
const FAKE_KEY = 'test-key-not-real';

let realFetch;
let calls;

beforeEach(() => {
  realFetch = globalThis.fetch;
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function req({ method = 'POST', origin = GOOD_ORIGIN, body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (origin) h.Origin = origin;
  return new Request('https://proxy.example.workers.dev/', {
    method,
    headers: h,
    body: method === 'POST' || method === 'PUT' ? body : undefined,
  });
}

const sampleBody = JSON.stringify({
  contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
  generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 99999 },
  tools: [{ googleSearch: {} }],
  model: 'gemini-ultra-expensive',
});

// ---- pure helpers ----

test('allowedOrigin uses defaults and custom env list', () => {
  assert.equal(allowedOrigin(GOOD_ORIGIN), GOOD_ORIGIN);
  assert.equal(allowedOrigin('http://localhost:8765'), 'http://localhost:8765');
  assert.equal(allowedOrigin('https://evil.example'), null);
  assert.equal(allowedOrigin(null), null);
  const env = { ALLOWED_ORIGINS: ' https://a.test , https://b.test/ ' };
  assert.equal(allowedOrigin('https://b.test', env), 'https://b.test');
  assert.equal(allowedOrigin(GOOD_ORIGIN, env), null);
});

test('prepareBody strips tools, forces thinking level, caps tokens', () => {
  const out = prepareBody(JSON.parse(sampleBody), {});
  assert.equal(out.tools, undefined);
  assert.equal(out.model, undefined);
  assert.deepEqual(out.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
  assert.equal(out.generationConfig.maxOutputTokens, 4096);
  assert.equal(out.generationConfig.responseMimeType, 'application/json');
  const out2 = prepareBody({ contents: [], generationConfig: { maxOutputTokens: 500, thinkingConfig: { thinkingLevel: 'high' } } }, { GEMINI_THINKING_LEVEL: 'medium' });
  assert.equal(out2.generationConfig.maxOutputTokens, 500);
  assert.deepEqual(out2.generationConfig.thinkingConfig, { thinkingLevel: 'medium' });
  assert.throws(() => prepareBody([1, 2]));
  assert.throws(() => prepareBody('str'));
});

test('geminiUrl uses fixed server-side model', () => {
  assert.match(geminiUrl({}), /models\/gemini-3\.8-flash:generateContent$/);
  assert.match(geminiUrl({ GEMINI_MODEL: 'gemini-x' }), /models\/gemini-x:generateContent$/);
});

// ---- fetch handler ----

test('rejects disallowed origin with 403 and no upstream call', async () => {
  const res = await worker.fetch(req({ origin: 'https://evil.example', body: sampleBody }), { GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(calls.length, 0);
});

test('rejects missing origin with 403', async () => {
  const res = await worker.fetch(req({ origin: null, body: sampleBody }), { GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 403);
});

test('OPTIONS preflight returns 204 with CORS headers', async () => {
  const res = await worker.fetch(req({ method: 'OPTIONS' }), {});
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), GOOD_ORIGIN);
  assert.equal(res.headers.get('Vary'), 'Origin');
  assert.match(res.headers.get('Access-Control-Allow-Headers'), /Content-Type/);
  assert.equal(calls.length, 0);
});

test('GET is rejected with 405', async () => {
  const res = await worker.fetch(req({ method: 'GET' }), { GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 405);
});

test('forwards with fixed model, forced thinking level, key header', async () => {
  const res = await worker.fetch(req({ body: sampleBody }), { GEMINI_API_KEY: FAKE_KEY, GEMINI_MODEL: 'gemini-server-pick' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), GOOD_ORIGIN);
  assert.equal(res.headers.get('Vary'), 'Origin');
  const data = await res.json();
  assert.equal(data.candidates[0].content.parts[0].text, 'ok');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-server-pick:generateContent');
  assert.equal(calls[0].init.headers['x-goog-api-key'], FAKE_KEY);
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.tools, undefined);
  assert.equal(sent.model, undefined);
  assert.deepEqual(sent.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
  assert.equal(sent.generationConfig.maxOutputTokens, 4096);
});

test('default model is gemini-3.8-flash', async () => {
  await worker.fetch(req({ body: sampleBody }), { GEMINI_API_KEY: FAKE_KEY });
  assert.match(calls[0].url, /models\/gemini-3\.8-flash:generateContent$/);
});

test('passes through upstream error status and body', async () => {
  globalThis.fetch = async () => new Response('{"error":{"code":400,"message":"bad"}}', { status: 400 });
  const res = await worker.fetch(req({ body: sampleBody }), { GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.message, 'bad');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), GOOD_ORIGIN);
});

test('rejects oversize body with 413', async () => {
  const big = JSON.stringify({ contents: [{ parts: [{ text: 'x'.repeat(MAX_BODY_BYTES + 10) }] }] });
  const res = await worker.fetch(req({ body: big }), { GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 413);
  assert.equal(calls.length, 0);
});

test('rejects non-JSON body with 400', async () => {
  const res = await worker.fetch(req({ body: 'not json{' }), { GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test('missing GEMINI_API_KEY returns 500 Proxy not configured', async () => {
  const res = await worker.fetch(req({ body: sampleBody }), {});
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: { message: 'Proxy not configured' } });
  assert.equal(calls.length, 0);
});

test('rate limiter: 429 when limit fails, uses IP key', async () => {
  const keys = [];
  const env = { GEMINI_API_KEY: FAKE_KEY, RATE_LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: false }; } } };
  const res = await worker.fetch(req({ body: sampleBody, headers: { 'CF-Connecting-IP': '1.2.3.4' } }), env);
  assert.equal(res.status, 429);
  assert.deepEqual(keys, ['1.2.3.4']);
  assert.equal(calls.length, 0);
});

test('rate limiter: passes through when success', async () => {
  const env = { GEMINI_API_KEY: FAKE_KEY, RATE_LIMITER: { limit: async () => ({ success: true }) } };
  const res = await worker.fetch(req({ body: sampleBody }), env);
  assert.equal(res.status, 200);
});

// ---- model fallback ----

const okBody = JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
const overloaded = JSON.stringify({ error: { code: 503, message: 'high demand' } });

test('modelChain: primary first, default fallback, dedupe, disable with empty string', () => {
  assert.deepEqual(modelChain({}), ['gemini-3.8-flash', 'gemini-3.5-flash']);
  assert.deepEqual(modelChain({ GEMINI_MODEL: 'a', GEMINI_FALLBACK_MODELS: 'b, a ,c' }), ['a', 'b', 'c']);
  assert.deepEqual(modelChain({ GEMINI_FALLBACK_MODELS: '' }), ['gemini-3.8-flash']);
});

test('falls back to the next model when the primary is overloaded (503)', async () => {
  globalThis.fetch = async (url) => { calls.push({ url }); return calls.length === 1 ? new Response(overloaded, { status: 503 }) : new Response(okBody, { status: 200 }); };
  const res = await worker.fetch(req({ body: sampleBody }), { GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /gemini-3\.8-flash/);
  assert.match(calls[1].url, /gemini-3\.5-flash/);
  assert.equal(res.headers.get('X-Gemini-Model'), 'gemini-3.5-flash');
});

test('falls back on 429 and network errors too', async () => {
  globalThis.fetch = async (url) => { calls.push({ url }); if (calls.length === 1) throw new TypeError('network'); return new Response(okBody, { status: 200 }); };
  let res = await worker.fetch(req({ body: sampleBody }), { GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 200);
  calls = [];
  globalThis.fetch = async (url) => { calls.push({ url }); return calls.length === 1 ? new Response('{}', { status: 429 }) : new Response(okBody, { status: 200 }); };
  res = await worker.fetch(req({ body: sampleBody }), { GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
});

test('does not fall back on client errors (400), and returns last error when all models fail', async () => {
  globalThis.fetch = async (url) => { calls.push({ url }); return new Response('{"error":{"message":"bad"}}', { status: 400 }); };
  let res = await worker.fetch(req({ body: sampleBody }), { GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 400);
  assert.equal(calls.length, 1);
  calls = [];
  globalThis.fetch = async (url) => { calls.push({ url }); return new Response(overloaded, { status: 503 }); };
  res = await worker.fetch(req({ body: sampleBody }), { GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 503);
  assert.equal(calls.length, 2);
  assert.equal(res.headers.get('X-Gemini-Model'), 'gemini-3.5-flash');
});

test('abandons a hanging primary model after the attempt timeout and uses the fallback', async () => {
  globalThis.fetch = (url, init) => { calls.push({ url }); if (calls.length === 1) return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))); return Promise.resolve(new Response(okBody, { status: 200 })); };
  const res = await worker.fetch(req({ body: sampleBody }), { GEMINI_API_KEY: FAKE_KEY, GEMINI_ATTEMPT_TIMEOUT_MS: '50' });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(res.headers.get('X-Gemini-Model'), 'gemini-3.5-flash');
});

// ---- Novita primary ----

const chatOk = JSON.stringify({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } });

test('uses Novita first with the OpenAI chat format and returns Gemini-shaped JSON', async () => {
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response(chatOk, { status: 200 }); };
  const body = JSON.stringify({ systemInstruction: { parts: [{ text: 'sys' }] }, contents: [{ role: 'user', parts: [{ text: 'hi' }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' } }, propertyOrdering: ['ok'] } } });
  const res = await worker.fetch(req({ body }), { NOVITA_API_KEY: 'nv-test', GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /api\.novita\.ai/);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer nv-test');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.model, 'qwen/qwen4-35b-a3b');
  assert.deepEqual(sent.messages.map(m => m.role), ['system', 'user']);
  assert.equal(sent.response_format.json_schema.schema.type, 'object');
  assert.equal(sent.response_format.json_schema.schema.properties.ok.type, 'boolean');
  assert.ok(!('propertyOrdering' in sent.response_format.json_schema.schema));
  const out = await res.json();
  assert.equal(out.candidates[0].content.parts[0].text, '{"ok":true}');
  assert.equal(res.headers.get('X-AI-Model'), 'qwen/qwen4-35b-a3b');
});

test('falls back to Gemini when Novita fails', async () => {
  globalThis.fetch = async (url) => { calls.push({ url }); return /novita/.test(url) ? new Response('{"message":"overloaded"}', { status: 503 }) : new Response(okBody, { status: 200 }); };
  const res = await worker.fetch(req({ body: sampleBody }), { NOVITA_API_KEY: 'nv-test', GEMINI_API_KEY: FAKE_KEY });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /gemini-3\.8-flash/);
});

test('works with only a Novita key configured', async () => {
  globalThis.fetch = async (url) => { calls.push({ url }); return new Response(chatOk, { status: 200 }); };
  const res = await worker.fetch(req({ body: sampleBody }), { NOVITA_API_KEY: 'nv-test' });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
});
