'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { newConversation } = require('../src/agent');
const { handleMessageWithAi, isAiEnabled, aiProvider } = require('../src/ai');

function mockFetch(replyObj, capture) {
  return async (url, init) => {
    if (capture) { capture.url = url; capture.init = init; }
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(replyObj) } }] }),
    };
  };
}

test('no key: fallback to script, fetch never called', async () => {
  let called = false;
  const conv = newConversation('972500000000');
  const r = await handleMessageWithAi(conv, 'היי', {
    env: {},
    fetchImpl: async () => { called = true; throw new Error('should not be called'); },
  });
  assert.equal(called, false);
  assert.equal(r.conv.state, 'await_business');
  assert.match(r.replies[0], /הסוכן של משה/);
  assert.equal(isAiEnabled({}), false);
  assert.equal(isAiEnabled({ OPENAI_API_KEY: 'x' }), true);
  assert.equal(isAiEnabled({ GEMINI_API_KEY: 'x' }), true);
  assert.equal(aiProvider({ GEMINI_API_KEY: 'x', OPENAI_API_KEY: 'y' }), 'gemini');
  assert.equal(aiProvider({ OPENAI_API_KEY: 'y' }), 'openai');
  assert.equal(aiProvider({}), null);
});

test('with key: AI reply used, state and business saved', async () => {
  const capture = {};
  let conv = newConversation('972500000000');
  conv.state = 'await_business';
  const r = await handleMessageWithAi(conv, 'מספרה באילת, אני דודו', {
    env: { OPENAI_API_KEY: 'test-key' },
    demoPriceIls: 297,
    fetchImpl: mockFetch({
      reply: 'מספרה באילת, יפה. כשאתה באמצע תספורת ולא עונה, הלקוח עובר למספרה הבאה. כמה לדעתך זה עולה בחודש? 1) 1,200 ₪ 2) 1,000 ₪ 3) 400 ₪',
      state: 'await_price',
      businessInfo: 'מספרה באילת',
      priceGuess: null,
      name: null,
      leadReady: false,
    }, capture),
  });
  conv = r.conv;
  assert.match(capture.url, /api\.openai\.com\/v1\/chat\/completions$/);
  assert.equal(capture.init.headers.Authorization, 'Bearer test-key');
  const sent = JSON.parse(capture.init.body);
  assert.equal(sent.model, 'gpt-4o-mini');
  assert.match(sent.messages[0].content, /הללי סושיאל/);
  assert.equal(conv.state, 'await_price');
  assert.equal(conv.businessInfo, 'מספרה באילת');
  assert.match(r.replies[0], /1,200/);
});

test('AI price reveal gets demo price appended if missing, lead needs name', async () => {
  let conv = newConversation('972500000000');
  conv.state = 'await_price';
  conv.businessInfo = 'מספרה באילת';
  let r = await handleMessageWithAi(conv, '3', {
    env: { OPENAI_API_KEY: 'test-key' },
    demoPriceIls: 297,
    fetchImpl: mockFetch({
      reply: 'בחרת 400, יפה.',
      state: 'await_name',
      businessInfo: 'מספרה באילת',
      priceGuess: 400,
      name: null,
      leadReady: false,
    }),
  });
  assert.equal(r.conv.priceGuess, 400);
  assert.match(r.replies[0], /297 ₪/);
  assert.equal(r.leadReady, false);

  conv = r.conv;
  r = await handleMessageWithAi(conv, 'דודו', {
    env: { OPENAI_API_KEY: 'test-key' },
    demoPriceIls: 297,
    fetchImpl: mockFetch({
      reply: 'מעולה דודו, רשמתי. משה יחזור אליך. אפשר לכתוב "הסר" כדי להפסיק.',
      state: 'done',
      businessInfo: 'מספרה באילת',
      priceGuess: 400,
      name: 'דודו',
      leadReady: true,
    }),
  });
  assert.equal(r.leadReady, true);
  assert.equal(r.conv.name, 'דודו');
});

test('API error: fallback to script', async () => {
  const conv = newConversation('972500000000');
  const r = await handleMessageWithAi(conv, 'היי', {
    env: { OPENAI_API_KEY: 'test-key' },
    fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
  });
  assert.equal(r.conv.state, 'await_business');
  assert.match(r.replies[0], /הסוכן של משה/);
});

test('opt-out handled by script immediately, AI not called', async () => {
  let called = false;
  const conv = newConversation('972500000000');
  conv.state = 'await_business';
  const r = await handleMessageWithAi(conv, 'הסר', {
    env: { OPENAI_API_KEY: 'test-key' },
    fetchImpl: async () => { called = true; throw new Error('should not be called'); },
  });
  assert.equal(called, false);
  assert.equal(r.conv.optedOut, true);
  assert.match(r.replies[0], /הוסרת/);
});

test('AI_BASE_URL override for OpenAI-compatible providers', async () => {
  const capture = {};
  const conv = newConversation('972500000000');
  await handleMessageWithAi(conv, 'היי', {
    env: { OPENAI_API_KEY: 'k', AI_BASE_URL: 'https://example.com/v1/', OPENAI_MODEL: 'some-model' },
    fetchImpl: mockFetch({
      reply: 'היי, אני הסוכן של משה מהללי סושיאל. איזה עסק יש לך ובאיזו עיר?',
      state: 'await_business', businessInfo: null, priceGuess: null, name: null, leadReady: false,
    }, capture),
  });
  assert.equal(capture.url, 'https://example.com/v1/chat/completions');
  assert.equal(JSON.parse(capture.init.body).model, 'some-model');
});


test('Gemini key: Google OpenAI-compatible URL, header and default model', async () => {
  const capture = {};
  const conv = newConversation('972500000000');
  conv.state = 'await_business';
  const r = await handleMessageWithAi(conv, 'מספרה באילת', {
    env: { GEMINI_API_KEY: 'gemini-test-key', OPENAI_API_KEY: 'openai-test-key' },
    fetchImpl: mockFetch({
      reply: 'מספרה באילת, יפה. כמה לדעתך זה עולה בחודש? 1) 1,200 ₪ 2) 1,000 ₪ 3) 400 ₪',
      state: 'await_price', businessInfo: 'מספרה באילת', priceGuess: null, name: null, leadReady: false,
    }, capture),
  });
  assert.equal(capture.url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(capture.init.headers.Authorization, 'Bearer gemini-test-key');
  assert.equal(JSON.parse(capture.init.body).model, 'gemini-2.5-flash-lite');
  assert.equal(r.conv.state, 'await_price');
});

test('Gemini API error: fallback to script', async () => {
  const conv = newConversation('972500000000');
  const r = await handleMessageWithAi(conv, 'היי', {
    env: { GEMINI_API_KEY: 'gemini-test-key' },
    fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }),
  });
  assert.equal(r.conv.state, 'await_business');
  assert.match(r.replies[0], /הסוכן של משה/);
});

test('Gemini opt-out handled by script immediately, AI not called', async () => {
  let called = false;
  const conv = newConversation('972500000000');
  const r = await handleMessageWithAi(conv, 'הסר', {
    env: { GEMINI_API_KEY: 'gemini-test-key' },
    fetchImpl: async () => { called = true; throw new Error('should not be called'); },
  });
  assert.equal(called, false);
  assert.equal(r.conv.optedOut, true);
});
