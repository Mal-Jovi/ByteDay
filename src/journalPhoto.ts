export type JournalPhoto = { id: string; mime: string; data: string };
export type PhotoChange = { expected: string[]; photos: JournalPhoto[] };
export const photoLimit = 3;
export const photoBytes = 200_000;

export function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error("Could not read the image."));
    reader.readAsDataURL(blob);
  });
}

function encode(
  canvas: HTMLCanvasElement,
  mime: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(Error("Could not compress the image.")),
      mime,
      quality,
    ),
  );
}

export async function compressPhoto(
  file: File,
  decoded?: ImageBitmap,
): Promise<JournalPhoto> {
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const png =
    header[0] === 137 &&
    header[1] === 80 &&
    header[2] === 78 &&
    header[3] === 71;
  const webp =
    String.fromCharCode(...header.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...header.slice(8)) === "WEBP";
  if (
    !decoded &&
    !png &&
    !webp &&
    !(header[0] === 255 && header[1] === 216 && header[2] === 255)
  )
    throw Error("Choose a JPEG, PNG, or WebP image.");
  const image =
    decoded ??
    (await createImageBitmap(file, {
      imageOrientation: "from-image",
    }));
  try {
    if (image.width * image.height > 50000000)
      throw Error("Choose a smaller photo.");
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Image compression is unavailable.");
    let longest = Math.min(1600, Math.max(image.width, image.height));
    let mime = "image/webp";
    while (longest >= 1) {
      const scale = longest / Math.max(image.width, image.height);
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      let best: Blob | undefined;
      if (png || webp) {
        const lossless = await encode(canvas, "image/png");
        if (lossless.size <= photoBytes) best = lossless;
      }
      for (const quality of [0.86, 0.72, 0.58]) {
        if (best) break;
        let copy =
          mime === "image/webp"
            ? await encode(canvas, mime, quality)
            : undefined;
        // WebKit versions without a WebP encoder fall back to PNG.
        if (!copy || copy.type !== mime) {
          mime = "image/jpeg";
        }
        if (mime === "image/jpeg") {
          ctx.globalCompositeOperation = "destination-over";
          ctx.fillStyle = "white";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.globalCompositeOperation = "source-over";
          copy = await encode(canvas, mime, quality);
        }
        if (copy && copy.size <= photoBytes) best = copy;
        if (best) break;
      }
      if (best) {
        const data = (await dataUrl(best)).split(",")[1];
        return { id: crypto.randomUUID(), mime: best.type, data };
      }
      longest = Math.floor(longest * 0.8);
    }
    throw Error("Could not fit this image within 200 KB.");
  } finally {
    image.close();
  }
}
