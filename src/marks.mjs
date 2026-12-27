// What the user draws on a picture. A mark is plain data in CSS pixels of the
// whole picture; the same shapes are shown on the screen and written into the
// file, so both always look alike.

const SVG = "http://www.w3.org/2000/svg";
export const COLORS = {
  red: "#e02d2d",
  orange: "#f07c00",
  yellow: "#ffd60a",
  green: "#1f9d55",
  blue: "#1f6feb",
  black: "#17181a",
  white: "#ffffff",
};
export const LINE = { thin: 3, medium: 5, thick: 9 };
export const LETTERS = { thin: 18, medium: 28, thick: 44 };
export const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif";
const LINE_HEIGHT = 1.25;

const number = (value) => Number(value.toFixed(2));

/** A box from two corners, in any direction. */
export function boxFrom(a, b) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

/** The part of a box that lies inside another one. */
export function clampBox(box, limits) {
  const x = Math.min(Math.max(box.x, limits.x), limits.x + limits.width);
  const y = Math.min(Math.max(box.y, limits.y), limits.y + limits.height);
  const right = Math.min(Math.max(box.x + box.width, limits.x), limits.x + limits.width);
  const bottom = Math.min(Math.max(box.y + box.height, limits.y), limits.y + limits.height);
  return { x, y, width: right - x, height: bottom - y };
}

export function moveMark(mark, dx, dy) {
  switch (mark.type) {
    case "arrow":
      return { ...mark, x1: mark.x1 + dx, y1: mark.y1 + dy, x2: mark.x2 + dx, y2: mark.y2 + dy };
    case "pen":
      return { ...mark, points: mark.points.map(([x, y]) => [x + dx, y + dy]) };
    default:
      return { ...mark, x: mark.x + dx, y: mark.y + dy };
  }
}

/** Too small to be meant: a click with a drawing tool leaves nothing behind. */
export function isTooSmall(mark) {
  switch (mark.type) {
    case "arrow":
      return Math.hypot(mark.x2 - mark.x1, mark.y2 - mark.y1) < 8;
    case "pen":
      return mark.points.length < 2;
    case "text":
      return !mark.text.trim();
    default:
      return mark.width < 5 || mark.height < 5;
  }
}

// ---------- shapes ----------

/** A tapered arrow, as one outline from the tail to the point. */
export function arrowPath({ x1, y1, x2, y2, size }) {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length];
  const head = Math.min(size * 4.6, length * 0.6);
  const half = head * 0.52;
  const at = (along, across) =>
    `${number(x1 + ux * along - uy * across)} ${number(y1 + uy * along + ux * across)}`;
  const neck = length - head * 0.86;
  return [
    `M${at(0, size * 0.22)}`,
    `L${at(neck, size * 0.5)}`,
    `L${at(length - head, half)}`,
    `L${at(length, 0)}`,
    `L${at(length - head, -half)}`,
    `L${at(neck, -size * 0.5)}`,
    `L${at(0, -size * 0.22)}Z`,
  ].join("");
}

/** A smooth line through the points of the pen. */
export function penPath(points) {
  const [first, ...rest] = points;
  let path = `M${number(first[0])} ${number(first[1])}`;
  rest.forEach(([x, y], index) => {
    const next = rest[index + 1];
    path += next
      ? `Q${number(x)} ${number(y)} ${number((x + next[0]) / 2)} ${number((y + next[1]) / 2)}`
      : `L${number(x)} ${number(y)}`;
  });
  return path;
}

/**
 * The cover of the "hide" tool: tiles in shades that come from a counter, never
 * from the picture. So nothing below it can be worked out from the file.
 */
export function hideTiles({ x, y, width, height, seed }) {
  const size = Math.max(8, Math.min(26, Math.min(width, height) / 3), Math.sqrt((width * height) / 1_500));
  const columns = Math.max(1, Math.round(width / size));
  const rows = Math.max(1, Math.round(height / size));
  let state = (seed >>> 0) || 1;
  const random = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
  const tiles = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const shade = 96 + Math.floor(random() * 84);
      tiles.push({
        x: x + (column * width) / columns,
        y: y + (row * height) / rows,
        width: width / columns,
        height: height / rows,
        fill: `rgb(${shade - 6},${shade},${shade + 8})`,
      });
    }
  }
  return tiles;
}

const isLight = (color) => color === COLORS.white || color === COLORS.yellow;

/** [tag, attributes, children or text] for every shape of a mark. */
export function markShapes(mark) {
  const color = COLORS[mark.color] ?? COLORS.red;
  const box = (extra) => [
    "rect",
    {
      x: number(mark.x),
      y: number(mark.y),
      width: number(mark.width),
      height: number(mark.height),
      ...extra,
    },
  ];
  // A thin contrasting edge keeps a mark visible on a ground of its own colour.
  const edge = isLight(color) ? "rgba(23,24,26,.55)" : "rgba(255,255,255,.75)";
  switch (mark.type) {
    case "arrow":
      return [
        ["path", { d: arrowPath(mark), fill: color, stroke: edge, "stroke-width": number(mark.size * 0.3), "stroke-linejoin": "round", "paint-order": "stroke" }],
      ];
    case "box":
      return [box({ fill: "none", stroke: color, "stroke-width": number(mark.size), rx: number(mark.size), "stroke-linejoin": "round" })];
    case "pen":
      return [
        ["path", { d: penPath(mark.points), fill: "none", stroke: color, "stroke-width": number(mark.size), "stroke-linecap": "round", "stroke-linejoin": "round" }],
      ];
    case "highlight":
      return [box({ fill: color, "fill-opacity": 0.38, rx: 3 })];
    case "hide":
      return [
        box({ fill: "#80868f" }),
        ...hideTiles(mark).map((tile) => [
          "rect",
          { x: number(tile.x), y: number(tile.y), width: number(tile.width + 0.5), height: number(tile.height + 0.5), fill: tile.fill },
        ]),
      ];
    default:
      return [
        [
          "text",
          {
            x: number(mark.x),
            y: number(mark.y),
            fill: color,
            stroke: edge,
            "stroke-width": number(mark.size * 0.16),
            "stroke-linejoin": "round",
            "paint-order": "stroke",
            "font-family": FONT,
            "font-size": number(mark.size),
            "font-weight": 700,
            direction: mark.direction ?? "ltr",
          },
          mark.text.split("\n").map((line, index) => [
            "tspan",
            { x: number(mark.x), y: number(mark.y + mark.size * (0.95 + index * LINE_HEIGHT)) },
            line || " ",
          ]),
        ],
      ];
  }
}

// ---------- output ----------

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
// Characters that XML does not allow at all would make the whole picture unreadable.
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;
const escape = (text) =>
  String(text).toWellFormed().replace(FORBIDDEN, "").replace(/[&<>"]/g, (char) => ESCAPES[char]);

function shapeToText([tag, attributes, children = ""]) {
  const list = Object.entries(attributes)
    .map(([name, value]) => ` ${name}="${escape(value)}"`)
    .join("");
  const inside = Array.isArray(children) ? children.map(shapeToText).join("") : escape(children);
  return `<${tag}${list}>${inside}</${tag}>`;
}

/** Marks as a vector picture of `size` pixels that shows the part `view`. */
export function marksToSvg(marks, view, size) {
  const shapes = marks.flatMap(markShapes).map(shapeToText).join("");
  const viewBox = [view.x, view.y, view.width, view.height].map((value) => Number(value.toFixed(4))).join(" ");
  return `<svg xmlns="${SVG}" width="${size.width}" height="${size.height}" viewBox="${viewBox}" preserveAspectRatio="none" xml:space="preserve">${shapes}</svg>`;
}

/** Marks as elements for the screen. */
export function shapeToElement([tag, attributes, children = ""]) {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  if (Array.isArray(children)) {
    element.append(...children.map(shapeToElement));
  } else {
    element.textContent = children;
  }
  return element;
}

// ---------- history ----------

/** Undo and redo over snapshots that are never changed afterwards. */
export function createHistory(first) {
  const states = [first];
  let index = 0;
  return {
    get current() {
      return states[index];
    },
    get canUndo() {
      return index > 0;
    },
    get canRedo() {
      return index < states.length - 1;
    },
    push(state) {
      states.splice(index + 1, Infinity, state);
      index += 1;
    },
    undo() {
      index = Math.max(0, index - 1);
      return states[index];
    },
    redo() {
      index = Math.min(states.length - 1, index + 1);
      return states[index];
    },
  };
}
