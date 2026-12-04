// intervju.html (src/pages/intervju.njk): Restreportern's interview, for a signed-in visitor. A module,
// after account.js, using its window.restfestAccount and the plain scripts' $ and assetUrl.
//
// The interview function (supabase/functions/interview) keeps the conversation, so this page only
// draws what its last answer said: a reload, or another device, carries on from there (load). Each
// answer is one request; while it's out the controls wait, and an answer that fails stays in the box
// to be sent again. When Restreportern has enough, or the visitor presses Skriv receptet nu, the
// recipe is written and the page goes on to it, like "Hitta på ett recept" on the home page
// (fridge-ai.js).

import {
  answeredPairs,
  currentQuestion,
  fridgeNames,
  notesText,
  questionNumber,
} from "./interview-view.js";

const account = window.restfestAccount;
// Where the Edge Functions answer (src/_data/ai.js).
const api = document.querySelector('meta[name="restfest-ai"]')?.content;
const generalError = "Något gick fel. Prova igen om en stund.";

const main = $("#main");
const wait = $("[data-interview-wait]");
const signedOutView = $("[data-interview-signed-out]");
const introView = $("[data-interview-intro]");
const introStatus = $("[data-interview-intro-status]");
const startButton = $("[data-interview-start]");
const interviewView = $("[data-interview]");
const soFar = $("[data-so-far]");
const soFarList = $("[data-so-far-list]");
const card = $("[data-interview-card]");
const numberText = $("[data-question-number]");
const questionText = $("[data-question]");
const status = $("[data-interview-status]");
const suggestionsBox = $("[data-suggestions]");
const form = $("[data-answer-form]");
const answerInput = $("#interview-answer");
const sayButton = $("[data-say]");
const finishButton = $("[data-finish]");
const deadEnd = $("[data-dead-end]");
const notes = $("[data-notes]");
const notesLine = $("[data-notes-text]");
const restartLine = $("[data-restart-line]");
const restartButtons = [...document.querySelectorAll("[data-restart]")];

// The interview as the function last described it, or null before one is started.
let interview = null;
// A request is out: the controls wait for it.
let working = false;

class FunctionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// The functions answer {error} in Swedish when something is wrong; a lost connection doesn't. No
// access token is the same as the function's 401.
async function post(action, body = {}) {
  const token = await account.token().catch(() => null);
  if (!token) throw new FunctionError(401, "Logga in för att prata med Restreportern.");
  let response;
  try {
    response = await fetch(`${api}/interview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, ...body }),
    });
  } catch {
    throw new FunctionError(0, "Kunde inte nå Ofta bra efter. Kolla uppkopplingen och prova igen.");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new FunctionError(response.status, result.error || generalError);
  return result;
}

function show(view) {
  for (const element of [wait, signedOutView, introView, interviewView]) element.hidden = element !== view;
  // During the interview the page's title and intro step aside for the question (interview.css).
  main.classList.toggle("is-interviewing", view === interviewView);
}

// Signed out, or the sign-in ran out mid-interview: the interview is kept, and signing in again
// comes back here.
function showSignedOut() {
  working = false;
  $("[data-interview-login]").href = account.loginUrl();
  show(signedOutView);
}

function updateControls() {
  const open = interview?.status === "open";
  const canSay = open && interview.answersLeft > 0;
  card.setAttribute("aria-busy", String(working));
  // Read-only rather than disabled, so a phone keeps its keyboard open between answers.
  answerInput.readOnly = working;
  answerInput.hidden = !canSay;
  sayButton.hidden = !canSay;
  sayButton.disabled = working;
  finishButton.disabled = working || !(open && interview.canFinish);
  for (const button of suggestionsBox.querySelectorAll("button")) button.disabled = working || !canSay;
  for (const button of restartButtons) button.disabled = working;
  startButton.disabled = working;
}

function listItem(pair) {
  const item = document.createElement("li");
  const answer = document.createElement("strong");
  answer.textContent = pair.answer;
  item.append(`${pair.question} `, answer);
  return item;
}

function suggestionButton(text) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button interview-suggestion";
  button.textContent = text;
  button.addEventListener("click", () => say(text, { typed: false }));
  return button;
}

function render(next) {
  interview = next;
  if (!interview) {
    show(introView);
    updateControls();
    return;
  }
  show(interviewView);
  const { messages } = interview;
  const pairs = answeredPairs(messages);
  soFar.hidden = !pairs.length;
  soFarList.replaceChildren(...pairs.map(listItem));

  const question = currentQuestion(messages);
  numberText.textContent = `fråga ${questionNumber(messages)}`;
  questionText.textContent = question?.text ?? "";
  const canSay = interview.status === "open" && interview.answersLeft > 0;
  suggestionsBox.replaceChildren(...(canSay ? question?.suggestions ?? [] : []).map(suggestionButton));

  const text = notesText(interview.brief);
  notes.hidden = !text;
  notesLine.textContent = text;

  // Every answer used and nothing from home to cook with: the only way on is a new interview.
  const stuck = interview.status === "open" && interview.answersLeft === 0 && !interview.canFinish;
  form.hidden = stuck;
  deadEnd.hidden = !stuck;
  restartLine.hidden = stuck;
  if (interview.status === "writing") {
    status.textContent = "Restreportern skriver receptet just nu. Titta i din receptbok om en stund.";
  }
  updateControls();
}

async function load() {
  show(wait);
  wait.textContent = "Hämtar intervjun …";
  try {
    const result = await post("load");
    render(result.interview);
  } catch (error) {
    if (error.status === 401) showSignedOut();
    else wait.textContent = error.message;
  }
}

// A new interview, from the intro or from Börja om. The fridge list goes with it, so Restreportern's
// first question can start from what the visitor has already written down.
async function start(line) {
  if (working) return;
  working = true;
  updateControls();
  line.textContent = "Restreportern gör sig redo …";
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem("restfest-pantry"));
  } catch {}
  try {
    const result = await post("start", { pantry: fridgeNames(stored) });
    working = false;
    line.textContent = "";
    status.textContent = "";
    answerInput.value = "";
    render(result.interview);
  } catch (error) {
    working = false;
    updateControls();
    if (error.status === 401) showSignedOut();
    else line.textContent = error.message;
  }
}

// One answer, typed or tapped. A typed one leaves the box only once it has been stored.
async function say(text, { typed }) {
  if (working || !interview) return;
  const message = text.trim();
  if (!message) {
    status.textContent = "Skriv något först.";
    answerInput.focus();
    return;
  }
  working = true;
  status.textContent = "Restreportern skriver …";
  updateControls();
  try {
    const result = await post("say", { id: interview.id, message });
    working = false;
    status.textContent = "";
    if (typed) answerInput.value = "";
    render(result.interview);
    if (result.ready && result.interview.canFinish) finish();
  } catch (error) {
    working = false;
    updateControls();
    if (error.status === 401) showSignedOut();
    else status.textContent = error.message;
  }
}

async function finish() {
  if (working || !interview) return;
  working = true;
  updateControls();
  status.textContent = "Restreportern skriver receptet. Det tar ungefär en halv minut …";
  const slow = setTimeout(() => {
    status.textContent = "Snart klart …";
  }, 25000);
  try {
    const result = await post("finish", { id: interview.id });
    // Cache the recipe and queue a retry of saving it before leaving, as fridge-ai.js does.
    account.noteGenerated(result);
    status.textContent = "Klart. Öppnar receptet …";
    location.href = assetUrl(`nytt-recept.html?id=${encodeURIComponent(result.id)}`);
  } catch (error) {
    working = false;
    updateControls();
    if (error.status === 401) showSignedOut();
    else status.textContent = error.message;
  } finally {
    clearTimeout(slow);
  }
}

if (!account || !api) {
  wait.textContent = "Restreportern är inte på plats just nu.";
} else {
  startButton.addEventListener("click", () => start(introStatus));
  for (const button of restartButtons) button.addEventListener("click", () => start(status));
  finishButton.addEventListener("click", finish);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    say(answerInput.value, { typed: true });
  });
  // Enter sends, as in a chat; Shift+Enter is a new line (sent as a space).
  answerInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    form.requestSubmit();
  });
  // Back from the new recipe, the browser may show this page as it was left, mid-"Öppnar receptet".
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    working = false;
    status.textContent = "";
    if (account.signedIn()) load();
  });
  // Signed in or out in another tab, or the sign-in ran out.
  document.addEventListener("restfest:account", () => {
    if (!account.signedIn()) showSignedOut();
    else if (!signedOutView.hidden) load();
  });
  if (account.signedIn()) load();
  else showSignedOut();
}
