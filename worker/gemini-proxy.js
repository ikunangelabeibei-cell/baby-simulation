// Cloudflare Worker: proxies the app's AI calls so API keys stay server-side.
// Primary: Novita AI (OpenAI-compatible; `npx wrangler secret put NOVITA_API_KEY`).
// Backup: Gemini (`npx wrangler secret put GEMINI_API_KEY`). The browser always sends and
// receives Gemini-shaped JSON; openai-adapter.js translates for Novita.
import { geminiToChat, chatToGemini } from './openai-adapter.js';

export const NOVITA_URL = 'https://api.novita.ai/openai/v1/chat/completions';
// Cheapest Novita model with structured JSON output that passed our quality checks (~$0.0008 per session).
export const DEFAULT_NOVITA_MODEL = 'qwen/qwen4-35b-a3b';
export const DEFAULT_NOVITA_TIMEOUT_MS = 30000;

export const DEFAULT_ALLOWED_ORIGINS =
  'https://ikunangelabeibei-cell.github.io,https://rebeccaxu.page,https://www.rebeccaxu.page,http://localhost:8765,http://127.0.0.1:8765';
export const DEFAULT_MODEL = 'gemini-3.8-flash';
export const DEFAULT_THINKING_LEVEL = 'low';
// Backup models tried in order only when Google reports overload or rate limits (429/500/503/504).
export const DEFAULT_FALLBACK_MODELS = 'gemini-3.5-flash';
// A model that hasn't answered within this many ms is abandoned for the next one (not applied to the last model).
export const DEFAULT_ATTEMPT_TIMEOUT_MS = 15000;
export const RETRYABLE_STATUS = new Set([429, 500, 503, 504]);
export const MAX_BODY_BYTES = 32 * 1024;
export const MAX_OUTPUT_TOKENS = 4096;

// Returns the origin if it is allowed, otherwise null.
export function allowedOrigin(origin, env = {}) {
  if (!origin) return null;
  const list = String(env.ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGINS)
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return list.includes(origin) ? origin : null;
}

export function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

// Sanitises the client body: strips tools, forces thinking level, caps tokens.
export function prepareBody(body, env = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Body must be a JSON object');
  }
  const out = { ...body };
  delete out.tools;
  delete out.toolConfig;
  delete out.model;
  const gc =
    out.generationConfig && typeof out.generationConfig === 'object' && !Array.isArray(out.generationConfig)
      ? { ...out.generationConfig }
      : {};
  gc.thinkingConfig = { thinkingLevel: env.GEMINI_THINKING_LEVEL || DEFAULT_THINKING_LEVEL };
  const requested = Number(gc.maxOutputTokens);
  gc.maxOutputTokens =
    Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), MAX_OUTPUT_TOKENS) : MAX_OUTPUT_TOKENS;
  out.generationConfig = gc;
  return out;
}

// Primary model first, then fallbacks (GEMINI_FALLBACK_MODELS, comma-separated; set to "" to disable).
export function modelChain(env = {}) {
  const fallbacks = env.GEMINI_FALLBACK_MODELS ?? DEFAULT_FALLBACK_MODELS;
  const chain = [env.GEMINI_MODEL || DEFAULT_MODEL, ...String(fallbacks).split(',').map((m) => m.trim()).filter(Boolean)];
  return [...new Set(chain)];
}

export function geminiUrl(env = {}, model = env.GEMINI_MODEL || DEFAULT_MODEL) {
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
}

function json(obj, status, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });
}

function errorResponse(message, status, cors) {
  return json({ error: { message } }, status, cors);
}

export default {
  async fetch(request, env = {}) {
    const origin = allowedOrigin(request.headers.get('Origin'), env);
    if (!origin) {
      return errorResponse('Origin not allowed', 403, { Vary: 'Origin' });
    }
    const cors = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== 'POST') {
      return errorResponse('Method not allowed', 405, { ...cors, Allow: 'POST, OPTIONS' });
    }

    if (env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === 'function') {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      if (!success) return errorResponse('Too many requests, slow down', 429, cors);
    }

    const declared = Number(request.headers.get('Content-Length'));
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return errorResponse('Request body too large', 413, cors);
    }
    const raw = await request.arrayBuffer();
    if (raw.byteLength > MAX_BODY_BYTES) {
      return errorResponse('Request body too large', 413, cors);
    }

    let body;
    try {
      body = prepareBody(JSON.parse(new TextDecoder().decode(raw)), env);
    } catch {
      return errorResponse('Request body must be a JSON object', 400, cors);
    }

    if (!env.GEMINI_API_KEY && !env.NOVITA_API_KEY) {
      return errorResponse('Proxy not configured', 500, cors);
    }

    const payload = JSON.stringify(body);
    const attempts = [
      ...(env.NOVITA_API_KEY ? [{ provider: 'novita', model: env.NOVITA_MODEL || DEFAULT_NOVITA_MODEL }] : []),
      ...(env.GEMINI_API_KEY ? modelChain(env).map((model) => ({ provider: 'gemini', model })) : []),
    ];
    let last = null;
    const attemptMs = Number(env.GEMINI_ATTEMPT_TIMEOUT_MS) || DEFAULT_ATTEMPT_TIMEOUT_MS;
    const novitaMs = Number(env.NOVITA_TIMEOUT_MS) || DEFAULT_NOVITA_TIMEOUT_MS;
    for (const [i, { provider, model }] of attempts.entries()) {
      const isLast = i === attempts.length - 1;
      const ctrl = new AbortController();
      const timer = isLast ? null : setTimeout(() => ctrl.abort(), provider === 'novita' ? novitaMs : attemptMs);
      try {
        if (provider === 'novita') {
          const upstream = await fetch(NOVITA_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.NOVITA_API_KEY}` },
            body: JSON.stringify(geminiToChat(body, { model, maxTokens: MAX_OUTPUT_TOKENS })),
            signal: ctrl.signal,
          });
          const json = await upstream.json().catch(() => ({}));
          last = { text: JSON.stringify(chatToGemini(json, upstream.status)), status: upstream.ok ? 200 : upstream.status, model };
          // Any Novita failure falls through to the Gemini backup.
          if (upstream.ok && !json?.error) break;
          continue;
        }
        const upstream = await fetch(geminiUrl(env, model), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
          body: payload,
          signal: ctrl.signal,
        });
        last = { text: await upstream.text(), status: upstream.status, model };
      } catch (e) {
        const timedOut = e?.name === 'AbortError';
        last = { text: JSON.stringify({ error: { message: timedOut ? 'The AI took too long' : 'Could not reach the AI service' } }), status: timedOut ? 504 : 502, model };
        continue;
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (!RETRYABLE_STATUS.has(last.status)) break;
    }
    return new Response(last.text, {
      status: last.status,
      headers: { 'Content-Type': 'application/json', 'X-AI-Model': last.model, 'X-Gemini-Model': last.model, 'Access-Control-Expose-Headers': 'X-AI-Model, X-Gemini-Model', ...cors },
    });
  },
};
