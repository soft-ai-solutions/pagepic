// The picture in its own tab: look, cut, mark up, copy, save.
import { pictureName } from "./capture.mjs";
import { flashButton } from "./feedback.mjs";
import { loadWords, localizeDocument, t } from "./i18n.mjs";
import {
  COLORS,
  FONT,
  LETTERS,
  LINE,
  boxFrom,
  clampBox,
  createHistory,
  isTooSmall,
  markShapes,
  moveMark,
  shapeToElement,
} from "./marks.mjs";
import {
  canvasToBlob,
  composeImage,
  createDocumentPainter,
  createPainter,
  createQueue,
  isReduced,
  loadPhotograph,
  planImage,
} from "./paint.mjs";
import { getPicture, putPicture } from "./shelf.mjs";
import { createView, nextZoom } from "./view.mjs";

const api = globalThis.browser ?? globalThis.chrome;
const $ = (selector) => document.querySelector(selector);
const stage = $("#stage");
const paper = $("#paper");
const marksLayer = $("#marks");
const cropper = $("#cropper");
const options = $("#options");
const status = $("#status");
const toolButtons = [...document.querySelectorAll("#tools button")];
const saveButtons = [...document.querySelectorAll("[data-save]")];

const SVG = "http://www.w3.org/2000/svg";
const DRAWING = new Set(["arrow", "box", "pen", "highlight", "hide"]);
const TOOLS = {
  select: { hint: "hintMove" },
  crop: { hint: "hintCrop" },
  arrow: { hint: "hintArrow", color: "red", size: "medium" },
  box: { hint: "hintBox", color: "red", size: "medium" },
  pen: { hint: "hintPen", color: "red", size: "medium" },
  highlight: { hint: "hintBox", color: "yellow" },
  text: { hint: "hintText", color: "red", size: "medium" },
  hide: { hint: "hintHide" },
};
const FORMATS = {
  png: { type: "image/png" },
  jpg: { type: "image/jpeg", quality: 0.92 },
  pdf: { type: "application/pdf" },
};
const MIN_CROP = 16;
const STAGE_PADDING = 48;
const EDGE = 32;
const DOUBLE_PRESS = 500;
// A press that moves less than this is still a press.
const STILL = { mouse: 4, pen: 6, touch: 10 };

const id = location.hash.slice(1);
const queue = createQueue();
let record; // what was photographed
let painter;
let view;
let history; // of { crop, marks }
let zoom = 1;
let isFit = true;
let unit = 1; // marks grow with wide pages, which are shown smaller
let tool = "select";
let selected = -1;
let cropBox = null;
let gesture = null;
let textField = null;
let lastPress = { mark: null, time: 0 };

await loadWords();
localizeDocument(document);

// ---------- small helpers ----------

function say(text, tone = "") {
  status.textContent = text;
  status.dataset.tone = tone;
  clearTimeout(say.timer);
  if (tone !== "error") {
    say.timer = setTimeout(() => {
      status.textContent = "";
    }, 4_000);
  }
}

const styleOf = (name) => ({
  color: readChoice(`${name}.color`, TOOLS[name].color, COLORS),
  size: readChoice(`${name}.size`, TOOLS[name].size, LINE),
});

function readChoice(key, fallback, allowed) {
  try {
    const value = localStorage.getItem(key);
    return value && Object.hasOwn(allowed, value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function keepChoice(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // It then lasts as long as this page.
  }
}

/** Where a pointer is, in CSS pixels of the whole picture. */
function pointAt(event) {
  const box = paper.getBoundingClientRect();
  const { crop } = history.current;
  return {
    x: crop.x + (event.clientX - box.left) / zoom,
    y: crop.y + (event.clientY - box.top) / zoom,
  };
}

// ---------- showing ----------

function fitZoom() {
  const { crop } = history.current;
  const room = stage.clientWidth - (stage.clientWidth > 700 ? 2 * STAGE_PADDING : 24);
  return Math.min(1, Math.max(0.05, room / crop.width));
}

function drawMarks(draft = null) {
  const { marks } = history.current;
  const shown = marks.map((mark, index) =>
    gesture?.type === "move" && index === gesture.index ? gesture.mark : mark,
  );
  const written = textField?.index ?? -1; // its words are in the open field
  const groups = [...shown, ...(draft ? [draft] : [])].map((mark, index) => {
    const group = document.createElementNS(SVG, "g");
    group.dataset.index = String(index);
    if (index === written) {
      group.setAttribute("visibility", "hidden");
    }
    group.append(...markShapes(mark).map(shapeToElement));
    return group;
  });
  marksLayer.replaceChildren(...groups);
  if (selected >= 0 && selected !== written && groups[selected]) {
    const box = groups[selected].getBBox();
    const gap = 8 / zoom;
    const frame = shapeToElement([
      "rect",
      {
        class: "selection",
        x: box.x - gap,
        y: box.y - gap,
        width: box.width + 2 * gap,
        height: box.height + 2 * gap,
        rx: 6 / zoom,
        "stroke-width": 2 / zoom,
        "stroke-dasharray": `${7 / zoom} ${5 / zoom}`,
      },
    ]);
    marksLayer.append(frame);
  }
}

function showSize() {
  const { crop } = history.current;
  const plan = planImage({ width: crop.width, height: crop.height, pixelRatio: painter.pixelRatio });
  $("#size").textContent = t("pictureSize", plan.width, plan.height);
  const notes = [
    record.truncated ? t("noteTruncated") : "",
    record.isProtected ? t("noteProtected") : "",
    isReduced(plan, painter.pixelRatio) ? t("noteReduced") : "",
  ].filter(Boolean);
  $("#note").textContent = notes.join(" ");
  $("#note").hidden = notes.length === 0;
}

function layOut() {
  const { crop } = history.current;
  if (isFit) {
    zoom = fitZoom();
  }
  paper.style.width = `${crop.width * zoom}px`;
  paper.style.height = `${crop.height * zoom}px`;
  marksLayer.setAttribute("viewBox", `${crop.x} ${crop.y} ${crop.width} ${crop.height}`);
  $("#zoom-fit").textContent = `${Math.round(zoom * 100)}%`;
  view.show(crop, zoom);
  drawMarks();
  drawCropper();
  textField?.update();
}

function setZoom(next) {
  const middle = (stage.scrollTop + stage.clientHeight / 2 - paper.offsetTop) / zoom;
  isFit = next === null;
  zoom = next ?? fitZoom();
  layOut();
  stage.scrollTop = middle * zoom - stage.clientHeight / 2 + paper.offsetTop;
}

/** After every change: buttons, marks, and the copy that survives a reload. */
function refresh(previous) {
  $("#undo").disabled = !history.canUndo;
  $("#redo").disabled = !history.canRedo;
  if (selected >= history.current.marks.length) {
    selected = -1;
  }
  if (previous && previous.crop !== history.current.crop) {
    cropBox &&= { ...history.current.crop };
    layOut();
    showSize();
  } else {
    drawMarks();
  }
  showOptions();
  try {
    sessionStorage.setItem(id, JSON.stringify(history.current));
  } catch {
    // Too many marks to keep: the picture itself is safe.
  }
}

function commit(change) {
  cancelGesture(); // it was made for the marks as they are now
  const previous = history.current;
  history.push({ ...previous, ...change });
  refresh(previous);
}

function step(direction) {
  if (cancelGesture()) {
    return;
  }
  closeText(true);
  if (direction < 0 ? !history.canUndo : !history.canRedo) {
    return;
  }
  const previous = history.current;
  selected = -1;
  history[direction < 0 ? "undo" : "redo"]();
  refresh(previous);
}

// ---------- tools and their options ----------

function setTool(next) {
  cancelGesture();
  closeText(true);
  if (next === "crop") {
    // Arrow keys and Enter then belong to the box, not to the button pressed last.
    stage.focus({ preventScroll: true, focusVisible: false });
    if (tool === "crop") {
      return; // pressed again: the box stays
    }
  }
  tool = next;
  selected = -1;
  cropBox = null;
  document.body.dataset.tool = tool;
  for (const button of toolButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
    button.tabIndex = button.dataset.tool === tool ? 0 : -1;
  }
  if (tool === "crop") {
    cropBox = { ...history.current.crop };
  }
  drawMarks();
  drawCropper();
  showOptions();
}

function showOptions() {
  const mark = history.current.marks[selected];
  const name = mark ? mark.type : tool;
  const { color, size } = TOOLS[name];
  const style = styleOf(name);
  $("#hint").textContent = mark ? "" : t(TOOLS[tool].hint);
  $("#hint").hidden = Boolean(mark) || (tool === "select" && history.current.marks.length === 0);
  $("#colors").hidden = !color;
  $("#sizes").hidden = !size;
  for (const button of $("#colors").children) {
    button.setAttribute("aria-pressed", String(button.dataset.color === (mark?.color ?? style.color)));
  }
  for (const button of $("#sizes").children) {
    button.setAttribute("aria-pressed", String(button.dataset.size === (mark?.weight ?? style.size)));
  }
  $("#delete").hidden = !mark;
  $("#crop-apply").hidden = tool !== "crop";
  $("#crop-cancel").hidden = tool !== "crop";
  $("#crop-apply").disabled = tool === "crop" && isWholeCrop();
  options.hidden = tool === "select" && !mark && history.current.marks.length === 0;
}

const sizeOf = (type, weight) => (type === "text" ? LETTERS : LINE)[weight] * unit;

function restyle(change) {
  const mark = history.current.marks[selected];
  const name = mark ? mark.type : tool;
  if (change.color) {
    keepChoice(`${name}.color`, change.color);
  }
  if (change.weight) {
    keepChoice(`${name}.size`, change.weight);
  }
  if (mark) {
    const next = { ...mark, ...change };
    if (change.weight) {
      next.size = sizeOf(mark.type, change.weight);
    }
    commit({ marks: history.current.marks.with(selected, next) });
  } else {
    showOptions();
  }
  textField?.update();
}

function deleteSelected() {
  cancelGesture();
  closeText(false); // it goes with its mark
  if (selected < 0) {
    return;
  }
  const marks = history.current.marks.toSpliced(selected, 1);
  selected = -1;
  commit({ marks });
}

function buildOptions() {
  for (const color of Object.keys(COLORS)) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.color = color;
    button.style.setProperty("--swatch", COLORS[color]);
    const name = t(`color_${color}`);
    button.setAttribute("aria-label", name);
    button.title = name;
    button.addEventListener("click", () => restyle({ color }));
    $("#colors").append(button);
  }
  for (const [size, width] of Object.entries(LINE)) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.size = size;
    button.style.setProperty("--line", `${width}px`);
    const name = t(`size_${size}`);
    button.setAttribute("aria-label", name);
    button.title = name;
    button.addEventListener("click", () => restyle({ weight: size }));
    $("#sizes").append(button);
  }
}

// ---------- drawing ----------

function startMark(point) {
  const { color, size } = styleOf(tool);
  const base = { type: tool, color, weight: size, size: size ? sizeOf(tool, size) : undefined };
  switch (tool) {
    case "arrow":
      return { ...base, x1: point.x, y1: point.y, x2: point.x, y2: point.y };
    case "pen":
      return { ...base, points: [[point.x, point.y]] };
    default:
      return { ...base, ...boxFrom(point, point), seed: Math.floor(Math.random() * 2 ** 31) + 1 };
  }
}

function growMark(mark, from, point) {
  const { crop } = history.current;
  switch (mark.type) {
    case "arrow":
      return { ...mark, x2: point.x, y2: point.y };
    case "pen": {
      const [x, y] = mark.points.at(-1);
      return Math.hypot(point.x - x, point.y - y) * zoom < 3
        ? mark
        : { ...mark, points: [...mark.points, [point.x, point.y]] };
    }
    default:
      return { ...mark, ...clampBox(boxFrom(from, point), crop) };
  }
}

// Holding a drag near the edge of the window scrolls on.
function scrollAtEdge() {
  if (!gesture?.last) {
    return;
  }
  const box = stage.getBoundingClientRect();
  const { clientY } = gesture.last;
  // Only a drag that goes towards the edge: one that starts beside it and stays there keeps still.
  const towards = Math.sign(Math.trunc((clientY - gesture.from) / 16));
  const pull = clientY > box.bottom - EDGE ? 1 : clientY < box.top + EDGE ? -1 : 0;
  if (pull && pull === towards) {
    const before = stage.scrollTop;
    stage.scrollTop += pull * 14;
    if (stage.scrollTop !== before) {
      gesture.move(gesture.last);
    }
  }
  requestAnimationFrame(scrollAtEdge);
}

function beginGesture(event, details) {
  gesture = { last: null, from: event.clientY, pointerId: event.pointerId, ...details };
  paper.setPointerCapture(event.pointerId);
  event.preventDefault();
  requestAnimationFrame(function first() {
    if (gesture && !gesture.last) {
      requestAnimationFrame(first);
    } else {
      scrollAtEdge();
    }
  });
}

/** Drops a drag that is not finished; true when there was one. */
function cancelGesture() {
  const dropped = gesture;
  gesture = null;
  if (!dropped) {
    return false;
  }
  if (paper.hasPointerCapture(dropped.pointerId)) {
    paper.releasePointerCapture(dropped.pointerId);
  }
  dropped.cancel?.();
  drawMarks();
  return true;
}

function onPointerDown(event) {
  if (event.button !== 0 || gesture || event.target.closest("textarea")) {
    return;
  }
  // Before the marks are looked at: closing an empty text deletes it.
  const wasWriting = Boolean(textField);
  closeText(true);
  const point = pointAt(event);
  if (tool === "crop") {
    startCrop(event, point);
  } else if (tool === "text") {
    event.preventDefault();
    if (!wasWriting) {
      openText(point);
    }
  } else if (DRAWING.has(tool)) {
    let mark = startMark(point);
    beginGesture(event, {
      type: "draw",
      move(at) {
        mark = growMark(mark, point, pointAt(at));
        drawMarks(mark);
      },
      end() {
        if (isTooSmall(mark)) {
          drawMarks();
        } else {
          commit({ marks: [...history.current.marks, mark] });
        }
      },
    });
  } else {
    pickMark(event, point);
  }
}

function pickMark(event, point) {
  // Not event.target: closing a text may just have drawn the marks again.
  const group = document.elementFromPoint(event.clientX, event.clientY)?.closest("g[data-index]");
  selected = group ? Number(group.dataset.index) : -1;
  drawMarks();
  showOptions();
  if (selected < 0) {
    return;
  }
  const index = selected;
  const mark = history.current.marks[index];
  // The press redraws the marks, so the browser has no element left for a "dblclick": counted here, also for touch.
  const isSecond = lastPress.mark === mark && event.timeStamp - lastPress.time < DOUBLE_PRESS;
  lastPress = { mark, time: event.timeStamp };
  const still = STILL[event.pointerType] ?? STILL.mouse;
  let isMoving = false;
  beginGesture(event, {
    type: "move",
    index,
    mark,
    move(at) {
      isMoving ||= Math.hypot(at.clientX - event.clientX, at.clientY - event.clientY) >= still;
      if (isMoving) {
        const to = pointAt(at);
        this.mark = moveMark(mark, to.x - point.x, to.y - point.y);
        drawMarks();
      }
    },
    end() {
      if (isMoving) {
        commit({ marks: history.current.marks.with(index, this.mark) });
      } else if (isSecond && mark.type === "text") {
        openText(mark, index);
      }
    },
  });
}

function onPointerMove(event) {
  if (gesture) {
    gesture.last = event;
    gesture.move(event);
  }
}

function onPointerUp() {
  const done = gesture;
  gesture = null;
  done?.end();
}

// ---------- text ----------

function openText(point, index = -1) {
  const mark = history.current.marks[index];
  const field = document.createElement("textarea");
  field.className = "text-field";
  field.dir = "auto";
  field.rows = 1;
  field.spellcheck = false;
  field.setAttribute("aria-label", t("toolText"));
  field.placeholder = t("textPlaceholder");
  field.value = mark?.text ?? "";
  const measure = document.createElement("canvas").getContext("2d");
  const at = mark ? { x: mark.x, y: mark.y } : point;

  const update = () => {
    const written = history.current.marks[index]; // its style can change meanwhile
    const style = written ? { color: written.color, size: written.weight } : styleOf("text");
    const size = sizeOf("text", style.size) * zoom;
    const lines = (field.value || field.placeholder).split("\n");
    measure.font = `700 ${size}px ${FONT}`;
    const width = Math.max(...lines.map((line) => measure.measureText(line).width));
    const { crop } = history.current;
    field.style.color = COLORS[style.color];
    field.style.fontSize = `${size}px`;
    field.style.width = `${Math.ceil(width + size)}px`;
    field.style.height = `${Math.ceil(lines.length * size * 1.25 + 4)}px`;
    field.style.left = `${(at.x - crop.x) * zoom}px`;
    field.style.top = `${(at.y - crop.y) * zoom}px`;
    field.style.translate = getComputedStyle(field).direction === "rtl" ? "-100%" : "";
  };
  textField = { field, at, index, update };
  field.addEventListener("input", update);
  field.addEventListener("blur", () => closeText(true));
  field.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      closeText(false);
    } else if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      closeText(true);
    }
  });
  paper.append(field);
  update();
  drawMarks();
  field.focus();
}

function closeText(isKept) {
  if (!textField) {
    return;
  }
  const { field, at, index } = textField;
  textField = null;
  const direction = getComputedStyle(field).direction;
  const text = field.value.replace(/\s+$/, "");
  field.remove();
  const { marks } = history.current;
  const old = marks[index];
  if (!isKept || text === (old?.text ?? "")) {
    drawMarks();
    return;
  }
  if (old) {
    commit({ marks: text ? marks.with(index, { ...old, text, direction }) : marks.toSpliced(index, 1) });
    return;
  }
  const { color, size } = styleOf("text");
  commit({
    marks: [...marks, { type: "text", x: at.x, y: at.y, text, direction, color, weight: size, size: sizeOf("text", size) }],
  });
}

// ---------- cutting ----------

function isWholeCrop() {
  const { crop } = history.current;
  return (
    !cropBox ||
    ["x", "y", "width", "height"].every((side) => Math.abs(cropBox[side] - crop[side]) < 0.5) ||
    cropBox.width < MIN_CROP ||
    cropBox.height < MIN_CROP
  );
}

function drawCropper() {
  cropper.hidden = !cropBox;
  if (!cropBox) {
    return;
  }
  const { crop } = history.current;
  cropper.style.left = `${(cropBox.x - crop.x) * zoom}px`;
  cropper.style.top = `${(cropBox.y - crop.y) * zoom}px`;
  cropper.style.width = `${cropBox.width * zoom}px`;
  cropper.style.height = `${cropBox.height * zoom}px`;
}

function changeCrop(box) {
  cropBox = clampBox(box, history.current.crop);
  drawCropper();
  $("#crop-apply").disabled = isWholeCrop();
}

function startCrop(event, point) {
  const edge = event.target.dataset?.edge;
  const from = { ...cropBox };
  const isInside =
    point.x > from.x && point.x < from.x + from.width && point.y > from.y && point.y < from.y + from.height;
  // A box that already covers everything cannot move: a drag then draws a new one.
  const isMoving = isInside && !isWholeCrop();
  const move = (at) => {
    const to = pointAt(at);
    if (edge) {
      const right = from.x + from.width;
      const bottom = from.y + from.height;
      const a = { x: edge.includes("w") ? to.x : from.x, y: edge.includes("n") ? to.y : from.y };
      const b = { x: edge.includes("e") ? to.x : right, y: edge.includes("s") ? to.y : bottom };
      changeCrop(boxFrom(a, b));
    } else if (isMoving) {
      const { crop } = history.current;
      const x = Math.min(Math.max(from.x + to.x - point.x, crop.x), crop.x + crop.width - from.width);
      const y = Math.min(Math.max(from.y + to.y - point.y, crop.y), crop.y + crop.height - from.height);
      changeCrop({ ...from, x, y });
    } else {
      changeCrop(boxFrom(point, to));
    }
  };
  beginGesture(event, {
    type: "crop",
    move,
    end() {
      if (cropBox.width < MIN_CROP || cropBox.height < MIN_CROP) {
        changeCrop(from);
      }
    },
    cancel: () => changeCrop(from),
  });
}

function applyCrop() {
  if (isWholeCrop()) {
    return;
  }
  const { x, y, width, height } = cropBox;
  const left = Math.round(x);
  const top = Math.round(y);
  const crop = { x: left, y: top, width: Math.round(x + width) - left, height: Math.round(y + height) - top };
  isFit = true;
  commit({ crop });
  setTool("select");
  stage.scrollTo({ top: 0 });
}

function nudgeCrop(event) {
  const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!by || !cropBox) {
    return false;
  }
  const [dx, dy] = by.map((value) => (value * (event.altKey ? 1 : 10)) / Math.min(1, zoom));
  // Arrow keys move the lower right corner; with Shift the upper left one.
  changeCrop(
    event.shiftKey
      ? { x: cropBox.x + dx, y: cropBox.y + dy, width: cropBox.width - dx, height: cropBox.height - dy }
      : { ...cropBox, width: cropBox.width + dx, height: cropBox.height + dy },
  );
  return true;
}

// ---------- copy and save ----------

const files = new WeakMap(); // finished files of each state

/** The finished picture as a file; made once per state and format. */
function makeFile(format) {
  closeText(true);
  const state = history.current;
  const made = files.get(state) ?? {};
  files.set(state, made);
  made[format] ??= queue(async () => {
    const { crop } = state;
    const finished = {
      width: crop.width,
      height: crop.height,
      painter: createDocumentPainter(painter, record.picture, state),
    };
    if (format === "pdf") {
      const { buildPdf } = await import("./pdf.mjs");
      const { blob } = await buildPdf(finished, {
        // The title of the page could tell what was covered in the picture.
        title: pictureName(record.site, new Date(record.createdAt)),
        date: new Date(record.createdAt),
      });
      return blob;
    }
    const { canvas } = await composeImage(finished);
    const { type, quality } = FORMATS[format];
    const blob = await canvasToBlob(canvas, type, quality);
    canvas.width = 0; // a large canvas gives its memory back at once
    return blob;
  });
  made[format].catch(() => {
    delete made[format];
  });
  return made[format];
}

async function withBusy(button, work) {
  if (button.getAttribute("aria-busy") === "true") {
    return;
  }
  button.setAttribute("aria-busy", "true");
  try {
    await work();
  } finally {
    button.removeAttribute("aria-busy");
  }
}

function copy() {
  const button = $("#copy");
  return withBusy(button, async () => {
    try {
      // The file is handed over as a promise: the press still counts when a long
      // page needs a moment.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": makeFile("png") })]);
      flashButton(button, t("copied"));
      say(t("copiedLong"), "success");
    } catch {
      flashButton(button, t("copyFailed"), "error");
      say(t("copyFailedLong"), "error");
    }
  });
}

function save(format) {
  const button = saveButtons.find((other) => other.dataset.save === format);
  return withBusy(button, async () => {
    try {
      const url = URL.createObjectURL(await makeFile(format));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${pictureName(record.site, new Date(record.createdAt))}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      flashButton(button, t("saved"));
      say(t("savedLong", link.download), "success");
    } catch {
      flashButton(button, t("saveFailed"), "error");
      say(t("saveFailedLong"), "error");
    }
  });
}

// ---------- keyboard ----------

function onKey(event) {
  if (!history || event.defaultPrevented || event.target.closest?.("textarea")) {
    return;
  }
  const key = event.key.toLowerCase();
  if (event.metaKey || event.ctrlKey) {
    const run = {
      z: () => step(event.shiftKey ? 1 : -1),
      y: () => step(1),
      c: () => void copy(),
      s: () => void save("png"),
    }[key];
    if (run && !(key === "c" && String(getSelection()))) {
      event.preventDefault();
      run();
    }
    return;
  }
  if (tool === "crop" && event.key.startsWith("Arrow") && !event.target.closest?.("#tools")) {
    if (nudgeCrop(event)) {
      event.preventDefault();
    }
    return;
  }
  if (event.altKey) {
    return;
  }
  if (event.key === "Escape") {
    if (cancelGesture()) {
      return;
    }
    if (selected >= 0) {
      selected = -1;
      drawMarks();
      showOptions();
    } else {
      setTool("select");
    }
  } else if (event.key === "Enter" && tool === "crop" && !event.target.closest?.("button")) {
    event.preventDefault();
    applyCrop();
  } else if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault();
    deleteSelected();
  } else {
    const button = toolButtons.find((other) => other.dataset.key.toLowerCase() === key);
    if (button) {
      setTool(button.dataset.tool);
    }
  }
}

function onToolbarKey(event) {
  const direction = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
  const index = toolButtons.indexOf(document.activeElement);
  if (direction && index >= 0) {
    event.preventDefault();
    toolButtons[(index + direction + toolButtons.length) % toolButtons.length].focus();
  }
}

// ---------- start ----------

function showMissing() {
  $("#empty-title").textContent = t("missing");
  $("#empty-text").textContent = t("missingHint");
  document.body.classList.add("is-empty");
}

function readKept() {
  try {
    const kept = JSON.parse(sessionStorage.getItem(id));
    return Array.isArray(kept?.marks) && kept.crop?.width > 0 ? kept : null;
  } catch {
    return null;
  }
}

function wire() {
  for (const button of toolButtons) {
    const name = button.querySelector("span").textContent;
    button.title = `${name} (${button.dataset.key})`;
    button.setAttribute("aria-keyshortcuts", button.dataset.key);
    button.addEventListener("click", () => setTool(button.dataset.tool));
  }
  $("#tools").addEventListener("keydown", onToolbarKey);
  $("#undo").addEventListener("click", () => step(-1));
  $("#redo").addEventListener("click", () => step(1));
  $("#copy").addEventListener("click", copy);
  for (const button of saveButtons) {
    button.addEventListener("click", () => save(button.dataset.save));
  }
  $("#delete").addEventListener("click", deleteSelected);
  $("#crop-apply").addEventListener("click", applyCrop);
  $("#crop-cancel").addEventListener("click", () => setTool("select"));
  $("#zoom-in").addEventListener("click", () => setZoom(nextZoom(zoom, 1)));
  $("#zoom-out").addEventListener("click", () => setZoom(nextZoom(zoom, -1)));
  $("#zoom-fit").addEventListener("click", () => setZoom(isFit && zoom < 1 ? 1 : null));
  paper.addEventListener("pointerdown", onPointerDown);
  paper.addEventListener("pointermove", onPointerMove);
  paper.addEventListener("pointerup", onPointerUp);
  paper.addEventListener("pointercancel", cancelGesture);
  // The colour buttons must not take the focus away from a text being written.
  options.addEventListener("pointerdown", (event) => {
    if (textField) {
      event.preventDefault();
    }
  });
  document.addEventListener("keydown", onKey);
  let resizing;
  new ResizeObserver(() => {
    clearTimeout(resizing);
    resizing = setTimeout(() => isFit && layOut(), 80);
  }).observe(stage);
}

async function open() {
  record = id ? await getPicture(id).catch(() => null) : null;
  if (id && !record) {
    // Private windows of Firefox do not see the database of the others.
    record = await api.runtime.sendMessage({ type: "picture", id }).catch(() => null);
    if (record && api.extension?.inIncognitoContext) {
      // For a reload. This copy belongs to the private window and goes with it.
      void putPicture(record).catch(() => {});
    }
  }
  if (!record) {
    showMissing();
    return;
  }
  void api.runtime.sendMessage({ type: "opened", id }).catch(() => {});
  const { picture } = record;
  painter = await createPainter(picture, loadPhotograph);
  view = createView({ holder: $("#tiles"), root: stage, painter, queue });
  const whole = { x: 0, y: 0, width: picture.width, height: picture.height };
  history = createHistory({ crop: whole, marks: [] });
  if (record.crop) {
    history.push({ crop: clampBox(record.crop, whole), marks: [] });
  }
  const kept = readKept();
  if (kept) {
    history.push(kept);
  }
  unit = Math.min(3, Math.max(1, picture.width / 1_100));

  const title = record.title || record.site || t("untitled");
  $("#title").textContent = title;
  document.title = `${title} · Pagepic`;
  $("#empty").hidden = true;
  paper.hidden = false;
  $("#zoom").hidden = false;
  document.body.classList.add("is-ready");
  buildOptions();
  wire();
  layOut();
  showSize();
  // An area of a page that cannot be drawn on is cut out here.
  setTool(record.wantsCrop && !kept ? "crop" : "select");
  refresh();
  if (tool === "select") {
    $("#copy").focus({ focusVisible: false });
  }
}

void open().catch(showMissing);
