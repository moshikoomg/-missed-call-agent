'use strict';

// שרת דמו: webhook של מטא + endpoint לשיחה שלא נענתה.
// הרצה: node src/server.js   (קורא .env אם קיים)

const http = require('http');
const crypto = require('crypto');
const { newConversation } = require('./agent');
const { handleMessageWithAi, isAiEnabled, aiProvider } = require('./ai');
const { sendText, sendTemplate, isDryRun } = require('./whatsapp');
const store = require('./store');

try {
  if (typeof process.loadEnvFile === 'function' && !process.env.VERCEL) {
    process.loadEnvFile(require('path').join(__dirname, '..', '.env'));
  }
} catch {
  /* אין .env — עובדים עם משתני סביבה של המערכת */
}

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// אימות webhook של מטא (GET)
function verifyWebhook(query) {
  const mode = query.get('hub.mode');
  const token = query.get('hub.verify_token');
  const challenge = query.get('hub.challenge');
  const expected = process.env.WEBHOOK_VERIFY_TOKEN;
  if (!expected) return { ok: false, status: 503, body: 'WEBHOOK_VERIFY_TOKEN not configured' };
  if (mode === 'subscribe' && timingSafeEqualStr(token, expected)) {
    return { ok: true, status: 200, body: challenge || '' };
  }
  return { ok: false, status: 403, body: 'Forbidden' };
}

// אימות חתימת X-Hub-Signature-256 אם הוגדר WHATSAPP_APP_SECRET
function verifySignature(rawBody, signatureHeader) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return true; // לדמו בלבד; בפרודקשן חובה להגדיר
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const expected =
    'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return timingSafeEqualStr(signatureHeader, expected);
}

function extractMessages(payload) {
  const out = [];
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const msg of value.messages || []) {
        if (msg.type === 'text' && msg.text && msg.from) {
          out.push({ id: msg.id, from: msg.from, text: msg.text.body || '' });
        } else if (msg.from) {
          out.push({ id: msg.id, from: msg.from, text: '', nonText: msg.type });
        }
      }
    }
  }
  return out;
}

async function processInboundMessage(db, msg) {
  if (msg.id && db.processedMessageIds.includes(msg.id)) return;
  if (msg.id) db.processedMessageIds.push(msg.id);
  db.processedMessageIds = db.processedMessageIds.slice(-1000);

  let conv = db.conversations[msg.from] || newConversation(msg.from);
  const text = msg.nonText ? 'היי' : msg.text;
  const result = await handleMessageWithAi(conv, text, { demoPriceIls: process.env.DEMO_PRICE_ILS });
  conv = result.conv;
  db.conversations[msg.from] = conv;

  for (const reply of result.replies) {
    await sendText(msg.from, reply);
  }

  if (result.leadReady) {
    const lead = {
      phone: msg.from,
      name: conv.name,
      businessInfo: conv.businessInfo,
      priceGuess: conv.priceGuess,
      at: new Date().toISOString(),
    };
    db.leads.push(lead);
    console.log('[lead]', JSON.stringify(lead));
    // התראה למשה בוואטסאפ רק אם הוגדר מספר. שים לב: הודעת טקסט חופשי
    // עובדת רק בתוך חלון 24 שעות; אחרת צריך תבנית מאושרת.
    if (process.env.OWNER_NOTIFY_NUMBER) {
      await sendText(
        process.env.OWNER_NOTIFY_NUMBER,
        `ליד חדש מהסוכן:\nשם: ${lead.name}\nטלפון: ${lead.phone}\nעסק: ${lead.businessInfo}\nבחר מחיר: ${lead.priceGuess} ₪`
      );
    }
  }
}

async function handleMissedCall(db, body) {
  const from = String(body.from || '').replace(/[^\d]/g, '');
  if (!from) return { status: 400, json: { ok: false, error: 'missing from' } };

  const event = {
    from,
    to: body.to || null,
    businessId: body.businessId || null,
    at: body.timestamp || new Date().toISOString(),
    sent: false,
    reason: null,
  };

  let conv = db.conversations[from] || newConversation(from);
  if (conv.optedOut) {
    event.reason = 'opted_out';
    db.missedCallEvents.push(event);
    return { status: 200, json: { ok: true, sent: false, reason: event.reason } };
  }

  const template = process.env.FIRST_MESSAGE_TEMPLATE;
  if (!template) {
    // בלי תבנית מאושרת אסור לשלוח הודעה ראשונה. רק רושמים אירוע.
    event.reason = 'no_approved_template_configured';
    db.missedCallEvents.push(event);
    db.conversations[from] = conv;
    return { status: 200, json: { ok: true, sent: false, reason: event.reason } };
  }

  const res = await sendTemplate(
    from,
    template,
    process.env.FIRST_MESSAGE_TEMPLATE_LANG || 'he',
    body.templateParams || []
  );
  event.sent = !!res.ok;
  if (!res.ok) event.reason = 'whatsapp_api_error';
  db.missedCallEvents.push(event);

  if (res.ok) {
    // כשהמתקשר יענה, הסוכן ממשיך משאלת העסק.
    conv.state = 'await_business';
    conv.history.push({ from: 'agent', text: `[template:${template}]`, at: new Date().toISOString() });
  }
  db.conversations[from] = conv;
  return { status: 200, json: { ok: true, sent: event.sent, reason: event.reason } };
}

function readBody(req) {
  // Vercel may pre-parse JSON into req.body; prefer the raw stream when available.
  if (req.body !== undefined && req.body !== null && req.body !== '') {
    if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
    if (typeof req.body === 'string') return Promise.resolve(Buffer.from(req.body));
    return Promise.resolve(Buffer.from(JSON.stringify(req.body)));
  }
  if (req.readableEnded || req.complete) return Promise.resolve(Buffer.alloc(0));
  return new Promise((resolve) => {
    const chunks = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (chunks.length) return resolve(Buffer.concat(chunks));
      if (req.body !== undefined && req.body !== null) {
        if (Buffer.isBuffer(req.body)) return resolve(req.body);
        if (typeof req.body === 'string') return resolve(Buffer.from(req.body));
        return resolve(Buffer.from(JSON.stringify(req.body)));
      }
      return resolve(Buffer.alloc(0));
    };
    req.on('data', (c) => chunks.push(c));
    req.on('end', finish);
    req.on('close', finish);
    req.on('error', finish);
    // Vercel can pre-consume the stream without emitting end to late listeners.
    setTimeout(finish, 2000).unref?.();
  });
}

function normalizePath(pathname) {
  if (pathname === '/api' || pathname === '/api/index' || pathname === '/') return '/health';
  if (pathname.startsWith('/api/')) return pathname.slice(4);
  return pathname;
}

async function handler(req, res) {
    const url = new URL(req.url || '/', 'http://localhost');
    url.pathname = normalizePath(url.pathname);
    const send = (status, body, type = 'text/plain; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type });
      res.end(body);
    };

    try {


      if (req.method === 'GET' && url.pathname === '/subscribe') {
        if (!timingSafeEqualStr(url.searchParams.get('key'), process.env.WEBHOOK_VERIFY_TOKEN)) return send(403, 'Forbidden');
        const waba = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '2142668699968926';
        const version = process.env.WHATSAPP_API_VERSION || 'v25.0';
        const r = await fetch(`https://graph.facebook.com/${version}/${waba}/subscribed_apps`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` } });
        const body = await r.text();
        return send(r.status, body, 'application/json');
      }

      if (req.method === 'GET' && url.pathname === '/privacy') {
        return send(200, `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>מדיניות פרטיות - הללי סושיאל</title></head><body><h1>מדיניות פרטיות - הללי סושיאל</h1><p>הללי סושיאל משתמשת במספר הטלפון ובהודעות וואטסאפ שנשלחות אלינו רק כדי לענות לפניות, לתת שירות ולתאם פגישות.</p><p>איננו מוכרים מידע אישי לצדדים שלישיים. מידע נשמר רק ככל שנדרש למתן השירות ועמידה בחוק.</p><p>לבקשת מחיקה או הסרה, שלחו הודעת וואטסאפ עם המילה הסר או פנו למשה הללי בטלפון 054-632-3533.</p><p>עודכן: 28 בדצמבר 2026.</p></body></html>`, 'text/html; charset=utf-8');
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        return send(200, JSON.stringify({ ok: true, dryRun: isDryRun(), ai: isAiEnabled(), aiProvider: aiProvider() }), 'application/json');
      }

      if (req.method === 'GET' && url.pathname === '/webhook') {
        const result = verifyWebhook(url.searchParams);
        return send(result.status, result.body);
      }

      if (req.method === 'POST' && url.pathname === '/webhook') {
        const raw = await readBody(req);
        if (!verifySignature(raw, req.headers['x-hub-signature-256'])) {
          return send(403, 'Bad signature');
        }
        let payload;
        try {
          payload = JSON.parse(raw.toString('utf8') || '{}');
        } catch {
          return send(400, 'Bad JSON');
        }
        // מטא מצפה לתשובה מהירה; מעבדים ואז עונים 200.
        const db = store.load();
        for (const msg of extractMessages(payload)) {
          await processInboundMessage(db, msg);
        }
        store.save(db);
        return send(200, 'OK');
      }

      if (req.method === 'POST' && url.pathname === '/missed-call') {
        const secret = process.env.MISSED_CALL_SECRET;
        if (!secret) return send(503, JSON.stringify({ ok: false, error: 'MISSED_CALL_SECRET not configured' }), 'application/json');
        if (!timingSafeEqualStr(req.headers['x-missed-call-secret'], secret)) {
          return send(403, JSON.stringify({ ok: false, error: 'Forbidden' }), 'application/json');
        }
        const raw = await readBody(req);
        let body;
        try {
          body = JSON.parse(raw.toString('utf8') || '{}');
        } catch {
          return send(400, JSON.stringify({ ok: false, error: 'Bad JSON' }), 'application/json');
        }
        const db = store.load();
        const result = await handleMissedCall(db, body);
        store.save(db);
        return send(result.status, JSON.stringify(result.json), 'application/json');
      }

      return send(404, 'Not found');
    } catch (err) {
      console.error(err);
      return send(500, 'Internal error');
    }
}

function createServer() {
  return http.createServer(handler);
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, () => {
    console.log(`missed-call-agent listening on :${port} (dryRun=${isDryRun()})`);
  });
}

module.exports = { handler, normalizePath, createServer, verifyWebhook, verifySignature, extractMessages, handleMissedCall };
