// Screenshot code that runs inside the photographed page (see capture.mjs).
//
// scripting.executeScript sends each exported function as text, so none of
// them may use an import or anything else from this module.

/** Finds what scrolls, prepares the page and returns its measurements. */
export function pagePrepare(idleMs) {
  globalThis.__pagepicCapture?.restore();
  globalThis.__pagepicPicker?.close();

  const root = document.scrollingElement || document.documentElement;
  const range = (element) => element.scrollHeight - element.clientHeight;
  const isLocked = [root, document.body].some(
    (element) =>
      element && /^(hidden|clip)$/.test(getComputedStyle(element).overflowY),
  );

  function* everyElement(scope) {
    for (const element of scope.querySelectorAll("*")) {
      yield element;
      if (element.shadowRoot) {
        yield* everyElement(element.shadowRoot);
      }
    }
  }

  // Many web apps scroll a box inside a page that does not scroll itself.
  function findInnerScroller() {
    let best = null;
    let bestArea = innerWidth * innerHeight * 0.3;
    for (const element of everyElement(document)) {
      if (range(element) <= 1 || element.clientHeight < 100) {
        continue;
      }
      if (!/^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY)) {
        continue;
      }
      const box = element.getBoundingClientRect();
      const width = Math.min(box.right, innerWidth) - Math.max(box.left, 0);
      const height = Math.min(box.bottom, innerHeight) - Math.max(box.top, 0);
      if (width > 0 && height > 0 && width * height > bestArea) {
        best = element;
        bestArea = width * height;
      }
    }
    return best;
  }

  const pageScrolls = !isLocked && range(root) > innerHeight * 0.1;
  const inner = pageScrolls ? null : findInnerScroller();
  const scroller = inner || root;
  const startTop = scroller.scrollTop;
  const changed = new Map();

  function setStyle(element, property, value) {
    const saved = changed.get(element) || new Map();
    if (!saved.has(property)) {
      saved.set(property, [
        element.style.getPropertyValue(property),
        element.style.getPropertyPriority(property),
      ]);
    }
    changed.set(element, saved);
    element.style.setProperty(property, value, "important");
  }

  function resetStyle(element, property) {
    const saved = changed.get(element)?.get(property);
    if (!saved) {
      return;
    }
    if (saved[0]) {
      element.style.setProperty(property, saved[0], saved[1]);
    } else {
      element.style.removeProperty(property);
      if (element.getAttribute("style") === "") {
        element.removeAttribute("style");
      }
    }
  }

  const above = (node) => node.assignedSlot || node.parentNode || node.host;

  function contains(outer, element) {
    for (let node = element; node; node = above(node)) {
      if (node === outer) {
        return true;
      }
    }
    return false;
  }

  // Inside a transformed or filtered element, "fixed" means fixed to that
  // element: such a bar scrolls with the page like everything around it.
  function scrollsAlong(element) {
    for (let node = above(element); node && node !== document.documentElement; node = above(node)) {
      if (!node.style || contains(node, inner)) {
        continue;
      }
      const { transform, translate, rotate, scale, perspective, filter, willChange } = getComputedStyle(node);
      if (
        [transform, translate, rotate, scale, perspective, filter].some((value) => value !== "none") ||
        /transform|perspective|filter/.test(willChange)
      ) {
        return true;
      }
    }
    return false;
  }

  // Only the box itself is taken from the later pictures: what lies beside it
  // cannot be repeated.
  function isBesideScroller(box) {
    if (!inner) {
      return false;
    }
    const { left, top, right, bottom } = inner.getBoundingClientRect();
    return box.right <= left + 1 || box.left >= right - 1 || box.bottom <= top + 1 || box.top >= bottom - 1;
  }

  /** Stays on the screen while the page, or the box inside it, scrolls. */
  function isFloating(element, position) {
    if (position === "fixed") {
      return !contains(element, inner) && !scrollsAlong(element);
    }
    // Laid over a scrolling box, from the element around both.
    return (
      position === "absolute" &&
      Boolean(inner) &&
      !contains(element, inner) &&
      !contains(inner, element) &&
      contains(element.offsetParent, inner)
    );
  }

  // Bars that stay on screen would be repeated in every picture. Sticky ones
  // go back to their own place; fixed ones show once: at the top or the end.
  function arrangeFloating(isFirst, isLast) {
    for (const element of everyElement(document)) {
      if (!element.style || element === inner) {
        continue;
      }
      const position = getComputedStyle(element).position;
      if (position === "sticky") {
        if (!inner || contains(inner, element)) {
          setStyle(element, "position", "relative");
          // All four at once when they were written so: with a variable in it, "inset"
          // cannot be put back side by side.
          const isInset = element.style.getPropertyValue("inset") !== "";
          for (const side of isInset ? ["inset"] : ["top", "right", "bottom", "left"]) {
            setStyle(element, side, "auto");
          }
        }
        continue;
      }
      if (!isFloating(element, position)) {
        continue;
      }
      const box = element.getBoundingClientRect();
      const isBackdrop =
        box.width >= innerWidth * 0.9 && box.height >= innerHeight * 0.9;
      const atBottom = box.top + box.height / 2 > innerHeight / 2;
      if (isBackdrop || isBesideScroller(box) || (atBottom ? isLast : isFirst)) {
        resetStyle(element, "opacity");
      } else {
        setStyle(element, "transition", "none");
        setStyle(element, "opacity", "0");
      }
    }
  }

  // Pictures that load only when they come into view need a moment. Each one is
  // waited for once, so one that never arrives does not stop every step.
  const awaited = new WeakSet();
  async function waitForPictures() {
    const loading = [];
    for (const element of everyElement(document)) {
      if (element.localName !== "img" || element.complete || awaited.has(element)) {
        continue;
      }
      const box = element.getBoundingClientRect();
      const isShown = element.getClientRects().length > 0;
      if (isShown && box.bottom >= 0 && box.top <= innerHeight && box.right >= 0 && box.left <= innerWidth) {
        awaited.add(element);
        loading.push(
          new Promise((done) => {
            element.addEventListener("load", done, { once: true });
            element.addEventListener("error", done, { once: true });
          }),
        );
      }
    }
    if (loading.length > 0) {
      await Promise.race([Promise.all(loading), new Promise((done) => setTimeout(done, 3_000))]);
    }
  }

  const pixelRatio = devicePixelRatio;
  let timer;
  const state = {
    restore() {
      clearTimeout(timer);
      for (const [element, saved] of changed) {
        for (const property of saved.keys()) {
          resetStyle(element, property);
        }
      }
      changed.clear();
      scroller.scrollTo({ top: startTop, behavior: "instant" });
      if (globalThis.__pagepicCapture === state) {
        delete globalThis.__pagepicCapture;
      }
    },
    // The extension can be stopped at any time: the page then puts itself back.
    keepAlive() {
      clearTimeout(timer);
      timer = setTimeout(state.restore, idleMs);
    },
    measure() {
      return {
        top: scroller.scrollTop,
        contentHeight: scroller.scrollHeight,
        viewHeight: scroller.clientHeight,
        // Enlarged with two fingers, the screen shows only a part of the page.
        isZoomed: (globalThis.visualViewport?.scale ?? 1) > 1.01,
        // The zoom of the browser was changed: earlier pictures no longer fit.
        isRescaled: devicePixelRatio !== pixelRatio,
      };
    },
    async show(top, isFirst, isLast) {
      state.keepAlive();
      scroller.scrollTo({ top, behavior: "instant" });
      arrangeFloating(isFirst, isLast);
      // Two frames: scroll handlers have run and the result is painted.
      // Hidden pages paint no frames, so never wait for them alone.
      const painted = () =>
        Promise.race([
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
          new Promise((done) => setTimeout(done, 300)),
        ]);
      await painted();
      await waitForPictures();
      // A header can turn "fixed" because of the scroll itself.
      arrangeFloating(isFirst, isLast);
      await painted();
      return state.measure();
    },
  };
  globalThis.__pagepicCapture = state;

  try {
    setStyle(scroller, "scroll-snap-type", "none");
    state.keepAlive();
    // The end of a box that hangs over the edge of the window could never be seen.
    const innerBox = inner?.getBoundingClientRect();
    if (innerBox && innerBox.bottom > innerHeight + 1) {
      setStyle(inner, "box-sizing", "border-box");
      setStyle(inner, "min-height", "0");
      setStyle(inner, "max-height", `${innerHeight - innerBox.top}px`);
    }

    const paint = (element) =>
      element ? getComputedStyle(element).backgroundColor : "";
    const visible = (color) =>
      color && !/^transparent$|^rgba\(.*,\s*0\)$|\/\s*0\)$/.test(color);
    const area = { left: 0, top: 0, width: root.clientWidth, height: innerHeight };
    if (inner) {
      const box = inner.getBoundingClientRect();
      area.left = Math.max(0, box.left + inner.clientLeft);
      area.top = Math.max(0, box.top + inner.clientTop);
      area.width =
        Math.min(innerWidth, box.left + inner.clientLeft + inner.clientWidth) -
        area.left;
      area.height =
        Math.min(innerHeight, box.top + inner.clientTop + inner.clientHeight) -
        area.top;
    } else {
      area.height = root.clientHeight;
    }
    return {
      ...state.measure(),
      area,
      boxed: Boolean(inner),
      loadedAt: performance.timeOrigin,
      screenWidth: innerWidth,
      screenHeight: innerHeight,
      outputWidth: inner ? innerWidth : root.clientWidth,
      background:
        [paint(inner), paint(document.body), paint(document.documentElement)].find(
          visible,
        ) || "#ffffff",
    };
  } catch (error) {
    state.restore();
    throw error;
  }
}

/** Scrolls to a position and returns where the page really ended up. */
export function pageShow(top, isFirst, isLast) {
  return globalThis.__pagepicCapture?.show(top, isFirst, isLast) ?? null;
}

/** Puts scroll position and styles back; false when the page was replaced. */
export function pageRestore() {
  const isSamePage = Boolean(globalThis.__pagepicCapture);
  globalThis.__pagepicCapture?.restore();
  return isSamePage;
}

/** Takes an area selector that is still open off the screen. */
export async function pageClosePicker() {
  if (!globalThis.__pagepicPicker) {
    return false;
  }
  globalThis.__pagepicPicker.close();
  await Promise.race([
    new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    new Promise((done) => setTimeout(done, 300)),
  ]);
  return true;
}

/**
 * Lets the user drag a box over the page. The answer goes to the background as
 * a message, because choosing can take longer than a background worker lives.
 * All positions are those of the screen, also when the page is enlarged with two
 * fingers: that is what the photograph shows.
 */
export function pagePickArea(texts) {
  globalThis.__pagepicPicker?.close();

  const host = document.createElement("div");
  host.style.cssText =
    "all:initial;position:fixed;inset:0;z-index:2147483647;cursor:crosshair;touch-action:none";
  const root = host.attachShadow({ mode: "closed" });
  const make = (css, text = "") => {
    const element = document.createElement("div");
    element.style.cssText = css;
    element.textContent = text;
    root.append(element);
    return element;
  };
  const font = "600 16px/1.4 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";
  const shade = make("position:fixed;inset:0;background:rgba(15,17,20,.45)");
  const box = make(
    "position:fixed;display:none;box-sizing:border-box;border:2px solid #fff;border-radius:2px;" +
      "outline:2px solid #b93c0b;box-shadow:0 0 0 200vmax rgba(15,17,20,.45)",
  );
  const label = make(
    `position:fixed;display:none;padding:4px 10px;border-radius:8px;background:#17181a;color:#fff;font:${font};font-size:14px;font-variant-numeric:tabular-nums;white-space:nowrap`,
  );
  const hint = make(
    `position:fixed;top:20px;left:50%;transform:translateX(-50%);box-sizing:border-box;width:max-content;max-width:calc(100vw - 32px);padding:12px 18px;border-radius:14px;background:#17181a;color:#fff;font:${font};text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.35);pointer-events:none`,
    texts.hint,
  );
  hint.dir = texts.dir;

  let start = null;
  let rect = null;

  const limit = (value, max) => Math.min(Math.max(value, 0), max);
  const lens = () => {
    const { offsetLeft = 0, offsetTop = 0, scale = 1 } = globalThis.visualViewport ?? {};
    return { offsetLeft, offsetTop, scale };
  };
  const pointOf = (event) => {
    const { offsetLeft, offsetTop, scale } = lens();
    return {
      x: limit((event.clientX - offsetLeft) * scale, innerWidth),
      y: limit((event.clientY - offsetTop) * scale, innerHeight),
    };
  };
  // Covers exactly what the screen shows of an enlarged page.
  function place() {
    const { offsetLeft, offsetTop, scale } = lens();
    const isPlain = scale === 1;
    host.style.inset = isPlain ? "0" : `${offsetTop}px auto auto ${offsetLeft}px`;
    host.style.width = isPlain ? "auto" : `${innerWidth}px`;
    host.style.height = isPlain ? "auto" : `${innerHeight}px`;
    host.style.transformOrigin = "0 0";
    host.style.transform = isPlain ? "none" : `scale(${1 / scale})`;
  }

  function draw(event) {
    const { x, y } = pointOf(event);
    rect = {
      x: Math.min(start.x, x),
      y: Math.min(start.y, y),
      width: Math.abs(x - start.x),
      height: Math.abs(y - start.y),
    };
    shade.style.display = "none";
    hint.style.display = "none";
    box.style.display = "block";
    label.style.display = "block";
    box.style.left = `${rect.x}px`;
    box.style.top = `${rect.y}px`;
    box.style.width = `${rect.width}px`;
    box.style.height = `${rect.height}px`;
    label.textContent = `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
    label.style.left = `${limit(rect.x, innerWidth - label.offsetWidth - 8)}px`;
    const below = rect.y + rect.height + 8;
    label.style.top = `${below + label.offsetHeight > innerHeight ? Math.max(8, rect.y + 8) : below}px`;
  }

  function reset() {
    start = null;
    rect = null;
    shade.style.display = "block";
    hint.style.display = "block";
    box.style.display = "none";
    label.style.display = "none";
  }

  let frame = null;

  /**
   * Shows the selector above everything, also above menus and dialogs of the
   * page. While a dialog of the page is open, the browser lets people use only
   * the newest dialog: the selector then becomes one.
   */
  function open() {
    place();
    document.documentElement.append(host);
    try {
      host.popover = "manual";
      host.showPopover();
    } catch {
      // The highest z-index has to do.
    }
    const { offsetLeft, offsetTop, scale } = lens();
    const inFront = document.elementFromPoint(
      offsetLeft + innerWidth / scale / 2,
      offsetTop + innerHeight / scale / 2,
    );
    if (inFront === host) {
      return;
    }
    host.remove();
    host.popover = null;
    frame = document.createElement("dialog");
    frame.style.cssText =
      "all:initial;position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;overflow:hidden";
    frame.append(host);
    document.documentElement.append(frame);
    frame.showModal();
  }

  // Keys pressed inside an embedded page never arrive here: take the focus for
  // as long as the selector is open. Otherwise it stays, so open menus stay too.
  function takeFocus() {
    const path = [];
    let focused = document.activeElement;
    while (focused) {
      path.push(focused);
      // An embedded page of another site shows no inside: its frame is the end.
      focused = focused.shadowRoot?.activeElement ?? focused.contentDocument?.activeElement;
    }
    if (frame || !path.some(({ tagName }) => /^(iframe|frame|object|embed)$/i.test(tagName))) {
      return [];
    }
    host.tabIndex = -1;
    host.focus({ preventScroll: true });
    return path;
  }

  function close() {
    removeEventListener("keydown", onKey, true);
    globalThis.visualViewport?.removeEventListener("resize", place);
    globalThis.visualViewport?.removeEventListener("scroll", place);
    frame?.close(); // gives the focus back by itself
    frame?.remove();
    host.remove();
    for (const element of focusedBefore) {
      element.focus({ preventScroll: true });
    }
    if (globalThis.__pagepicPicker?.host === host) {
      delete globalThis.__pagepicPicker;
    }
  }

  async function finish(area) {
    close();
    // The shade must be gone from the screen before the photograph.
    await Promise.race([
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      new Promise((done) => setTimeout(done, 300)),
    ]);
    const api = globalThis.browser ?? globalThis.chrome;
    await api.runtime.sendMessage({
      type: "area",
      area,
      screen: { width: innerWidth, height: innerHeight },
    });
  }

  function onKey(event) {
    if (event.key !== "Escape" && event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === "Escape") {
      close();
    } else {
      void finish({ x: 0, y: 0, width: innerWidth, height: innerHeight });
    }
  }

  host.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    if (event.button !== 0) {
      close();
      return;
    }
    host.setPointerCapture(event.pointerId);
    start = pointOf(event);
  });
  host.addEventListener("pointermove", (event) => {
    if (start) {
      draw(event);
    }
  });
  host.addEventListener("pointerup", () => {
    if (rect && rect.width >= 5 && rect.height >= 5) {
      void finish(rect);
    } else {
      reset();
    }
  });
  host.addEventListener("pointercancel", reset);
  host.addEventListener("contextmenu", (event) => event.preventDefault());
  addEventListener("keydown", onKey, true);
  globalThis.visualViewport?.addEventListener("resize", place);
  globalThis.visualViewport?.addEventListener("scroll", place);

  open();
  const focusedBefore = takeFocus();
  globalThis.__pagepicPicker = { host, close };
  return true;
}
