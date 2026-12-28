'use strict';

// לוגיקת שיחה של הסוכן לדמו. פונקציה טהורה: מקבלת מצב + הודעה, מחזירה מצב חדש + תשובות.
// בלי עובדות מומצאות על עסק המתקשר: משתמשים רק במה שהמתקשר עצמו כתב.

const OPT_OUT_WORDS = ['הסר', 'הסרה', 'stop', 'unsubscribe', 'לא מעוניין', 'לא מעוניינת', 'תפסיק', 'די'];
const RESET_WORDS = ['התחלה', 'reset', 'מהתחלה'];

function newConversation(phone) {
  return {
    phone,
    state: 'new',
    businessInfo: null,
    priceGuess: null,
    name: null,
    optedOut: false,
    history: [],
    updatedAt: new Date().toISOString(),
  };
}

function parsePriceChoice(text) {
  const t = String(text || '').replace(/[,₪\s]/g, '');
  if (/1200/.test(t) || t === '1') return 1200;
  if (/1000/.test(t) || t === '2') return 1000;
  if (/(^|\D)400(\D|$)/.test(t) || t === '3') return 400;
  return null;
}

function isOptOut(text) {
  const t = String(text || '').trim().toLowerCase();
  return OPT_OUT_WORDS.some((w) => t === w || t.startsWith(w + ' '));
}

function isReset(text) {
  const t = String(text || '').trim().toLowerCase();
  return RESET_WORDS.includes(t);
}

/**
 * @param {object} conv מצב שיחה קיים (או newConversation)
 * @param {string} text הודעת המשתמש
 * @param {object} opts { demoPriceIls }
 * @returns {{conv: object, replies: string[], leadReady: boolean}}
 */
function handleMessage(conv, text, opts = {}) {
  const demoPrice = Number(opts.demoPriceIls || 297);
  const replies = [];
  let leadReady = false;
  const clean = String(text || '').trim();

  conv.history.push({ from: 'user', text: clean, at: new Date().toISOString() });
  conv.updatedAt = new Date().toISOString();

  const say = (msg) => {
    replies.push(msg);
    conv.history.push({ from: 'agent', text: msg, at: new Date().toISOString() });
  };

  if (conv.optedOut && !isReset(clean)) {
    return { conv, replies, leadReady };
  }

  if (isOptOut(clean)) {
    conv.optedOut = true;
    conv.state = 'opted_out';
    say('הוסרת מהרשימה, לא נשלח אליך עוד הודעות. תודה על הזמן 🙂');
    return { conv, replies, leadReady };
  }

  if (isReset(clean)) {
    const phone = conv.phone;
    conv = newConversation(phone);
  }

  switch (conv.state) {
    case 'new': {
      say(
        'היי, אני הסוכן של משה מהללי סושיאל 🙂\n' +
          'התקשרת הרגע ולא קיבלת מענה, אז אני עונה במקומו בוואטסאפ. בדיוק ככה הלקוחות שלך יקבלו מענה כשתהיה עסוק ולא תוכל לענות.\n\n' +
          'ספר לי בקצרה: איזה עסק יש לך ובאיזו עיר?'
      );
      conv.state = 'await_business';
      break;
    }

    case 'await_business': {
      conv.businessInfo = clean;
      say(
        'תודה. תחשוב על זה ככה: לקוח מתקשר, אתה באמצע עבודה ולא עונה, והוא פשוט מתקשר לעסק הבא. ' +
          'המערכת הזו שולחת לו מיד הודעת וואטסאפ בשם העסק שלך, ממשיכה איתו שיחה, ועוזרת לקבוע או להשאיר פרטים. ככה שיחה שלא נענתה לא הופכת ללקוח אבוד.\n\n' +
          'שאלה קטנה: כמה לדעתך שירות כזה עולה בחודש?\n' +
          '1) 1,200 ₪\n2) 1,000 ₪\n3) 400 ₪'
      );
      conv.state = 'await_price';
      break;
    }

    case 'await_price': {
      const choice = parsePriceChoice(clean);
      if (!choice) {
        say('בחר אחד מהמחירים: 1,200 ₪, 1,000 ₪ או 400 ₪ בחודש. אפשר לכתוב רק את המספר.');
        break;
      }
      conv.priceGuess = choice;
      say(
        `בחרת ${choice.toLocaleString('he-IL')} ₪. האמת? מחיר הבדיקה כרגע הוא ${demoPrice} ₪ בחודש בלבד.\n` +
          'אם המערכת מצילה לך אפילו לקוח אחד בחודש, היא כבר החזירה את עצמה.\n\n' +
          'רוצה שמשה יחזור אליך עם פרטים? כתוב לי את השם שלך.'
      );
      conv.state = 'await_name';
      break;
    }

    case 'await_name': {
      if (/^(לא|לא תודה|אין צורך)$/.test(clean)) {
        say('בסדר גמור, בלי לחץ. אם תרצה בהמשך, פשוט כתוב כאן ומשה יחזור אליך. תודה על הזמן 🙂');
        conv.state = 'done';
        break;
      }
      conv.name = clean;
      leadReady = true;
      say(
        `מעולה ${conv.name}, רשמתי. משה מהללי סושיאל יחזור אליך בהקדם עם כל הפרטים.\n` +
          'אם תרצה להפסיק לקבל הודעות, כתוב "הסר".'
      );
      conv.state = 'done';
      break;
    }

    case 'done': {
      say('הפרטים שלך אצל משה, הוא יחזור אליך בהקדם. אם יש עוד שאלה, כתוב כאן ואעביר לו.');
      conv.history.push({ from: 'note', text: 'הודעה נוספת אחרי סיום: ' + clean, at: new Date().toISOString() });
      break;
    }

    default: {
      conv.state = 'new';
      return handleMessage(conv, clean, opts);
    }
  }

  return { conv, replies, leadReady };
}

module.exports = { newConversation, handleMessage, parsePriceChoice, isOptOut, isReset };
