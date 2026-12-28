'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { newConversation, handleMessage, parsePriceChoice } = require('../src/agent');

test('full demo flow: greet -> business -> price anchor -> reveal -> lead', () => {
  let conv = newConversation('972500000000');
  let r = handleMessage(conv, 'היי', { demoPriceIls: 297 });
  conv = r.conv;
  assert.equal(conv.state, 'await_business');
  assert.match(r.replies[0], /הסוכן של משה/);

  r = handleMessage(conv, 'מספרה באילת', { demoPriceIls: 297 });
  conv = r.conv;
  assert.equal(conv.state, 'await_price');
  assert.match(r.replies[0], /1,200/);

  r = handleMessage(conv, '400', { demoPriceIls: 297 });
  conv = r.conv;
  assert.equal(conv.priceGuess, 400);
  assert.equal(conv.state, 'await_name');
  assert.match(r.replies[0], /297 ₪/);

  r = handleMessage(conv, 'דודו', { demoPriceIls: 297 });
  conv = r.conv;
  assert.equal(conv.state, 'done');
  assert.equal(r.leadReady, true);
  assert.equal(conv.name, 'דודו');
});

test('price parsing variants', () => {
  assert.equal(parsePriceChoice('1,200 ₪'), 1200);
  assert.equal(parsePriceChoice('1000'), 1000);
  assert.equal(parsePriceChoice('3'), 400);
  assert.equal(parsePriceChoice('לא יודע'), null);
});

test('invalid price answer re-asks', () => {
  let conv = newConversation('972500000000');
  conv.state = 'await_price';
  const r = handleMessage(conv, 'יקר', {});
  assert.equal(r.conv.state, 'await_price');
  assert.match(r.replies[0], /בחר אחד/);
});

test('opt-out stops conversation', () => {
  let conv = newConversation('972500000000');
  conv.state = 'await_business';
  let r = handleMessage(conv, 'הסר', {});
  conv = r.conv;
  assert.equal(conv.optedOut, true);
  r = handleMessage(conv, 'היי', {});
  assert.equal(r.replies.length, 0);
});

test('demo price from options', () => {
  let conv = newConversation('972500000000');
  conv.state = 'await_price';
  const r = handleMessage(conv, '1000', { demoPriceIls: 120 });
  assert.match(r.replies[0], /120 ₪/);
});
