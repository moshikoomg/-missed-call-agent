'use strict';

// אחסון דמו בלבד: קובץ JSON מקומי. לא מתאים ל-production
// (אין נעילה, אין גיבוי, לא שורד פריסה מחדש). לפרודקשן לעבור ל-DB אמיתי.

const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || (process.env.VERCEL ? '/tmp/missed-call-agent-data' : path.join(__dirname, '..', 'data'));
const FILE = path.join(DATA_DIR, 'conversations.json');

function load() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return { conversations: {}, processedMessageIds: [], missedCallEvents: [], leads: [] };
  }
}

function save(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, FILE);
}

module.exports = { load, save, FILE };
