// Translates the app's Gemini-style generateContent request into an OpenAI-compatible chat request
// (used for Novita AI), and the chat response back into Gemini's shape, so the browser code is unchanged.

// Gemini schema (type: 'OBJECT', propertyOrdering, …) → standard JSON Schema.
export function toJsonSchema(node) {
  if (Array.isArray(node)) return node.map(toJsonSchema);
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'propertyOrdering' || key === 'nullable') continue;
    if (key === 'type' && typeof value === 'string') out.type = value.toLowerCase();
    else if (key === 'properties') out.properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJsonSchema(v)]));
    else out[key] = toJsonSchema(value);
  }
  if (node.nullable && out.type) out.type = [out.type, 'null'];
  return out;
}

const textOf = parts => (parts || []).map(p => p?.text || '').join('');

export function geminiToChat(body, { model, maxTokens = 4096, disableThinking = true } = {}) {
  const messages = [];
  const system = textOf(body.systemInstruction?.parts);
  if (system) messages.push({ role: 'system', content: system });
  for (const c of body.contents || []) messages.push({ role: c.role === 'model' ? 'assistant' : 'user', content: textOf(c.parts) });
  const gc = body.generationConfig || {};
  const chat = { model, messages, max_tokens: Math.min(Number(gc.maxOutputTokens) || maxTokens, maxTokens), stream: false };
  if (typeof gc.temperature === 'number') chat.temperature = gc.temperature;
  if (gc.responseSchema) chat.response_format = { type: 'json_schema', json_schema: { name: 'response', schema: toJsonSchema(gc.responseSchema) } };
  else if (gc.responseMimeType === 'application/json') chat.response_format = { type: 'json_object' };
  // Reasoning models answer faster and cheaper without a long hidden "thinking" pass.
  if (disableThinking) { chat.enable_thinking = false; chat.chat_template_kwargs = { enable_thinking: false, thinking: false }; }
  return chat;
}

// Chat completion (or an error body) → Gemini-shaped JSON the browser already understands.
export function chatToGemini(json, status) {
  if (status >= 400 || json?.error) {
    const message = json?.error?.message || json?.message || json?.reason || `Model provider error (${status})`;
    return { error: { code: status, message } };
  }
  const choice = json?.choices?.[0];
  const text = choice?.message?.content ?? '';
  const finish = choice?.finish_reason === 'length' ? 'MAX_TOKENS' : choice?.finish_reason === 'content_filter' ? 'SAFETY' : 'STOP';
  return { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: finish }], usageMetadata: json?.usage || null };
}
