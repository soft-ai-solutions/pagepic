// Puts the photographs of a page together: on the screen, piece by piece, and
// into one picture for a file. Runs in the editor page.

import { CaptureError } from "./capture.mjs";
import { marksToSvg } from "./marks.mjs";

// Canvas limits that are safe in Chromium and Firefox.
export const MAX_IMAGE_SIDE = 32_000;
export const MAX_IMAGE_AREA = 100_000_000;
// Marks are painted in strips: a browser refuses very tall vector pictures.
const MARK_STRIP = 4_096;

export function createCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** Size of the finished picture and its scale (picture pixels per CSS pixel). */
export function planImage({ width, height, pixelRatio }) {
  const scale = Math.min(
    pixelRatio,
    MAX_IMAGE_SIDE / Math.max(width, height),
    Math.sqrt(MAX_IMAGE_AREA / (width * height)),
  );
  return {
    scale,
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
}

/** Paints any part of a picture. Only one photograph is decoded at a time. */
export async function createPainter(picture, load = loadPhotograph) {
  let image = await load(picture.shots[0]);
  let loaded = 0;
  const pixelRatio = image.width / picture.screenWidth;

  /** Rows top .. top + height of the picture at `scale`, in picture pixels. */
  async function paint(context, { scale, width, top = 0, height }) {
    context.fillStyle = picture.background;
    context.fillRect(0, 0, width, height);
    for (const { tile, from, toY } of picture.pieces) {
      const start = Math.round(toY * scale);
      const end = Math.round((toY + from.height) * scale);
      if (end <= top || start >= top + height) {
        continue;
      }
      if (tile !== loaded) {
        const next = await load(picture.shots[tile]);
        image.close?.();
        image = next;
        loaded = tile;
      }
      const left = Math.round(from.x * scale);
      context.drawImage(
        image,
        from.x * pixelRatio,
        from.y * pixelRatio,
        from.width * pixelRatio,
        from.height * pixelRatio,
        left,
        start - top,
        Math.round((from.x + from.width) * scale) - left,
        end - start,
      );
    }
  }

  return { pixelRatio, paint };
}

export function loadPhotograph(blob) {
  return createImageBitmap(blob).catch((error) => {
    throw new CaptureError("failed", error);
  });
}

/** Lets one job at a time use the painter: it holds a single photograph. */
export function createQueue() {
  let last = Promise.resolve();
  return (job) => {
    const run = last.then(job, job);
    last = run.catch(() => {});
    return run;
  };
}

async function paintMarks(context, marks, view, width, height) {
  if (marks.length === 0) {
    return;
  }
  const scale = width / view.width;
  for (let top = 0; top < height; top += MARK_STRIP) {
    const strip = Math.min(MARK_STRIP, height - top);
    const svg = marksToSvg(
      marks,
      { x: view.x, y: view.y + top / scale, width: view.width, height: strip / scale },
      { width, height: strip },
    );
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      context.drawImage(image, 0, top);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

/**
 * The picture as the user sees it: cut to `crop`, with `marks` on top. Has the
 * same paint() as the painter below it, in pixels of the cropped picture.
 */
export function createDocumentPainter(painter, picture, { crop, marks }) {
  return {
    pixelRatio: painter.pixelRatio,
    async paint(context, { scale, width, top = 0, height }) {
      const left = Math.round(crop.x * scale);
      const above = Math.round(crop.y * scale);
      context.save();
      context.translate(-left, 0);
      await painter.paint(context, {
        scale,
        width: Math.ceil(picture.width * scale) + 1,
        top: top + above,
        height,
      });
      context.restore();
      await paintMarks(
        context,
        marks,
        { x: crop.x, y: crop.y + top / scale, width: width / scale },
        width,
        height,
      );
    },
  };
}

/** One canvas with everything; `reduced`: smaller than on the screen. */
export async function composeImage(
  { width, height, painter },
  { canvas: makeCanvas = createCanvas } = {},
) {
  const plan = planImage({ width, height, pixelRatio: painter.pixelRatio });
  const canvas = makeCanvas(plan.width, plan.height);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new CaptureError("failed");
  }
  await painter.paint(context, plan);
  return { canvas, reduced: isReduced(plan, painter.pixelRatio) };
}

export const isReduced = (plan, pixelRatio) => plan.scale < pixelRatio * 0.75;

export function canvasToBlob(canvas, type = "image/png", quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob?.type === type ? resolve(blob) : reject(new CaptureError("failed")),
      type,
      quality,
    );
  });
}
