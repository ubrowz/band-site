// Preparing a file for the personal space: pdfs as they are, photos made smaller as JPEG.
export const MAX_FILE = 10 * 1024 * 1024; // the server's limit
const MAX_SIDE = 2400;                     // px; plenty for a sheet of music on a tablet
const JPEG_QUALITY = 0.85;

export class FileError extends Error {}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",", 2)[1]);
    r.onerror = () => reject(new FileError("Het bestand kon niet gelezen worden."));
    r.readAsDataURL(blob);
  });
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, done: () => URL.revokeObjectURL(url) });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new FileError("Deze foto kan niet gelezen worden. Probeer een jpg of png."));
    };
    img.src = url;
  });
}

// Draw at most MAX_SIDE px on the long side, on white (transparent PNGs would turn black).
// Browsers apply the EXIF orientation when drawing, so phone photos stay upright.
async function shrinkPhoto(file) {
  const { img, done } = await loadImage(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const g = canvas.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", JPEG_QUALITY));
    if (!blob) throw new FileError("De foto kon niet verkleind worden.");
    return blob;
  } finally {
    done();
  }
}

// -> {data: base64, type: "pdf" | "jpg", size}
export async function prepareFile(file) {
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  const isPdf = String.fromCharCode(...head) === "%PDF-";
  if (isPdf) {
    if (file.size > MAX_FILE) throw new FileError("Deze pdf is groter dan 10 MB.");
    return { data: await toBase64(file), type: "pdf", size: file.size };
  }
  if (!file.type.startsWith("image/") && !/\.(jpe?g|png|heic|heif|webp|gif)$/i.test(file.name)) {
    throw new FileError("Kies een pdf of een foto.");
  }
  const blob = await shrinkPhoto(file);
  if (blob.size > MAX_FILE) throw new FileError("Deze foto is ook verkleind nog groter dan 10 MB.");
  return { data: await toBase64(blob), type: "jpg", size: blob.size };
}
