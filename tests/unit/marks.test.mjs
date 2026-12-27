import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  COLORS,
  arrowPath,
  boxFrom,
  clampBox,
  createHistory,
  hideTiles,
  isTooSmall,
  markShapes,
  marksToSvg,
  moveMark,
  penPath,
} from "../../src/marks.mjs";

const arrow = { type: "arrow", color: "red", size: 5, x1: 10, y1: 10, x2: 110, y2: 10 };
const box = { type: "box", color: "blue", size: 5, x: 5, y: 6, width: 70, height: 80 };
const pen = { type: "pen", color: "green", size: 5, points: [[0, 0], [10, 0], [20, 10]] };
const text = { type: "text", color: "white", size: 28, x: 40, y: 50, text: "a < b\n& c", direction: "ltr" };
const hide = { type: "hide", x: 100, y: 200, width: 300, height: 60, seed: 7 };

describe("boxes", () => {
  it("come from two corners in any direction and stay inside the picture", () => {
    assert.deepEqual(boxFrom({ x: 9, y: 2 }, { x: 3, y: 8 }), { x: 3, y: 2, width: 6, height: 6 });
    const limits = { x: 10, y: 10, width: 100, height: 100 };
    assert.deepEqual(clampBox({ x: 0, y: 50, width: 500, height: 20 }, limits), { x: 10, y: 50, width: 100, height: 20 });
    assert.deepEqual(clampBox({ x: 300, y: 300, width: 5, height: 5 }, limits), { x: 110, y: 110, width: 0, height: 0 });
  });
});

describe("marks", () => {
  it("move without changing their shape or the old mark", () => {
    assert.deepEqual(moveMark(arrow, 5, -5), { ...arrow, x1: 15, y1: 5, x2: 115, y2: 5 });
    assert.deepEqual(moveMark(pen, 1, 2).points, [[1, 2], [11, 2], [21, 12]]);
    assert.deepEqual(moveMark(box, 1, 2), { ...box, x: 6, y: 8 });
    assert.deepEqual(pen.points[0], [0, 0]);
  });

  it("a mere click leaves nothing behind", () => {
    assert.ok(isTooSmall({ ...arrow, x2: 12 }));
    assert.ok(isTooSmall({ ...pen, points: [[1, 1]] }));
    assert.ok(isTooSmall({ ...box, width: 2 }));
    assert.ok(isTooSmall({ ...text, text: "  \n" }));
    for (const mark of [arrow, pen, box, text, hide]) {
      assert.ok(!isTooSmall(mark), mark.type);
    }
  });

  it("an arrow ends exactly where the pointer was let go, however short it is", () => {
    for (const x2 of [20, 110, 900]) {
      const points = [...arrowPath({ ...arrow, x2 }).matchAll(/([-\d.]+) ([-\d.]+)/g)].map(([, x, y]) => [Number(x), Number(y)]);
      assert.equal(points.length, 7);
      assert.deepEqual(points[3], [x2, 10]);
      assert.ok(points.every(([x]) => x >= 10 && x <= x2));
    }
    assert.doesNotMatch(arrowPath({ ...arrow, x2: 10 }), /NaN|Infinity/);
  });

  it("the pen line goes from the first to the last point", () => {
    assert.equal(penPath(pen.points), "M0 0Q10 0 15 5L20 10");
    assert.equal(penPath([[1, 2]]), "M1 2");
  });

  it("every kind has shapes without broken numbers", () => {
    for (const mark of [arrow, box, pen, text, hide, { ...box, type: "highlight", color: "yellow" }]) {
      const shapes = markShapes(mark);
      assert.ok(shapes.length > 0);
      assert.doesNotMatch(JSON.stringify(shapes), /NaN|undefined|null/, mark.type);
    }
    assert.equal(markShapes({ ...box, color: "unknown" })[0][1].stroke, COLORS.red);
  });
});

describe("hiding", () => {
  it("covers the whole box, and the cover does not depend on the picture", () => {
    const tiles = hideTiles(hide);
    const right = Math.max(...tiles.map((tile) => tile.x + tile.width));
    const bottom = Math.max(...tiles.map((tile) => tile.y + tile.height));
    assert.ok(Math.abs(right - 400) < 0.001 && Math.abs(bottom - 260) < 0.001);
    const surface = tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0);
    assert.ok(Math.abs(surface - 300 * 60) < 0.01, "no gap between tiles");
    assert.deepEqual(hideTiles(hide), tiles, "the same after a reload");
    assert.notDeepEqual(hideTiles({ ...hide, seed: 8 }), tiles);
    const [[, cover]] = markShapes(hide);
    assert.deepEqual([cover.x, cover.y, cover.width, cover.height], [100, 200, 300, 60]);
    assert.equal(cover["fill-opacity"], undefined);
  });

  it("stays quick for a whole page and safe for a sliver", () => {
    assert.ok(hideTiles({ ...hide, width: 3000, height: 60_000 }).length <= 1_700);
    assert.equal(hideTiles({ ...hide, width: 5, height: 5, seed: 0 }).length, 1);
  });
});

describe("the vector picture", () => {
  const view = { x: 10, y: 20, width: 100, height: 50 };

  it("shows the right part at the right size", () => {
    const svg = marksToSvg([box], view, { width: 200, height: 100 });
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="200" height="100" viewBox="10 20 100 50"/);
    assert.match(svg, /<rect x="5" y="6" width="70" height="80"[^>]*><\/rect><\/svg>$/);
  });

  it("writes any text safely", () => {
    const svg = marksToSvg([{ ...text, text: `<script>"&'\u0001\ud83d` }], view, { width: 1, height: 1 });
    assert.match(svg, /&lt;script&gt;&quot;&amp;'\ufffd/);
    assert.ok(!svg.includes("<script") && !svg.includes("\u0001"));
    assert.equal(svg.isWellFormed(), true);
    const lines = marksToSvg([text], view, { width: 1, height: 1 }).match(/<tspan/g);
    assert.equal(lines.length, 2);
  });
});

describe("undo and redo", () => {
  it("walk through the states and drop the undone ones after a new change", () => {
    const history = createHistory("a");
    assert.deepEqual([history.canUndo, history.canRedo], [false, false]);
    history.push("b");
    history.push("c");
    assert.equal(history.undo(), "b");
    assert.equal(history.canRedo, true);
    assert.equal(history.redo(), "c");
    history.undo();
    history.push("d");
    assert.deepEqual([history.current, history.canRedo], ["d", false]);
    history.undo();
    history.undo();
    assert.equal(history.undo(), "a");
    assert.equal(history.redo(), "b");
  });
});
