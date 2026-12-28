'use strict';

// ממשק מחקר על המתקשר. בכוונה מחזיר "לא ידוע" כל עוד אין מקור מאומת.
// אסור להמציא שם/עסק/עובדות על המתקשר. כשיחובר מקור אמיתי (למשל חיפוש
// ציבורי מאומת), יש להחזיר רק עובדות עם מקור, ואם אין ודאות — known: false.

async function researchCaller(_phone) {
  if (!process.env.RESEARCH_PROVIDER) {
    return { known: false, facts: [], source: null };
  }
  // TODO: חיבור ספק מחקר מאומת. עד אז לא מנחשים.
  return { known: false, facts: [], source: null };
}

module.exports = { researchCaller };
