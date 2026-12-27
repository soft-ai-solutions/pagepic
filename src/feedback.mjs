// The outcome of a press, shown on the pressed button itself.

const FEEDBACK_MS = 2_200;
const PATHS = { success: "M5 12.5l4.5 4.5L19 7.5", error: "M12 7v6M12 16.6v.1" };
const running = new WeakMap();

function icon(tone) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("class", "icon icon-outcome");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", PATHS[tone]);
  path.setAttribute("pathLength", "1");
  svg.append(path);
  return svg;
}

/** Green with a check mark, or red; its own label comes back after a moment. */
export function flashButton(button, text, tone = "success") {
  const before = running.get(button);
  clearTimeout(before?.timer);
  const content = before?.content ?? [...button.childNodes];
  button.style.minWidth ||= `${Math.ceil(button.getBoundingClientRect().width)}px`;
  button.classList.remove("is-success", "is-error");
  button.classList.add(`is-${tone}`);
  const label = document.createElement("span");
  label.textContent = text;
  button.replaceChildren(icon(tone), label);
  const timer = setTimeout(() => {
    running.delete(button);
    button.classList.remove("is-success", "is-error");
    button.style.minWidth = "";
    button.replaceChildren(...content);
  }, FEEDBACK_MS);
  running.set(button, { content, timer });
}
