// The small window: three choices, and the progress of a picture being taken.
import { ERRORS } from "./errors.mjs";
import { loadWords, localizeDocument, t } from "./i18n.mjs";

const api = globalThis.browser ?? globalThis.chrome;
const $ = (selector) => document.querySelector(selector);
const choices = $("#choices");
const working = $("#working");
const progress = $("#progress");
const cancelButton = $("#cancel");
const status = $("#status");
const buttons = [...choices.querySelectorAll("button")];

const COMMANDS = { "capture-full": "full", "capture-visible": "visible", "capture-area": "area" };

await loadWords();
localizeDocument(document);
// The page waits for this tab only: ask once, before anything else happens.
const currentTab = api.tabs
  .query({ active: true, currentWindow: true })
  .then(([tab]) => tab);

function say(text, tone = "") {
  status.textContent = text;
  status.dataset.tone = tone;
}

function sayError(code) {
  say(t(ERRORS[code] ?? "errorFailed"), "error");
}

async function start(button) {
  say("");
  for (const other of buttons) {
    other.disabled = true;
  }
  button.setAttribute("aria-busy", "true");
  let answer = null;
  try {
    const tab = await currentTab;
    answer = await api.runtime.sendMessage({ type: "start", mode: button.dataset.mode, tabId: tab.id });
  } catch {
    // Told below, like every other failure.
  }
  if (answer?.ok) {
    window.close();
    return;
  }
  button.removeAttribute("aria-busy");
  for (const other of buttons) {
    other.disabled = false;
  }
  button.focus();
  sayError(answer?.error);
}

function showRunning(running) {
  const isRunning = Boolean(running);
  if (working.hidden === isRunning) {
    choices.hidden = isRunning;
    working.hidden = !isRunning;
    (isRunning ? cancelButton : buttons[0]).focus();
  }
  if (isRunning) {
    const percent = String(Math.round(running.progress * 100));
    progress.setAttribute("aria-valuenow", percent);
    progress.style.setProperty("--done", `${percent}%`);
  }
}

async function watch() {
  const tab = await currentTab;
  const state = await api.runtime.sendMessage({ type: "state", tabId: tab?.id }).catch(() => null);
  if (state?.error) {
    sayError(state.error);
  }
  const wasRunning = !working.hidden;
  showRunning(state?.running);
  if (state?.running) {
    setTimeout(watch, 250);
  } else if (wasRunning && !state?.error) {
    window.close(); // the picture is open in its own tab
  }
}

async function showShortcuts() {
  const list = (await api.commands?.getAll?.().catch(() => [])) ?? [];
  for (const { name, shortcut } of list) {
    const key = choices.querySelector(`[data-mode="${COMMANDS[name]}"] kbd`);
    if (key && shortcut) {
      key.textContent = shortcut;
      key.hidden = false;
    }
  }
}

for (const button of buttons) {
  button.addEventListener("click", () => void start(button));
}
choices.addEventListener("keydown", (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  const index = buttons.indexOf(document.activeElement);
  if (step && index >= 0) {
    event.preventDefault();
    buttons[(index + step + buttons.length) % buttons.length].focus();
  }
});
cancelButton.addEventListener("click", () => {
  cancelButton.disabled = true; // the window closes as soon as the page is back in place
  void api.runtime.sendMessage({ type: "cancel" }).catch(() => null);
});

void watch();
void showShortcuts();
