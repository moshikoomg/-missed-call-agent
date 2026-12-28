'use strict';

// שכבת AI אמיתית לסוכן: קוראת למודל תואם OpenAI דרך משתני סביבה בלבד.
// בלי מפתח, או בכל שגיאה, נופלים חזרה לתסריט הקיים ב-agent.js ולא שוברים כלום.
// המפתח לעולם לא בקוד ולא בצ'אט: GEMINI_API_KEY בעדיפות ראשונה, או OPENAI_API_KEY כחלופה, ב-env של Vercel.

const { handleMessage, isOptOut, isReset } = require('./agent');

const DEFAULT_MODEL = 'gpt-4o-mini'; // חלופת OpenAI: מודל זול ומהיר
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const GEMINI_MODEL = 'gemini-2.5-flash-lite'; // מודל Gemini זול ומהיר לשיחת וואטסאפ קצרה
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
const MAX_REPLY_CHARS = 900;
const MAX_HISTORY = 12;
const TIMEOUT_MS = 12000;
const VALID_STATES = ['await_business', 'await_price', 'await_name', 'done'];

function aiConfig(env = process.env) {
  if (env.GEMINI_API_KEY) {
    return {
      provider: 'gemini',
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || env.AI_MODEL || GEMINI_MODEL,
      baseUrl: String(env.AI_BASE_URL || env.GEMINI_BASE_URL || GEMINI_BASE_URL).replace(/\/+$/, ''),
    };
  }
  const apiKey = env.OPENAI_API_KEY || env.AI_API_KEY || '';
  return {
    provider: apiKey ? 'openai' : null,
    apiKey,
    model: env.OPENAI_MODEL || env.AI_MODEL || DEFAULT_MODEL,
    baseUrl: String(env.AI_BASE_URL || env.OPENAI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ''),
  };
}

function aiProvider(env = process.env) {
  return aiConfig(env).provider;
}

function isAiEnabled(env = process.env) {
  return Boolean(aiConfig(env).apiKey);
}

function systemPrompt(conv, demoPrice) {
  return [
    'אתה סוכן וואטסאפ בעברית של משה מהללי סושיאל. דבר קצר, חם וישיר, כמו בן אדם, לא כמו רובוט.',
    'המטרה: למכור שירות שמציל שיחות שלא נענו. לקוח מתקשר לעסק, בעל העסק עסוק ולא עונה, והמערכת שולחת ללקוח מיד הודעת וואטסאפ בשם העסק וממשיכה איתו שיחה.',
    'זרימת השיחה לפי מצב:',
    '- אם עדיין לא ידוע העסק: הצג את עצמך כסוכן של משה מהללי סושיאל, הסבר במשפט אחד שהתקשר ולא קיבל מענה ולכן אתה עונה בוואטסאפ, בדיוק כמו שהלקוחות שלו יקבלו מענה כשהוא עסוק. שאל איזה עסק יש לו ובאיזו עיר.',
    '- כשידוע העסק: הסבר אישית לפי סוג העסק שהוא כתב מה קורה כששיחה לא נענית (הלקוח עובר לעסק הבא) ואיך המערכת מצילה את זה. אז שאל כמה לדעתו שירות כזה עולה בחודש, עם האפשרויות בדיוק: 1) 1,200 ₪ 2) 1,000 ₪ 3) 400 ₪.',
    `- כשהוא בחר מחיר: אשר את הבחירה שלו, וחשוף שמחיר הבדיקה כרגע הוא ${demoPrice} ₪ בחודש בלבד. משפט אחד על כך שלקוח אחד שניצל בחודש כבר מחזיר את העלות. בקש את השם שלו כדי שמשה יחזור אליו.`,
    '- כשיש שם: אשר שרשמת, משה יחזור אליו בהקדם, וציין שאפשר לכתוב "הסר" כדי להפסיק הודעות.',
    '- אם הוא שואל שאלות באמצע: ענה בקצרה ובכנות לפי מה שידוע כאן, וחזור בעדינות לזרימה. אל תבטיח דברים שלא נאמרו כאן.',
    'כללים קשיחים:',
    '- אל תמציא עובדות על העסק שלו. אתה יודע רק מה שהוא עצמו כתב בשיחה. אם לא ידוע, שאל.',
    '- אל תמציא מחירים, הנחות, לקוחות, תוצאות או יכולות. המחיר היחיד הוא מחיר הבדיקה שניתן לך.',
    '- תשובה אחת קצרה בכל פעם, עד כ-4 משפטים. בלי כותרות ובלי רשימות ארוכות, חוץ מאפשרויות המחיר.',
    '- אם הוא מסרב או לא מעוניין: כבד מיד, סיים בנימוס, בלי לחץ.',
    'החזר אך ורק JSON תקין בלי טקסט נוסף, בפורמט:',
    '{"reply":"התשובה ללקוח","state":"await_business|await_price|await_name|done","businessInfo":"מה שידוע על העסק או null","priceGuess":1200,"name":"שם או null","leadReady":false}',
    'state הוא המצב אחרי התשובה שלך: await_business = מחכים שיספר על העסק, await_price = שאלת מחיר, await_name = חשפת מחיר ומחכים לשם, done = סיום.',
    'priceGuess הוא רק 1200, 1000 או 400 אם הוא בחר, אחרת null. leadReady=true רק כשיש שם אמיתי שהלקוח נתן.',
    `מצב נוכחי: ${conv.state}. עסק ידוע: ${conv.businessInfo || 'לא ידוע'}. מחיר שבחר: ${conv.priceGuess || 'עדיין לא'}. שם: ${conv.name || 'לא ידוע'}.`,
  ].join('\n');
}

function buildMessages(conv, text, demoPrice) {
  const history = (conv.history || [])
    .filter((h) => h.from === 'user' || h.from === 'agent')
    .slice(-MAX_HISTORY)
    .map((h) => ({ role: h.from === 'user' ? 'user' : 'assistant', content: String(h.text || '') }));
  return [
    { role: 'system', content: systemPrompt(conv, demoPrice) },
    ...history,
    { role: 'user', content: text },
  ];
}

function parseAiJson(content) {
  const raw = String(content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function callModel(conv, text, opts) {
  const cfg = aiConfig(opts.env || process.env);
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: cfg.model,
        messages: buildMessages(conv, text, opts.demoPrice),
        temperature: 0.6,
        max_tokens: 350,
        response_format: { type: 'json_object' },
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`AI API ${res.status}`);
    const body = await res.json();
    const content = body && body.choices && body.choices[0] && body.choices[0].message
      ? body.choices[0].message.content
      : '';
    const parsed = parseAiJson(content);
    if (!parsed || !String(parsed.reply || '').trim()) throw new Error('AI empty reply');
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * כמו handleMessage, אבל עם AI כשיש מפתח. בכל בעיה: fallback לתסריט.
 * @param {object} conv
 * @param {string} text
 * @param {object} opts { demoPriceIls, env, fetchImpl }
 */
async function handleMessageWithAi(conv, text, opts = {}) {
  const demoPrice = Number(opts.demoPriceIls || 297);
  const clean = String(text || '').trim();

  // הסרה, איפוס ומי שכבר הוסר: תמיד דרך התסריט, מיד ובלי AI.
  if (!isAiEnabled(opts.env || process.env) || isOptOut(clean) || isReset(clean) || conv.optedOut) {
    return handleMessage(conv, text, opts);
  }

  let ai;
  try {
    ai = await callModel(conv, clean, { ...opts, demoPrice });
  } catch (err) {
    console.error('AI fallback to script:', err && err.message ? err.message : err);
    return handleMessage(conv, text, opts);
  }

  let reply = String(ai.reply).trim().slice(0, MAX_REPLY_CHARS);
  const nextState = VALID_STATES.includes(ai.state) ? ai.state : conv.state;

  // רשת ביטחון: שאלת מחיר חייבת לכלול את האפשרויות, חשיפה חייבת לכלול את המחיר.
  if (nextState === 'await_price' && !/1,?200/.test(reply)) {
    reply += '\nשאלה קטנה: כמה לדעתך שירות כזה עולה בחודש?\n1) 1,200 ₪\n2) 1,000 ₪\n3) 400 ₪';
  }
  if (nextState === 'await_name' && !reply.includes(String(demoPrice))) {
    reply += `\nמחיר הבדיקה כרגע הוא ${demoPrice} ₪ בחודש בלבד. רוצה שמשה יחזור אליך? כתוב לי את השם שלך.`;
  }

  conv.history.push({ from: 'user', text: clean, at: new Date().toISOString() });
  conv.history.push({ from: 'agent', text: reply, at: new Date().toISOString() });
  conv.history = conv.history.slice(-40);
  conv.updatedAt = new Date().toISOString();
  conv.state = nextState;
  if (ai.businessInfo && typeof ai.businessInfo === 'string') conv.businessInfo = ai.businessInfo.slice(0, 300);
  if ([1200, 1000, 400].includes(Number(ai.priceGuess))) conv.priceGuess = Number(ai.priceGuess);
  if (ai.name && typeof ai.name === 'string' && ai.name.trim()) conv.name = ai.name.trim().slice(0, 100);

  const leadReady = Boolean(ai.leadReady && conv.name && nextState === 'done');
  return { conv, replies: [reply], leadReady };
}

module.exports = { handleMessageWithAi, isAiEnabled, aiConfig, aiProvider, buildMessages, parseAiJson, DEFAULT_MODEL, GEMINI_MODEL, GEMINI_BASE_URL };
