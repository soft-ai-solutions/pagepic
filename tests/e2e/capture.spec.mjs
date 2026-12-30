// Real pictures in real Chromium: what the user would save is read back pixel by pixel.
import { BANDS, NUMBERED, expect, msg, page, pdfPages, readPicture, save, test } from "./fixtures.mjs";

test("a long page is photographed once, without repeated bars, and put back", async ({ openSite, take }) => {
  const site = await openSite(
    page(
      `header{position:fixed;top:0;left:0;right:0;height:50px;background:rgb(255,0,0)}
       footer{position:fixed;bottom:0;left:0;right:0;height:40px;background:rgb(0,255,0)}
       nav{position:sticky;top:0;height:30px;background:rgb(255,255,0)}
       html{scroll-behavior:smooth}`,
      `<body data-bands="25"><header style="opacity: 1;"></header><nav></nav><footer></footer>`,
      BANDS,
    ),
  );
  await site.evaluate(() => scrollTo({ top: 700, behavior: "instant" }));
  const before = await site.evaluate(() => document.documentElement.outerHTML);
  const { editor } = await take(site, "full");

  const { name, bytes } = await save(editor, "png");
  expect(name).toMatch(/^pagepic-capture\.test-\d{4}-\d{2}-\d{2}-\d{6}\.png$/);
  await expect(editor.locator("#status")).toHaveText(msg("savedLong", name));
  const rows = [];
  for (let y = 60; y < 2530 - 45; y += 10) {
    rows.push(y);
  }
  const width = await site.evaluate(() => document.documentElement.clientWidth);
  const picture = await readPicture(editor, bytes, [[5, 5], [5, 40], [5, 2525], ...rows.map((y) => [400, y])]);
  expect([picture.width, picture.height]).toEqual([width, 2530]);
  const [nav, header, footer, ...body] = picture.colors;
  // The page itself paints the 30px sticky bar over the 50px fixed header.
  expect(nav, "sticky bar at the top").toBe("255,255,0");
  expect(header, "fixed header below it").toBe("255,0,0");
  expect(footer, "fixed footer at the end").toBe("0,255,0");
  expect(body).toEqual(rows.map((y) => `${Math.floor((y - 30) / 100)},100,200`));

  expect(await site.evaluate(() => scrollY)).toBe(700);
  expect(await site.evaluate(() => document.documentElement.outerHTML)).toBe(before);
  await expect(editor.locator("#size")).toHaveText(msg("pictureSize", width, 2530));
  await expect(editor.locator("#title")).toHaveText("Capture me");
  await expect(editor).toHaveTitle("Capture me · Pagepic");
});

test("a page that runs from right to left is photographed whole", async ({ openSite, take }) => {
  const site = await openSite(
    page("html{direction:rtl} aside{position:absolute;inset-inline-start:0;top:0;width:60px;height:60px;background:rgb(255,0,0)}", `<body data-bands="25"><aside></aside>`, BANDS),
  );
  const { editor } = await take(site, "full");
  const { bytes } = await save(editor, "png");
  const width = await site.evaluate(() => document.documentElement.clientWidth);
  const rows = Array.from({ length: 25 }, (_, n) => n * 100 + 80);
  const picture = await readPicture(editor, bytes, [[width - 20, 20], [20, 20], ...rows.map((y) => [400, y])]);
  expect([picture.width, picture.height]).toEqual([width, 2500]);
  expect(picture.colors).toEqual(["255,0,0", "0,100,200", ...rows.map((_, n) => `${n},100,200`)]);
});

test("an app that scrolls inside a box is photographed with its frame around it", async ({ openSite, take }) => {
  const site = await openSite(
    page(
      `body{height:100vh;overflow:hidden;background:rgb(250,250,250)}
       #top{height:60px;background:rgb(255,0,0)}
       #side{position:absolute;left:0;top:60px;bottom:50px;width:200px;background:rgb(0,0,255)}
       #bands{position:absolute;left:200px;right:0;top:60px;bottom:50px;overflow-y:auto;scroll-snap-type:y mandatory}
       #bands div{scroll-snap-align:start}
       #end{position:absolute;left:0;right:0;bottom:0;height:50px;background:rgb(0,255,0)}`,
      `<body data-bands="20"><div id="top"></div><div id="side"></div><div id="bands"></div><div id="end"></div>`,
      BANDS,
    ),
  );
  const { editor } = await take(site, "full");
  const rows = Array.from({ length: 199 }, (_, index) => 65 + index * 10);
  const { bytes } = await save(editor, "png");
  const picture = await readPicture(editor, bytes, [[5, 5], [100, 300], [5, 2100], ...rows.map((y) => [400, y])]);
  expect([picture.width, picture.height]).toEqual([800, 2110]); // 60 above + 2000 + 50 below
  const [top, side, end, ...content] = picture.colors;
  expect([top, side, end]).toEqual(["255,0,0", "0,0,255", "0,255,0"]);
  expect(content).toEqual(rows.map((y) => `${Math.floor((y - 60) / 100)},100,200`));
});

test("a box that hangs over the edge of the window is photographed to its end", async ({ openSite, take }) => {
  const site = await openSite(
    page("header{height:60px;background:rgb(255,0,0)}#bands{height:100vh;overflow:auto}", `<body data-bands="12"><header></header><main id="bands"></main>`, BANDS),
  );
  const before = await site.evaluate(() => document.documentElement.outerHTML);
  const { editor } = await take(site, "full");
  const rows = Array.from({ length: 12 }, (_, n) => 60 + n * 100 + 95);
  const picture = await readPicture(editor, (await save(editor, "png")).bytes, [[400, 30]]);
  expect(picture.height).toBe(60 + 1200);
  const { colors } = await readPicture(editor, (await save(editor, "png")).bytes, rows.map((y) => [400, y]));
  expect(colors).toEqual(rows.map((_, n) => `${n},100,200`));
  expect(await site.evaluate(() => document.documentElement.outerHTML)).toBe(before);
});

test("what lies over or beside a scrolling box is in the picture once", async ({ openSite, take }) => {
  const site = await openSite(
    page(
      `body{height:100vh;overflow:hidden;position:relative}
       header{height:60px;background:rgb(255,0,0)}
       aside{position:fixed;top:60px;left:0;bottom:0;width:200px;background:rgb(0,0,255)}
       #bands{margin-left:200px;height:calc(100vh - 60px);overflow:auto}
       #say{position:absolute;left:200px;right:0;bottom:0;height:30px;background:rgb(0,255,0)}`,
      `<body data-bands="15"><header></header><aside></aside><main id="bands"></main><div id="say"></div>`,
      `${BANDS}
      const part = document.createElement("div");
      part.style.display = "contents";
      part.attachShadow({ mode: "open" }).innerHTML = "<div style='position:sticky;top:0;height:40px;background:rgb(255,255,0)'></div>";
      document.querySelector("#bands").prepend(part);`,
    ),
  );
  const { editor } = await take(site, "full");
  const height = 60 + 40 + 1500;
  const rows = Array.from({ length: (height - 130) / 10 - 1 }, (_, index) => 105 + index * 10);
  const picture = await readPicture(editor, (await save(editor, "png")).bytes, [
    [100, 65], [100, 595], [400, 80], [400, height - 5], ...rows.map((y) => [400, y]),
  ]);
  expect(picture.height).toBe(height);
  const [side, sideEnd, sticky, say, ...content] = picture.colors;
  expect([side, sideEnd], "a fixed side bar below the header").toEqual(["0,0,255", "0,0,255"]);
  expect(sticky, "a sticky bar inside a component").toBe("255,255,0");
  expect(say, "a bar laid over the end of the box").toBe("0,255,0");
  expect(content).toEqual(rows.map((y) => `${Math.floor((y - 100) / 100)},100,200`));
});

test("a bar that is fixed to a moved element stays where the page has it", async ({ openSite, take }) => {
  const site = await openSite(
    page(
      "section{transform:translateX(0)}section div:first-child{position:fixed;top:1250px;left:0;right:0;height:50px;background:rgb(255,0,0)}",
      `<body data-bands="20"><section id="bands"><div></div></section>`,
      BANDS,
    ),
  );
  const { editor } = await take(site, "full");
  const picture = await readPicture(editor, (await save(editor, "png")).bytes, [[400, 1240], [400, 1255], [400, 1295], [400, 1310]]);
  expect(picture.colors).toEqual(["12,100,200", "255,0,0", "255,0,0", "13,100,200"]);
});

test("pictures of the page that load slowly are waited for, and nothing is shifted", async ({ context, openSite, take }) => {
  await context.route("https://slow.test/**", async (route) => {
    await new Promise((done) => setTimeout(done, 1_200));
    await route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="300"><rect width="800" height="300" fill="rgb(1,2,3)"/></svg>',
    });
  });
  // The usual script for lazy pictures: the address is set when the place comes into view.
  const site = await openSite(
    page(
      "img{display:block;width:100%;min-height:1px}",
      `<body data-bands="8"><div id="bands"></div><img><div id="rest"></div>`,
      `${BANDS}
      document.querySelector("#bands").id = "";
      document.querySelector("#rest").id = "bands";
      document.body.dataset.bands = 20;
      ${BANDS}
      const image = document.querySelector("img");
      new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting && !image.src) {
          image.src = "https://slow.test/a.svg";
        }
      }).observe(image);`,
    ),
  );
  const width = await site.evaluate(() => document.documentElement.clientWidth);
  const { editor } = await take(site, "full");
  const drawn = Math.round((width * 300) / 800);
  const rows = Array.from({ length: 20 }, (_, n) => 800 + drawn + n * 100 + 50);
  const picture = await readPicture(editor, (await save(editor, "png")).bytes, [[400, 750], [400, 810], [400, 790 + drawn], ...rows.map((y) => [400, y])]);
  expect(picture.height).toBe(800 + drawn + 2000);
  expect(picture.colors).toEqual(["7,100,200", "1,2,3", "1,2,3", ...rows.map((_, n) => `${n},100,200`)]);
});

test("a page whose zoom changes meanwhile is photographed again from the start", async ({ context, openSite, take }) => {
  const site = await openSite(page("", `<body data-bands="20">`, BANDS));
  const { editor } = await take(site, "full", async () => {
    await expect.poll(() => site.evaluate(() => scrollY), { timeout: 20_000 }).toBeGreaterThan(500);
    await context.serviceWorkers()[0].evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: "https://capture.test/*" });
      await chrome.tabs.setZoom(tab.id, 1.25);
    });
  });
  const rows = Array.from({ length: 20 }, (_, n) => n * 125 + 60);
  const picture = await readPicture(editor, (await save(editor, "png")).bytes, rows.map((y) => [400, y]));
  expect(picture.height).toBe(2500);
  expect(picture.colors).toEqual(rows.map((_, n) => `${n},100,200`));
});

test("a sticky bar placed with a variable keeps its place on the page", async ({ openSite, take }) => {
  const site = await openSite(
    page("nav{position:sticky;height:30px;background:rgb(255,255,0)}", `<body data-bands="9"><nav style="inset: var(--place, 0px auto auto);"></nav>`, BANDS),
  );
  const before = await site.evaluate(() => document.documentElement.outerHTML);
  await take(site, "full");
  expect(await site.evaluate(() => document.documentElement.outerHTML)).toBe(before);
});

test("content that is only added while scrolling is in the picture", async ({ openSite, take }) => {
  const site = await openSite(
    page(
      "",
      `<body data-bands="10">`,
      `${BANDS}
      let grown = false;
      addEventListener("scroll", () => {
        if (!grown && scrollY > 300) {
          grown = true;
          const last = document.createElement("div");
          last.style.cssText = "height:900px;background:rgb(1,2,3)";
          document.body.append(last);
        }
      });`,
    ),
  );
  const { editor } = await take(site, "full");
  const picture = await readPicture(editor, (await save(editor, "png")).bytes, [[10, 995], [10, 1005], [10, 1895]]);
  expect(picture.height).toBe(1900);
  expect(picture.colors).toEqual(["9,100,200", "1,2,3", "1,2,3"]);
});

test("the visible part is photographed where the page stands", async ({ openSite, take }) => {
  const site = await openSite(page("", `<body data-bands="20">`, BANDS));
  await site.evaluate(() => scrollTo(0, 500));
  const { editor, popup } = await take(site, "visible");
  const picture = await readPicture(editor, (await save(editor, "png")).bytes, [[10, 10], [10, 590]]);
  expect([picture.width, picture.height]).toEqual([800, 600]);
  expect(picture.colors).toEqual(["5,100,200", "10,100,200"]);
  expect(await popup.evaluate(() => window.isClosedByItself)).toBe(true);
});

test("an area is drawn on the page and cut exactly there", async ({ openSite, take }) => {
  const site = await openSite(page("", `<body data-bands="20">`, BANDS));
  await site.evaluate(() => scrollTo(0, 300));
  const { editor } = await take(site, "area", async () => {
    await expect.poll(() => site.evaluate(() => Boolean(globalThis.document.documentElement.lastElementChild.shadowRoot === null && document.documentElement.lastElementChild.tagName === "DIV"))).toBe(true);
    await site.mouse.move(100, 150);
    await site.mouse.down();
    await site.mouse.move(300, 250);
    await site.mouse.move(400, 350);
    await site.mouse.up();
  });
  const { bytes } = await save(editor, "png");
  const picture = await readPicture(editor, bytes, [[0, 0], [299, 49], [0, 51], [299, 199]]);
  expect([picture.width, picture.height]).toEqual([300, 200]);
  // Screen rows 150 to 350 of a page scrolled to 300: page rows 450 to 650, no shade on them.
  expect(picture.colors).toEqual(["4,100,200", "4,100,200", "5,100,200", "6,100,200"]);
  await expect(editor.locator("#undo"), "the rest of the screen can be brought back").toBeEnabled();
  await editor.locator("#undo").click();
  await expect(editor.locator("#size")).toHaveText(msg("pictureSize", 800, 600));
  expect(await site.evaluate(() => document.documentElement.querySelectorAll(":scope > div").length)).toBe(0);
});

test("an area selector that was left open is not in the next picture", async ({ openSite, openPopup, take }) => {
  const site = await openSite(page("", `<body data-bands="12">`, BANDS));
  const open = async () => {
    const popup = await openPopup(site);
    await popup.evaluate(() => document.querySelector('[data-mode="area"]').click());
    await expect.poll(() => site.evaluate(() => document.documentElement.querySelectorAll(":scope > div").length)).toBe(1);
    await popup.close();
  };
  for (const mode of ["visible", "full"]) {
    await open();
    const { editor } = await take(site, mode);
    const { colors } = await readPicture(editor, (await save(editor, "png")).bytes, [[10, 10], [400, 40], [400, 550]]);
    expect(colors, mode).toEqual(["0,100,200", "0,100,200", "5,100,200"]);
  }
});

test("an area can be drawn while a dialog of the page is open", async ({ openSite, openPopup, take }) => {
  const site = await openSite(
    page(
      "dialog{width:300px;height:200px;margin:200px auto;padding:0;border:0;background:rgb(9,9,9)}dialog::backdrop{background:transparent}",
      `<body data-bands="6"><dialog><button>One</button></dialog>`,
      `${BANDS} document.querySelector("dialog").showModal();`,
    ),
  );
  const isOpen = () => site.evaluate(() => document.querySelector("body > dialog").matches(":modal"));
  const selector = () => site.evaluate(() => document.documentElement.querySelectorAll(":scope > dialog").length);
  const popup = await openPopup(site);
  await popup.evaluate(() => document.querySelector('[data-mode="area"]').click());
  await expect.poll(selector).toBe(1);
  await site.keyboard.press("Escape");
  await expect.poll(selector).toBe(0);
  expect(await isOpen(), "Escape closes the selector, not the page's own dialog").toBe(true);
  await popup.close();

  const { editor } = await take(site, "area", async () => {
    await expect.poll(selector).toBe(1);
    await site.mouse.move(200, 150);
    await site.mouse.down();
    await site.mouse.move(400, 250);
    await site.mouse.move(600, 350);
    await site.mouse.up();
  });
  const picture = await readPicture(editor, (await save(editor, "png")).bytes, [[10, 10], [10, 190], [200, 190]]);
  expect([picture.width, picture.height]).toEqual([400, 200]);
  expect(picture.colors, "the dialog is in the picture, the selector is not").toEqual(["1,100,200", "3,100,200", "9,9,9"]);
  expect(await isOpen()).toBe(true);
});

test("the keys of the area selector work while the focus is inside an embedded page", async ({ openSite, openPopup }) => {
  const site = await openSite(page("iframe{width:300px;height:200px}", `<body><iframe srcdoc="<input>"></iframe>`));
  const input = site.frameLocator("iframe").locator("input");
  await input.click();
  await input.pressSequentially("a");
  const popup = await openPopup(site);
  await popup.evaluate(() => document.querySelector('[data-mode="area"]').click());
  const overlay = () => site.evaluate(() => document.documentElement.querySelectorAll(":scope > div").length);
  await expect.poll(overlay).toBe(1);
  await site.keyboard.press("Escape");
  await expect.poll(overlay).toBe(0);
  await site.keyboard.type("b");
  await expect(input, "the focus is back where it was").toHaveValue("ab");
});

test("a page enlarged with two fingers: an area is cut where it was drawn, a whole page asks for the normal size", async ({ context, openSite, openPopup, take }) => {
  const site = await openSite(page("", `<body data-bands="20">`, BANDS));
  const session = await context.newCDPSession(site);
  await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
  await expect.poll(() => site.evaluate(() => visualViewport.scale)).toBe(2);
  const popup = await openPopup(site);
  await popup.evaluate(() => document.querySelector('[data-mode="full"]').click());
  await expect(popup.locator("#status")).toHaveText(msg("errorZoomed"));
  await popup.close();
  const { editor } = await take(site, "area", async () => {
    await expect.poll(() => site.evaluate(() => document.documentElement.querySelectorAll(":scope > div").length)).toBe(1);
    // The test mouse counts in pixels of the page: on the screen this is 100, 150 to 400, 350.
    await site.mouse.move(50, 75);
    await site.mouse.down();
    await site.mouse.move(150, 125);
    await site.mouse.move(200, 175);
    await site.mouse.up();
  });
  // Twice as large: band 0 ends at row 200 of the screen, which is row 50 of the picture.
  const picture = await readPicture(editor, (await save(editor, "png")).bytes, [[5, 40], [5, 60], [290, 190]]);
  expect([picture.width, picture.height]).toEqual([300, 200]);
  expect(picture.colors).toEqual(["0,100,200", "1,100,200", "1,100,200"]);
});

test("Escape leaves the page as it was", async ({ context, openSite, openPopup }) => {
  const site = await openSite(page("", `<body data-bands="20">`, BANDS));
  const popup = await openPopup(site);
  await popup.evaluate(() => document.querySelector('[data-mode="area"]').click());
  const overlay = () => site.evaluate(() => document.documentElement.querySelectorAll(":scope > div").length);
  await expect.poll(overlay).toBe(1);
  await site.keyboard.press("Escape");
  await expect.poll(overlay).toBe(0);
  expect(context.pages().some((other) => other.url().includes("editor.html"))).toBe(false);
});

test("a very long page becomes a sharp PDF without a lost or repeated row", async ({ openSite, take }) => {
  test.setTimeout(300_000);
  const site = await openSite(page("", `<body data-bands="215" data-size="200">`, NUMBERED));
  const { editor } = await take(site, "full");
  const { name, bytes } = await save(editor, "pdf");
  expect(name).toMatch(/^pagepic-capture\.test-[\d-]+\.pdf$/);
  const pages = pdfPages(bytes);
  const seen = [];
  let height = 0;
  for (const sheet of pages) {
    const read = await readPicture(editor, sheet.jpeg, Array.from({ length: sheet.height }, (_, y) => [sheet.width >> 1, y]));
    expect([read.width, read.height]).toEqual([sheet.width, sheet.height]);
    height += read.height;
    for (const color of read.colors) {
      const [low, middle, high] = color.split(",").map((value) => Math.round(value / 50));
      const band = low + 6 * middle + 36 * high;
      if (band === seen.at(-1)?.band) {
        seen.at(-1).rows += 1;
      } else {
        seen.push({ band, rows: 1 });
      }
    }
  }
  expect(pages.length).toBeGreaterThan(20);
  expect(height).toBe(215 * 200);
  expect(seen.filter(({ rows }) => rows > 4).map(({ band }) => band)).toEqual([...Array(215).keys()]);
  expect(seen.filter(({ rows }) => rows > 4 && Math.abs(rows - 200) > 4)).toEqual([]);
});

test("PDF pages are cut between lines of text", async ({ openSite, take }) => {
  const text = Array.from({ length: 90 }, (_, n) => `<p>${n}. ${"Pijamalı hasta yağız şoföre çabucak güvendi. ".repeat(5)}</p>`).join("");
  const site = await openSite(page("body{font:17px/1.4 Georgia,serif;color:#111;padding:20px}", `<body>${text}`));
  const { editor } = await take(site, "full");
  const pages = pdfPages((await save(editor, "pdf")).bytes);
  expect(pages.length).toBeGreaterThan(3);
  for (const [index, sheet] of pages.entries()) {
    for (const y of [0, sheet.height - 1]) {
      const { colors } = await readPicture(editor, sheet.jpeg, Array.from({ length: sheet.width }, (_, x) => [x, y]));
      const values = colors.flatMap((color) => color.split(",").map(Number));
      expect(Math.max(...values) - Math.min(...values), `page ${index + 1}, row ${y}`).toBeLessThan(24);
    }
  }
});

test("cancel stops the picture and puts the page back", async ({ context, openSite, openPopup }) => {
  const site = await openSite(page("header{position:fixed;top:0;height:50px;width:100%;background:red}", `<body data-bands="200"><header></header>`, BANDS));
  const popup = await openPopup(site);
  // Its tab is made now: a new tab in front of the site would stop the picture.
  const again = await openPopup(site);
  await popup.evaluate(() => document.querySelector('[data-mode="full"]').click());
  await expect.poll(() => site.evaluate(() => scrollY), { timeout: 20_000 }).toBeGreaterThan(500);
  // Opened again meanwhile, the small window shows how far it is.
  await again.reload();
  await expect(again.locator("#working")).toBeVisible();
  await expect(again.locator("#choices")).toBeHidden();
  await expect.poll(() => again.locator("#progress").getAttribute("aria-valuenow").then(Number)).toBeGreaterThan(0);
  await again.evaluate(() => document.querySelector("#cancel").click());
  await expect.poll(() => site.evaluate(() => scrollY), { timeout: 15_000 }).toBe(0);
  expect(await site.evaluate(() => document.querySelector("header").getAttribute("style"))).toBe(null);
  await expect.poll(() => again.evaluate(() => window.isClosedByItself)).toBe(true);
  expect(context.pages().some((other) => other.url().includes("editor.html"))).toBe(false);
});

test("another tab is never photographed by mistake", async ({ context, openSite, openPopup }) => {
  const site = await openSite(page("", `<body data-bands="200">`, BANDS));
  const popup = await openPopup(site);
  await popup.evaluate(() => document.querySelector('[data-mode="full"]').click());
  await expect.poll(() => site.evaluate(() => scrollY), { timeout: 20_000 }).toBeGreaterThan(500);
  const other = await context.newPage();
  await other.bringToFront();
  await expect.poll(() => site.evaluate(() => scrollY), { timeout: 20_000 }).toBe(0);
  expect(context.pages().some((tab) => tab.url().includes("editor.html"))).toBe(false);
  const again = await openPopup(site);
  await expect(again.locator("#status")).toHaveText(msg("errorChanged"));
});

test("a page the browser protects gives its visible part and says why", async ({ context, pressIcon, take }) => {
  const site = await context.newPage();
  await site.goto("chrome://version/");
  await pressIcon(site);
  const { editor } = await take(site, "full");
  await expect(editor.locator("#note")).toHaveText(msg("noteProtected"));
  await expect(editor.locator('button[data-tool="crop"]')).toHaveAttribute("aria-pressed", "false");
  const { width, height } = await readPicture(editor, (await save(editor, "png")).bytes, []);
  expect(width).toBeGreaterThan(300);
  expect(height).toBeGreaterThan(200);
  await editor.close();

  // Nothing can be drawn on such a page: the box waits in the editor.
  const { editor: cutting } = await take(site, "area");
  await expect(cutting.locator('button[data-tool="crop"]')).toHaveAttribute("aria-pressed", "true");
  await expect(cutting.locator("#cropper")).toBeVisible();
  await expect(cutting.locator("#hint")).toHaveText(msg("hintCrop"));
  await expect(cutting.locator("#note")).toBeHidden();
});

test("a page that cannot even be photographed as it is seen is explained", async ({ context, openPopup }) => {
  const site = await context.newPage();
  await site.goto("chrome://version/");
  const popup = await openPopup(site); // without a press on the icon the browser keeps this page closed
  for (const mode of ["full", "area", "visible"]) {
    await popup.evaluate((name) => document.querySelector(`[data-mode="${name}"]`).click(), mode);
    await expect(popup.locator("#status")).toHaveText(msg("errorRestricted"));
    await expect(popup.locator(`[data-mode="${mode}"]`)).toBeEnabled();
  }
});

test.describe("on a sharp screen", () => {
  test.use({ scale: 2 });
  test("the picture has the sharpness of the screen", async ({ openSite, take }) => {
    const site = await openSite(page("", `<body data-bands="15">`, BANDS));
    const { editor } = await take(site, "full");
    const picture = await readPicture(editor, (await save(editor, "png")).bytes, [[10, 2 * 99], [10, 2 * 101], [10, 2 * 1499]]);
    expect(picture.height).toBe(3000);
    expect(picture.colors).toEqual(["0,100,200", "1,100,200", "14,100,200"]);
  });
});
