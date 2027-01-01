import { compressPhoto } from "../src/journalPhoto";
function decode(file: File, signal: AbortSignal): Promise<ImageBitmap> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./heic.js", import.meta.url), {
      type: "module",
    });
    function finish(image?: ImageBitmap) {
      clearTimeout(timeout);
      worker.terminate();
      signal.removeEventListener("abort", cancel);
      if (image) resolve(image);
      else
        reject(
          Error(
            "Couldn’t read this HEIC photo. Try a smaller picture or export it as JPEG.",
          ),
        );
    }
    const cancel = () => finish();
    const timeout = setTimeout(cancel, 20000);
    if (signal.aborted) return cancel();
    signal.addEventListener("abort", cancel, { once: true });
    worker.onmessage = (e) => finish(e.data);
    worker.onerror = cancel;
    file
      .arrayBuffer()
      .then((buffer) => worker.postMessage(buffer, [buffer]), cancel);
  });
}
export async function prepare(file: File, signal: AbortSignal) {
  if (file.size > 32 * 1024 * 1024) throw Error("Choose a photo under 32 MB.");
  const header = new TextDecoder().decode(
    await file.slice(4, 12).arrayBuffer(),
  );
  if (!/^ftyp(heic|heix|mif1|hevc|hevx|msf1)$/.test(header))
    return compressPhoto(file);
  const image = await createImageBitmap(file, {
    imageOrientation: "from-image",
  }).catch(() => decode(file, signal));
  return compressPhoto(file, image);
}
