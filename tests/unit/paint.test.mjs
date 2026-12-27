import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { describePicture } from "../../src/capture.mjs";
import { createDocumentPainter, createPainter, createQueue, isReduced } from "../../src/paint.mjs";
import { ZOOM_STEPS, nextZoom } from "../../src/view.mjs";

const page = {
  area: { left: 0, top: 0, width: 1000, height: 800 },
  boxed: false,
  outputWidth: 1000,
  screenWidth: 1000,
  screenHeight: 800,
  background: "#fff",
};
const picture = describePicture({ page, tops: [0, 798, 1596], shots: ["a", "b", "c"] });

function fakeContext() {
  const calls = [];
  const note = (name) => (...args) => calls.push([name, ...args]);
  return { calls, fillRect: note("fill"), drawImage: note("draw"), translate: note("translate"), save: note("save"), restore: note("restore") };
}

function fakeLoad() {
  const state = { loads: [], open: 0 };
  return {
    state,
    load: async (shot) => {
      state.loads.push(shot);
      state.open += 1;
      return { width: 2000, height: 1600, close: () => { state.open -= 1; } };
    },
  };
}

describe("the painter", () => {
  it("opens only the photographs a part needs, and one at a time", async () => {
    const { state, load } = fakeLoad();
    const painter = await createPainter(picture, load);
    assert.equal(painter.pixelRatio, 2);
    const context = fakeContext();
    await painter.paint(context, { scale: 1, width: 1000, top: 900, height: 200 });
    assert.deepEqual(state.loads, ["a", "b"]);
    await painter.paint(context, { scale: 1, width: 1000, top: 950, height: 200 });
    assert.deepEqual(state.loads, ["a", "b"], "still open");
    await painter.paint(context, { scale: 1, width: 1000, top: 0, height: 2396 });
    assert.deepEqual(state.loads, ["a", "b", "a", "b", "c"]);
    assert.equal(state.open, 1);
  });

  it("paints a cut picture at its own corner", async () => {
    const { load } = fakeLoad();
    const painter = await createPainter(picture, load);
    const cut = createDocumentPainter(painter, picture, { crop: { x: 100, y: 300, width: 200, height: 200 }, marks: [] });
    const context = fakeContext();
    await cut.paint(context, { scale: 2, width: 400, top: 50, height: 100 });
    assert.deepEqual(context.calls.find(([name]) => name === "translate"), ["translate", -200, 0]);
    const draws = context.calls.filter(([name]) => name === "draw");
    assert.equal(draws.length, 1);
    assert.deepEqual(draws[0].slice(6), [0, -650, 2000, 1600]);
    assert.equal(context.calls.at(-1)[0], "restore");
  });

  it("knows when the file is clearly smaller than the screen", () => {
    assert.equal(isReduced({ scale: 1 }, 2), true);
    assert.equal(isReduced({ scale: 1.8 }, 2), false);
  });
});

describe("the queue", () => {
  it("runs one job after the other, also after a failed one", async () => {
    const queue = createQueue();
    const order = [];
    const job = (name, ms, fails) => async () => {
      order.push(`${name} starts`);
      await new Promise((done) => setTimeout(done, ms));
      order.push(`${name} ends`);
      if (fails) {
        throw new Error(name);
      }
      return name;
    };
    const first = queue(job("a", 10));
    const second = queue(job("b", 1, true));
    const third = queue(job("c", 1));
    await assert.rejects(second, /b/);
    assert.deepEqual([await first, await third], ["a", "c"]);
    assert.deepEqual(order, ["a starts", "a ends", "b starts", "b ends", "c starts", "c ends"]);
  });
});

describe("zoom steps", () => {
  it("go up and down from any zoom and stop at the ends", () => {
    assert.equal(nextZoom(0.62, 1), 0.75);
    assert.equal(nextZoom(0.62, -1), 0.5);
    assert.equal(nextZoom(1, 1), 1.5);
    assert.equal(nextZoom(1, -1), 0.75);
    assert.equal(nextZoom(3, 1), 3);
    assert.equal(nextZoom(0.05, -1), ZOOM_STEPS[0]);
  });
});
