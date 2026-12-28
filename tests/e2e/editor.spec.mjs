// The editor as a user works with it: mouse, keyboard, clipboard and files.
import { BANDS, LOCALES, expect, messagesOf, msg, page, readPicture, save, test } from "./fixtures.mjs";

const PLAIN = page("body{background:rgb(240,240,240);height:600px}", "<body>");
// Tall enough for every point below: nothing lies under a bar or next to the edge where a drag scrolls on.
const ROOMY = { width: 1100, height: 900 };
const at = (editor) => async (x, y) => {
  const box = await editor.locator("#paper").boundingBox();
  const zoom = box.width / 800;
  return [box.x + x * zoom, box.y + y * zoom];
};
async function drag(editor, from, to) {
  const point = at(editor);
  await editor.mouse.move(...(await point(...from)));
  await editor.mouse.down();
  await editor.mouse.move(...(await point((from[0] + to[0]) / 2, (from[1] + to[1]) / 2)));
  await editor.mouse.move(...(await point(...to)));
  await editor.mouse.up();
}
// The picture is fitted again after the window has grown; a point measured before that is somewhere else.
async function makeRoom(editor) {
  await editor.setViewportSize(ROOMY);
  await expect.poll(async () => {
    const widths = await editor.evaluate(async () => {
      const paper = document.querySelector("#paper");
      const before = paper.getBoundingClientRect().width;
      await new Promise((done) => setTimeout(done, 150));
      return [before, paper.getBoundingClientRect().width, innerWidth];
    });
    return widths[0] === widths[1] && widths[2] === ROOMY.width;
  }).toBe(true);
}
const marks = (editor) => editor.locator("#marks > g");
const pixel = async (editor, points) => (await readPicture(editor, (await save(editor, "png")).bytes, points)).colors;

test("arrow, box, pen, highlight and text end up in the file where they were drawn", async ({ openSite, take }) => {
  const { editor } = await take(await openSite(PLAIN), "visible");
  await makeRoom(editor);
  await editor.keyboard.press("b");
  await expect(editor.locator('button[data-tool="box"]')).toHaveAttribute("aria-pressed", "true");
  await drag(editor, [100, 100], [300, 200]);
  await editor.locator('button[data-tool="arrow"]').click();
  await drag(editor, [400, 150], [600, 150]);
  await editor.locator('button[data-tool="pen"]').click();
  await editor.locator('[data-color="blue"]').click();
  await drag(editor, [100, 300], [300, 300]);
  await editor.locator('button[data-tool="highlight"]').click();
  await drag(editor, [400, 280], [600, 340]);
  await editor.locator('button[data-tool="text"]').click();
  await editor.mouse.click(...(await at(editor)(100, 400)));
  await editor.keyboard.type("Look here");
  await editor.keyboard.press("Enter");
  await expect(marks(editor)).toHaveCount(5);
  await expect(marks(editor).last().locator("tspan")).toHaveText("Look here");

  const colors = await pixel(editor, [[100, 150], [200, 150], [500, 150], [200, 300], [500, 310], [700, 500]]);
  expect(colors[0], "box line").toBe("224,45,45");
  expect(colors[1], "inside the box").toBe("240,240,240");
  expect(colors[2], "arrow").toBe("224,45,45");
  expect(colors[3], "pen in the chosen colour").toBe("31,111,235");
  expect(colors[4], "the page shows through the highlight").not.toBe("240,240,240");
  expect(colors[4]).not.toBe("255,214,10");
  expect(colors[5], "the rest is untouched").toBe("240,240,240");
});

test("what is hidden is gone from the file", async ({ openSite, take }) => {
  const secret = page("body{background:#fff}p{position:absolute;left:100px;top:100px;margin:0;width:300px;height:60px;background:rgb(255,0,255)}", "<body><p></p>");
  const { editor } = await take(await openSite(secret), "visible");
  await editor.locator('button[data-tool="hide"]').click();
  await drag(editor, [90, 90], [410, 170]);
  const points = [];
  for (let y = 100; y < 160; y += 3) {
    for (let x = 100; x < 400; x += 7) {
      points.push([x, y]);
    }
  }
  const colors = await pixel(editor, points);
  for (const color of colors) {
    const [red, green, blue] = color.split(",").map(Number);
    expect(Math.abs(red - green) <= 8 && Math.abs(green - blue) <= 10, color).toBe(true);
  }
});

test("a mark can be moved, restyled, deleted and brought back", async ({ openSite, take }) => {
  const { editor } = await take(await openSite(PLAIN), "visible");
  await editor.keyboard.press("b");
  await drag(editor, [100, 100], [200, 200]);
  await editor.keyboard.press("v");
  await drag(editor, [100, 150], [150, 170]);
  await expect(marks(editor).locator("rect")).toHaveAttribute("x", /^1(49|50|51)/);
  await editor.locator('[data-color="green"]').click();
  await expect(marks(editor).locator("rect")).toHaveAttribute("stroke", "#1f9d55");
  await editor.locator('[data-size="thick"]').click();
  await expect(marks(editor).locator("rect")).toHaveAttribute("stroke-width", "9");
  await editor.locator("#delete").click();
  await expect(marks(editor)).toHaveCount(0);
  await editor.keyboard.press("ControlOrMeta+z");
  await expect(marks(editor)).toHaveCount(1);
  await editor.locator("#undo").click();
  await editor.locator("#undo").click();
  await expect(marks(editor).locator("rect")).toHaveAttribute("stroke", "#e02d2d");
  await editor.keyboard.press("ControlOrMeta+Shift+z");
  await expect(marks(editor).locator("rect")).toHaveAttribute("stroke", "#1f9d55");
});

test("a drag that is broken off changes no mark", async ({ openSite, take }) => {
  const { editor } = await take(await openSite(PLAIN), "visible");
  await makeRoom(editor);
  const point = at(editor);
  await editor.keyboard.press("a");
  await drag(editor, [100, 100], [300, 100]);
  await editor.keyboard.press("x");
  await drag(editor, [400, 300], [600, 400]);
  await editor.keyboard.press("v");
  await expect(marks(editor)).toHaveCount(2);
  const drawn = () => marks(editor).evaluateAll((all) => all.map((mark) => mark.innerHTML));
  const before = await drawn();
  const pull = async (key) => {
    await editor.mouse.move(...(await point(200, 100)));
    await editor.mouse.down();
    await editor.mouse.move(...(await point(250, 200)));
    await editor.keyboard.press(key);
    await editor.mouse.move(...(await point(260, 220)));
    await editor.mouse.up();
  };
  for (const key of ["Escape", "ControlOrMeta+z", "b"]) {
    await pull(key);
    expect(await drawn(), key).toEqual(before);
    await editor.keyboard.press("v");
  }
  await pull("Delete");
  expect(await drawn(), "only the mark under the mouse is deleted").toEqual([before[1]]);
});

test("a text and its words stay together, whatever is pressed while it is open", async ({ openSite, take }) => {
  const { editor } = await take(await openSite(PLAIN), "visible");
  await makeRoom(editor);
  const point = at(editor);
  const write = async (text, x, y) => {
    await editor.keyboard.press("t");
    await editor.mouse.click(...(await point(x, y)));
    await editor.keyboard.type(text);
    await editor.keyboard.press("Enter");
  };
  await write("first", 100, 100);
  await write("second", 100, 300);
  await editor.keyboard.press("v");
  const first = await marks(editor).first().boundingBox();
  const middle = [first.x + first.width / 2, first.y + first.height / 2];
  const field = editor.locator(".text-field");
  // A hand is never quite still: the second press moves two pixels.
  const openFirst = async () => {
    await editor.waitForTimeout(600);
    await editor.mouse.click(...middle);
    await editor.mouse.down();
    await editor.mouse.move(middle[0] + 2, middle[1] + 1);
    await editor.mouse.up();
    await expect(field).toHaveValue("first");
  };
  await openFirst();
  await expect(marks(editor).first(), "its old words are not under the field").toBeHidden();
  await editor.locator('[data-color="green"]').click();
  await expect(field).toHaveCSS("color", "rgb(31, 157, 85)");
  await field.fill("");
  await editor.mouse.click(...(await point(110, 310)));
  await expect(marks(editor).locator("tspan"), "an emptied text goes").toHaveText(["second"]);
  await editor.keyboard.press("ControlOrMeta+z");
  await expect(marks(editor).locator("tspan")).toHaveText(["first", "second"]);

  await openFirst();
  await editor.locator("#delete").click();
  await editor.mouse.click(...(await point(600, 450)));
  await expect(marks(editor).locator("tspan")).toHaveText(["second"]);
});

test("a PDF tells nothing about the page but its site", async ({ openSite, take }) => {
  const { editor } = await take(await openSite(PLAIN), "visible");
  const { bytes } = await save(editor, "pdf");
  const title = Buffer.from(/\/Title <FEFF([0-9A-F]+)>/.exec(bytes.toString("latin1"))[1], "hex").swap16().toString("utf16le");
  expect(title).toMatch(/^pagepic-capture\.test-[\d-]+$/);
});

test("a text can be written on two lines, changed later and thrown away while writing", async ({ openSite, take }) => {
  const { editor } = await take(await openSite(PLAIN), "visible");
  await makeRoom(editor);
  await editor.keyboard.press("t");
  await editor.mouse.click(...(await at(editor)(200, 200)));
  await editor.keyboard.type("one");
  await editor.keyboard.press("Shift+Enter");
  await editor.keyboard.type("two");
  await editor.keyboard.press("Enter");
  await expect(marks(editor).locator("tspan")).toHaveText(["one", "two"]);
  await editor.keyboard.press("v");
  await marks(editor).locator("tspan").first().dblclick();
  await editor.locator(".text-field").fill("three");
  await editor.keyboard.press("Enter");
  await expect(marks(editor).locator("tspan")).toHaveText(["three"]);
  await editor.keyboard.press("t");
  await editor.mouse.click(...(await at(editor)(400, 400)));
  await editor.keyboard.type("never mind");
  await editor.keyboard.press("Escape");
  await expect(marks(editor)).toHaveCount(1);
});

test("cutting works with the mouse and with the keyboard, and marks stay in place", async ({ openSite, take }) => {
  const { editor } = await take(await openSite(page("", `<body data-bands="6">`, BANDS)), "visible");
  await makeRoom(editor);
  await editor.keyboard.press("b");
  await drag(editor, [250, 100], [350, 200]);
  await editor.keyboard.press("c");
  await expect(editor.locator("#crop-apply")).toBeDisabled();
  await drag(editor, [200, 50], [600, 250]);
  await editor.locator("#crop-apply").click();
  await expect(editor.locator("#size")).toHaveText(msg("pictureSize", 400, 200));
  const cut = await readPicture(editor, (await save(editor, "png")).bytes, [[5, 5], [5, 195], [50, 80]]);
  expect([cut.width, cut.height]).toEqual([400, 200]);
  expect(cut.colors).toEqual(["0,100,200", "2,100,200", "224,45,45"]);

  await editor.keyboard.press("ControlOrMeta+z");
  await expect(editor.locator("#size")).toHaveText(msg("pictureSize", 800, 600));
  // As a user does it, with the focus still on the button that was pressed last.
  await editor.locator("#copy").focus();
  await editor.keyboard.press("c");
  await editor.keyboard.press("ArrowUp");
  await editor.keyboard.press("Enter");
  await expect(editor.locator("#size")).not.toHaveText(msg("pictureSize", 800, 600));
  await expect(editor.locator("#cropper")).toBeHidden();
  await expect(editor.locator("#copy"), "nothing was copied").toHaveText(msg("copy"));
  await editor.locator("#undo").click();

  await editor.locator('button[data-tool="crop"]').click();
  await drag(editor, [200, 50], [600, 250]);
  await editor.mouse.move(...(await at(editor)(400, 150)));
  await editor.mouse.down();
  await editor.mouse.move(...(await at(editor)(450, 200)));
  await editor.keyboard.press("Escape");
  await editor.mouse.move(...(await at(editor)(500, 250)));
  await editor.mouse.up();
  await editor.keyboard.press("Enter");
  await expect(editor.locator("#size"), "the box is where it was before the last drag").toHaveText(msg("pictureSize", 400, 200));
});

test("copy puts the picture on the clipboard and says so on the button", async ({ context, openSite, take }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { editor } = await take(await openSite(PLAIN), "visible");
  const copy = editor.locator("#copy");
  await expect(copy).toBeFocused();
  const before = await editor.locator("#tools").boundingBox();
  await copy.click();
  await expect(copy).toHaveText(msg("copied"));
  await expect(copy).toHaveClass(/is-success/);
  // The mouse still rests on the button: it must be green all the same.
  await expect(copy).toHaveCSS("background-color", "rgb(21, 128, 61)");
  await expect(editor.locator("#status")).toHaveText(msg("copiedLong"));
  expect(await editor.locator("#tools").boundingBox(), "the message moves nothing").toEqual(before);
  const size = await editor.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const image = await createImageBitmap(await item.getType("image/png"));
    return [image.width, image.height];
  });
  expect(size).toEqual([800, 600]);
  await expect(copy).toHaveText(msg("copy"));

  await editor.evaluate(() => {
    navigator.clipboard.write = () => Promise.reject(new Error("blocked"));
  });
  await copy.click();
  await expect(copy).toHaveText(msg("copyFailed"));
  await expect(copy).toHaveClass(/is-error/);
  await expect(editor.locator("#status")).toHaveText(msg("copyFailedLong"));
});

test("JPG is a JPG, and the second save is instant and identical", async ({ openSite, take }) => {
  const { editor } = await take(await openSite(PLAIN), "visible");
  const first = await save(editor, "jpg");
  expect(first.name).toMatch(/\.jpg$/);
  expect([...first.bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  const second = await save(editor, "jpg");
  expect(second.bytes.equals(first.bytes)).toBe(true);
});

test("a reload keeps the work; closing the tab deletes the picture", async ({ context, openSite, take }) => {
  const { editor } = await take(await openSite(PLAIN), "visible");
  await editor.keyboard.press("b");
  await drag(editor, [100, 100], [200, 200]);
  await expect(marks(editor)).toHaveCount(1);
  await editor.reload();
  await expect(editor.locator("body")).toHaveClass(/is-ready/);
  await expect(marks(editor)).toHaveCount(1);
  const url = editor.url();
  await editor.close();
  const again = await context.newPage();
  await expect
    .poll(async () => {
      await again.goto("about:blank");
      await again.goto(url);
      await again.waitForFunction(() => document.body.matches(".is-ready, .is-empty"));
      return again.evaluate(() => document.body.className);
    })
    .toBe("is-empty");
  await expect(again.locator("#empty-title")).toHaveText(msg("missing"));
});

test("closing the window of the editor deletes the picture too", async ({ context, openSite, take }) => {
  const { editor, popup } = await take(await openSite(PLAIN), "visible");
  const url = editor.url();
  // Without any permission to see other tabs the extension knows its own ones by their address.
  const tabId = await popup.evaluate(async (address) => (await chrome.tabs.query({})).find((tab) => tab.url === address)?.id, url);
  expect(tabId).toBeGreaterThan(0);
  await popup.evaluate(async (id) => {
    const { id: windowId } = await chrome.windows.create({ tabId: id });
    await chrome.windows.remove(windowId);
  }, tabId);
  await editor.close().catch(() => {});
  const again = await context.newPage();
  await again.waitForTimeout(7_000); // looking earlier would keep it: a second tab would show it
  await again.goto(url);
  await expect(again.locator("body")).toHaveClass("is-empty");
});

test("a long page opens quickly, is painted only near the screen and can be zoomed", async ({ openSite, take }) => {
  const { editor } = await take(await openSite(page("", `<body data-bands="120">`, BANDS)), "full");
  const painted = () => editor.locator("#tiles canvas").evaluateAll((all) => all.map((canvas) => canvas.width > 0));
  await expect.poll(async () => (await painted())[0]).toBe(true);
  expect((await painted()).at(-1), "the end waits").toBe(false);
  await editor.locator("#stage").evaluate((stage) => stage.scrollTo(0, stage.scrollHeight));
  await expect.poll(async () => (await painted()).at(-1)).toBe(true);
  await expect.poll(async () => (await painted())[0], "the start gives its memory back").toBe(false);
  const before = (await editor.locator("#paper").boundingBox()).width;
  await editor.locator("#zoom-in").click();
  expect((await editor.locator("#paper").boundingBox()).width).toBeGreaterThan(before);
  await editor.locator("#zoom-fit").click();
  expect((await editor.locator("#paper").boundingBox()).width).toBeCloseTo(before, 0);
});

test("every control has a name, and the tools can be reached with the arrow keys", async ({ openSite, take }) => {
  const { editor } = await take(await openSite(PLAIN), "visible");
  const unnamed = await editor.evaluate(() =>
    [...document.querySelectorAll("button")]
      .filter((button) => !(button.getAttribute("aria-label") || button.textContent).trim())
      .map((button) => button.outerHTML),
  );
  expect(unnamed).toEqual([]);
  await editor.locator('button[data-tool="select"]').focus();
  await editor.keyboard.press("ArrowDown");
  await expect(editor.locator('button[data-tool="crop"]')).toBeFocused();
  await editor.keyboard.press("Enter");
  await expect(editor.locator("body")).toHaveAttribute("data-tool", "crop");
  await editor.keyboard.press("Escape");
  await expect(editor.locator("body")).toHaveAttribute("data-tool", "select");
});

test("no word of the tools is broken in two, in any language", async ({ openSite, take }) => {
  const { editor } = await take(await openSite(PLAIN), "visible");
  expect(LOCALES.length).toBe(12);
  const texts = Object.fromEntries(LOCALES.map((locale) => [locale, messagesOf(locale)]));
  // A word that does not fit proves that the measuring works.
  texts.control = { ...texts.de, toolCrop: { message: "Donaudampfschifffahrt" } };
  const measure = () => editor.evaluate((all) => {
    const found = [];
    for (const [locale, words] of Object.entries(all)) {
      document.documentElement.lang = locale.replace("_", "-");
      for (const label of document.querySelectorAll("#tools [data-i18n]")) {
        label.textContent = words[label.dataset.i18n].message;
        const range = document.createRange();
        range.selectNodeContents(label);
        const lines = new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size;
        const isWide = range.getBoundingClientRect().width > label.closest("button").clientWidth;
        if (lines > 1 || isWide) {
          found.push(`${locale} ${label.textContent}`);
        }
      }
    }
    return found;
  }, texts);
  await makeRoom(editor);
  expect(await measure(), "tools at the side").toEqual(["control Donaudampfschifffahrt"]);
  await editor.setViewportSize({ width: 360, height: 640 });
  expect((await measure()).filter((word) => !word.startsWith("control")), "tools at the bottom of a narrow window").toEqual([]);
});

test.describe("in Arabic", () => {
  test.use({ locale: "ar" });
  test("the whole editor runs from right to left", async ({ openSite, take }) => {
    const { editor, popup } = await take(await openSite(PLAIN), "visible");
    const arabic = messagesOf("ar");
    await expect(editor.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(editor.locator("#copy")).toHaveText(arabic.copy.message);
    await expect(popup.locator('[data-mode="full"] strong')).toHaveText(arabic.modeFull.message);
    await editor.keyboard.press("b");
    await drag(editor, [100, 100], [300, 200]);
    expect((await pixel(editor, [[100, 150]]))[0]).toBe("224,45,45");
  });
});
