'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.WEBHOOK_VERIFY_TOKEN = 'test-verify-token';
process.env.DRY_RUN = '1';
delete process.env.WHATSAPP_APP_SECRET;

const { verifyWebhook, verifySignature, extractMessages, handleMissedCall } = require('../src/server');

test('webhook verify: correct token returns challenge', () => {
  const q = new URLSearchParams({
    'hub.mode': 'subscribe',
    'hub.verify_token': 'test-verify-token',
    'hub.challenge': '12345',
  });
  const r = verifyWebhook(q);
  assert.equal(r.ok, true);
  assert.equal(r.body, '12345');
});

test('webhook verify: wrong token rejected', () => {
  const q = new URLSearchParams({
    'hub.mode': 'subscribe',
    'hub.verify_token': 'wrong',
    'hub.challenge': '12345',
  });
  assert.equal(verifyWebhook(q).status, 403);
});

test('signature verification with app secret', () => {
  process.env.WHATSAPP_APP_SECRET = 'shh';
  const raw = Buffer.from('{"a":1}');
  const sig = 'sha256=' + crypto.createHmac('sha256', 'shh').update(raw).digest('hex');
  assert.equal(verifySignature(raw, sig), true);
  assert.equal(verifySignature(raw, 'sha256=deadbeef'), false);
  delete process.env.WHATSAPP_APP_SECRET;
});

test('extractMessages from Meta payload', () => {
  const payload = {
    entry: [
      {
        changes: [
          {
            value: {
              messages: [{ id: 'wamid.1', from: '972500000000', type: 'text', text: { body: 'היי' } }],
              statuses: [{ id: 'wamid.0', status: 'delivered' }],
            },
          },
        ],
      },
    ],
  };
  const msgs = extractMessages(payload);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].text, 'היי');
});

test('missed-call without template records event and does not send', async () => {
  delete process.env.FIRST_MESSAGE_TEMPLATE;
  const db = { conversations: {}, processedMessageIds: [], missedCallEvents: [], leads: [] };
  const r = await handleMissedCall(db, { from: '972500000000' });
  assert.equal(r.json.sent, false);
  assert.equal(r.json.reason, 'no_approved_template_configured');
  assert.equal(db.missedCallEvents.length, 1);
});

test('missed-call respects opt-out', async () => {
  const db = {
    conversations: { '972500000000': { phone: '972500000000', state: 'opted_out', optedOut: true, history: [] } },
    processedMessageIds: [],
    missedCallEvents: [],
    leads: [],
  };
  process.env.FIRST_MESSAGE_TEMPLATE = 'some_template';
  const r = await handleMissedCall(db, { from: '972500000000' });
  assert.equal(r.json.sent, false);
  assert.equal(r.json.reason, 'opted_out');
  delete process.env.FIRST_MESSAGE_TEMPLATE;
});
