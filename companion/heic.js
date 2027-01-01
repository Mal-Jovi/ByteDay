// Isolate the bundled LGPL libheif decoder and free its heap after each conversion.
import load from "../node_modules/heic-to/src/lib/libheif-without-unsafe-eval.js";
self.onmessage = async ({ data }) => {
  try {
    const lib = load();
    const frames = new lib.HeifDecoder().decode(data);
    const frame = frames.find((f) => f.is_primary()) ?? frames[0];
    const w = frame.get_width(),
      h = frame.get_height();
    if (w * h > 50000000 || w > 10000 || h > 10000) throw Error();
    const pixels = new ImageData(w, h);
    frame.display(pixels, async (decoded) => {
      if (!decoded) return self.postMessage(null);
      const bitmap = await createImageBitmap(decoded);
      self.postMessage(bitmap, [bitmap]);
    });
  } catch {
    self.postMessage(null);
  }
};
