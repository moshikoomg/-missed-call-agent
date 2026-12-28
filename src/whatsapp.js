'use strict';

// שליחה דרך WhatsApp Cloud API הרשמי של מטא.
// הטוקן מגיע רק ממשתנה סביבה WHATSAPP_TOKEN. לעולם לא בקוד ולא בצ'אט.

const API_VERSION = process.env.WHATSAPP_API_VERSION || 'v25.0';

function isDryRun() {
  return process.env.DRY_RUN === '1' || !process.env.WHATSAPP_TOKEN || !process.env.PHONE_NUMBER_ID;
}

async function sendPayload(payload) {
  if (isDryRun()) {
    console.log('[dry-run] WhatsApp payload:', JSON.stringify(payload));
    return { ok: true, dryRun: true };
  }
  const url = `https://graph.facebook.com/${API_VERSION}/${process.env.PHONE_NUMBER_ID}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('WhatsApp API error', res.status, JSON.stringify(body));
    return { ok: false, status: res.status, body };
  }
  return { ok: true, body };
}

function sendText(to, text) {
  return sendPayload({
    messaging_product: 'whatsapp',
    to,
    type: 'text',
    text: { body: text },
  });
}

// הודעה ראשונה למי שעדיין לא כתב לנו חייבת להיות תבנית מאושרת מראש במטא.
function sendTemplate(to, templateName, languageCode = 'he', bodyParams = []) {
  const components = bodyParams.length
    ? [{ type: 'body', parameters: bodyParams.map((p) => ({ type: 'text', text: String(p) })) }]
    : [];
  return sendPayload({
    messaging_product: 'whatsapp',
    to,
    type: 'template',
    template: { name: templateName, language: { code: languageCode }, components },
  });
}

module.exports = { sendText, sendTemplate, isDryRun };
