import { getSettings } from '../config.js';
import { getLanguageInfo } from '../subtitles/languages.js';

function extractJsonObject(raw) {
  const text = String(raw || '').trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error(`Model did not return valid JSON: ${candidate.slice(0, 200)}`);
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

async function callOpenAiCompatible({ url, apiKey, model, systemPrompt, userPrompt, extraHeaders = {} }) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      temperature: 0.25,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Provider HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content || '';
  return extractJsonObject(content);
}

async function callGemini({ apiKey, model, systemPrompt, userPrompt }) {
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');
  const candidates = [...new Set([model, 'gemini-flash-latest', 'gemini-flash-lite-latest'])];
  let lastErr = null;
  for (const m of candidates) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.25,
          responseMimeType: 'application/json',
        },
      }),
      signal: AbortSignal.timeout(120000),
    });
    if (res.ok) {
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      return extractJsonObject(text);
    }
    const errText = await res.text();
    lastErr = new Error(`Gemini (${m}) HTTP ${res.status}: ${errText.slice(0, 300)}`);
    if (![404, 429, 503].includes(res.status)) throw lastErr;
  }
  throw lastErr;
}

async function callOllama({ ollamaUrl, model, systemPrompt, userPrompt }) {
  const base = ollamaUrl.replace(/\/+$/, '');
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      format: 'json',
      options: { temperature: 0.25 },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Ollama HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }
  const data = await res.json();
  return extractJsonObject(data?.message?.content || '');
}

async function callGoogleTranslateBatch(events, targetLang = 'fa') {
  const lang = getLanguageInfo(targetLang);
  const tl = lang.googleCode || 'fa';
  const translations = {};
  // Translate in small joined batches using a unique delimiter
  const sep = '\n@@@LINE_BREAK@@@\n';
  const joined = events.map((e) => e.plainText.replace(/\n/g, ' \\n ')).join(sep);
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(joined)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Google Translate HTTP ${res.status}`);
  const data = await res.json();
  const fullTranslated = (data?.[0] || []).map((seg) => seg[0] || '').join('');
  const parts = fullTranslated.split(/\s*@@@\s*LINE_BREAK\s*@@@\s*/i);

  if (parts.length === events.length) {
    events.forEach((e, i) => {
      translations[String(e.id)] = parts[i].replace(/\s*\\n\s*/g, '\n').trim();
    });
    return { translations, new_glossary: [] };
  }

  // Fallback line-by-line if separator was altered
  for (const e of events) {
    const u = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(e.plainText)}`;
    const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
    if (r.ok) {
      const d = await r.json();
      translations[String(e.id)] = (d?.[0] || []).map((s) => s[0] || '').join('').trim();
    } else {
      translations[String(e.id)] = e.plainText;
    }
  }
  return { translations, new_glossary: [] };
}

export async function translateChunkWithProvider({
  provider,
  systemPrompt,
  userPrompt,
  chunkEvents,
  targetLang = 'fa',
}) {
  const settings = getSettings();
  const active = provider || settings.provider || 'gemini';

  switch (active) {
    case 'gemini':
      return callGemini({
        apiKey: settings.geminiApiKey,
        model: settings.geminiModel,
        systemPrompt,
        userPrompt,
      });
    case 'openai':
      if (!settings.openaiApiKey) throw new Error('OPENAI_API_KEY is not configured');
      return callOpenAiCompatible({
        url: 'https://api.openai.com/v1/chat/completions',
        apiKey: settings.openaiApiKey,
        model: settings.openaiModel,
        systemPrompt,
        userPrompt,
      });
    case 'openrouter':
      if (!settings.openrouterApiKey) throw new Error('OPENROUTER_API_KEY is not configured');
      return callOpenAiCompatible({
        url: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: settings.openrouterApiKey,
        model: settings.openrouterModel,
        systemPrompt,
        userPrompt,
        extraHeaders: { 'HTTP-Referer': 'https://localhost:3456', 'X-Title': 'SoftSubBot' },
      });
    case 'deepseek':
      if (!settings.deepseekApiKey) throw new Error('DEEPSEEK_API_KEY is not configured');
      return callOpenAiCompatible({
        url: 'https://api.deepseek.com/chat/completions',
        apiKey: settings.deepseekApiKey,
        model: settings.deepseekModel,
        systemPrompt,
        userPrompt,
      });
    case 'ollama':
      return callOllama({
        ollamaUrl: settings.ollamaUrl,
        model: settings.ollamaModel,
        systemPrompt,
        userPrompt,
      });
    case 'google':
      return callGoogleTranslateBatch(chunkEvents, targetLang);
    default:
      throw new Error(`Unsupported provider: ${active}`);
  }
}
