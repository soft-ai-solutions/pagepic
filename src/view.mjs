// Shows a picture of any length: only the parts near the screen are painted, so
// a page of 60,000 pixels opens as fast as a short one.

const TILE_HEIGHT = 900;
const NEAR = "1200px 0px";
export const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3];

/** The next step up or down from any zoom. */
export function nextZoom(zoom, direction) {
  const steps = direction > 0 ? ZOOM_STEPS : [...ZOOM_STEPS].reverse();
  return (
    steps.find((step) => (direction > 0 ? step > zoom * 1.01 : step < zoom * 0.99)) ??
    steps.at(-1)
  );
}

export function createView({ holder, root, painter, queue }) {
  let version = 0;
  let observer = null;

  async function paintTile(tile, of) {
    // Waiting parts that scrolled away or belong to an old zoom are skipped.
    if (of !== version || !tile.isNear || tile.isPainted) {
      return;
    }
    const { canvas, top, height, scale, crop, width } = tile;
    const sheet = document.createElement("canvas");
    sheet.width = Math.max(1, Math.round(width * scale));
    sheet.height = Math.max(1, Math.round(height * scale));
    const context = sheet.getContext("2d", { alpha: false });
    context.translate(-Math.round(crop.x * scale), 0);
    await painter.paint(context, {
      scale,
      width: Math.ceil((crop.x + width) * scale) + 1,
      top: Math.round((crop.y + top) * scale),
      height: sheet.height,
    });
    if (of !== version || !tile.isNear) {
      return;
    }
    canvas.width = sheet.width;
    canvas.height = sheet.height;
    canvas.getContext("2d", { alpha: false }).drawImage(sheet, 0, 0);
    tile.isPainted = true;
  }

  return {
    /** Lays the parts out for this cut and zoom; painting follows by itself. */
    show(crop, zoom) {
      version += 1;
      const of = version;
      observer?.disconnect();
      const tiles = new Map();
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const tile = tiles.get(entry.target);
            tile.isNear = entry.isIntersecting;
            if (tile.isNear) {
              void queue(() => paintTile(tile, of)).catch(() => {});
            } else if (tile.isPainted) {
              // Far away: give its memory back.
              tile.isPainted = false;
              tile.canvas.width = 0;
              tile.canvas.height = 0;
            }
          }
        },
        { root, rootMargin: NEAR },
      );
      const step = TILE_HEIGHT / zoom;
      const scale = Math.min(zoom * devicePixelRatio, painter.pixelRatio);
      const canvases = [];
      for (let top = 0; top < crop.height; top += step) {
        // One screen pixel more than its share, so no light line shows between two parts.
        const height = Math.min(step + 1 / zoom, crop.height - top);
        const canvas = document.createElement("canvas");
        canvas.width = 0;
        canvas.height = 0;
        canvas.style.top = `${top * zoom}px`;
        canvas.style.height = `${height * zoom}px`;
        tiles.set(canvas, { canvas, top, height, scale, crop, width: crop.width });
        canvases.push(canvas);
      }
      holder.replaceChildren(...canvases);
      canvases.forEach((canvas) => observer.observe(canvas));
    },
  };
}
