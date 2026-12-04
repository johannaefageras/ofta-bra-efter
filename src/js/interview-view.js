// What intervju.html shows of an interview, worked out from what the interview function answers
// (supabase/functions/interview): no page, no DOM, so `npm test` can check it
// (test/interview-view.test.js). src/js/interview.js draws it.

// The names on the visitor's fridge list (restfest-pantry in localStorage, see loadPantry in app.js),
// for Restreportern's first question. The example list a new visitor sees isn't their fridge, so it
// isn't sent.
export function fridgeNames(stored) {
  if (!stored || typeof stored !== "object" || stored.example === true) return [];
  const items = Array.isArray(stored.items) ? stored.items : [];
  return items
    .filter((item) => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 60);
}

// Hittills: each of Restreportern's questions that has an answer, in a few words, with the answer.
export function answeredPairs(messages) {
  const pairs = [];
  messages.forEach((message, index) => {
    const answer = messages[index + 1];
    if (message.from === "writer" && answer?.from === "visitor") {
      pairs.push({ question: message.short || message.text, answer: answer.text });
    }
  });
  return pairs;
}

// The question waiting for an answer: Restreportern's last message.
export function currentQuestion(messages) {
  return messages.findLast((message) => message.from === "writer") ?? null;
}

// "fråga N" on the card.
export function questionNumber(messages) {
  return messages.filter((message) => message.from === "writer").length;
}

// Anteckningar: what's at home, then what else Restreportern has understood.
export function notesText(brief) {
  const pantry = (brief?.pantry ?? []).join(", ");
  const wishes = brief?.wishes ?? "";
  return [pantry, wishes].filter(Boolean).join(" · ");
}
