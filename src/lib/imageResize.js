// ============================================================
// Kép kicsinyítése feltöltés előtt (böngészőben)
// src/lib/imageResize.js
//
// A telefonos fotók 3–8 MB-osak; a vásznon (canvas) újrarajzolva
// legfeljebb 1600 px-es JPEG-et készítünk. Mellékhatásként a
// fájlból kikerülnek a metaadatok (EXIF, köztük a GPS-helyadat is).
// ============================================================

export const MAX_SIDE = 1600;
export const QUALITY = 0.82;

export async function resizeImage(file, { maxSide = MAX_SIDE, quality = QUALITY } = {}) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(`„${file.name}”: ezt a képformátumot a böngésző nem tudja feldolgozni. Mentsd el JPEG-ként, és próbáld újra.`);
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; // az átlátszó PNG ne legyen fekete
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  const blob = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", quality));
  if (!blob) throw new Error(`„${file.name}”: a képet nem sikerült feldolgozni.`);
  return blob;
}
