import { downloadCsvBlob } from "./downloadCsv";

export const downloadStatsCardImage = ({ title, subtitle, lines, filename }) => {
  const width = 720;
  const height = 960;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#0b0714");
  gradient.addColorStop(1, "#1a0f2e");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = "#f97316";
  ctx.font = "600 22px system-ui, sans-serif";
  ctx.fillText(subtitle, 48, 90);

  ctx.fillStyle = "#ffffff";
  ctx.font = "600 44px system-ui, sans-serif";
  ctx.fillText(title, 48, 150);

  let y = 240;
  lines.forEach(({ label, value }) => {
    ctx.fillStyle = "#9ca3af";
    ctx.font = "400 18px system-ui, sans-serif";
    ctx.fillText(label, 48, y);

    ctx.fillStyle = "#ffffff";
    ctx.font = "600 32px system-ui, sans-serif";
    ctx.fillText(String(value), 48, y + 38);

    y += 96;
  });

  ctx.fillStyle = "#6b7280";
  ctx.font = "400 16px system-ui, sans-serif";
  ctx.fillText("MovieTix Wrapped", 48, height - 40);

  canvas.toBlob((blob) => {
    if (blob) downloadCsvBlob(blob, filename);
  }, "image/png");
};

const loadImageSafely = (url, { crossOrigin } = {}) =>
  new Promise((resolve) => {
    if (!url) {
      resolve(null);
      return;
    }
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });

const loadSelfieSafely = (selfieFile) => {
  if (!selfieFile) return Promise.resolve(null);
  const objectUrl = URL.createObjectURL(selfieFile);
  return loadImageSafely(objectUrl).finally(() => URL.revokeObjectURL(objectUrl));
};

const drawImageCover = (ctx, img, x, y, w, h) => {
  const imgRatio = img.width / img.height;
  const rectRatio = w / h;
  let sx, sy, sw, sh;
  if (imgRatio > rectRatio) {
    sh = img.height;
    sw = sh * rectRatio;
    sx = (img.width - sw) / 2;
    sy = 0;
  } else {
    sw = img.width;
    sh = sw / rectRatio;
    sx = 0;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
};

export const generatePhotoFrameImage = async ({
  movieTitle, theaterName, showtime, posterUrl, selfieFile,
}) => {
  const width = 720;
  const height = 960;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#0b0714");
  gradient.addColorStop(1, "#1a0f2e");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  const imageAreaX = 40;
  const imageAreaY = 40;
  const imageAreaW = width - 80;
  const imageAreaH = height * 0.6 - 40;

  let selfieImg = null;
  let posterImg = null;
  try {
    selfieImg = await loadSelfieSafely(selfieFile);
  } catch {
    selfieImg = null;
  }
  if (!selfieImg) {
    try {
      posterImg = await loadImageSafely(posterUrl, { crossOrigin: "anonymous" });
    } catch {
      posterImg = null;
    }
  }

  const featureImg = selfieImg || posterImg;
  let hasDrawnImage = false;
  if (featureImg) {
    try {
      drawImageCover(ctx, featureImg, imageAreaX, imageAreaY, imageAreaW, imageAreaH);
      ctx.getImageData(imageAreaX, imageAreaY, 1, 1);
      hasDrawnImage = true;
    } catch {
      // Tainted canvas (non-permissive CORS) or a decode/draw failure —
      // fall through to the default-graphic panel below instead of aborting.
    }
  }

  if (!hasDrawnImage) {
    const panelGradient = ctx.createLinearGradient(imageAreaX, imageAreaY, imageAreaX, imageAreaY + imageAreaH);
    panelGradient.addColorStop(0, "#2a1b4a");
    panelGradient.addColorStop(1, "#1a0f2e");
    ctx.fillStyle = panelGradient;
    ctx.fillRect(imageAreaX, imageAreaY, imageAreaW, imageAreaH);

    ctx.fillStyle = "#f97316";
    ctx.font = "80px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("🎬", imageAreaX + imageAreaW / 2, imageAreaY + imageAreaH / 2 + 28);
    ctx.textAlign = "left";
  }

  let textY = imageAreaY + imageAreaH + 70;
  ctx.fillStyle = "#ffffff";
  ctx.font = "600 36px system-ui, sans-serif";
  ctx.fillText(movieTitle || "A movie worth remembering", 48, textY);

  textY += 48;
  ctx.fillStyle = "#f97316";
  ctx.font = "500 22px system-ui, sans-serif";
  ctx.fillText(theaterName || "", 48, textY);

  textY += 36;
  ctx.fillStyle = "#9ca3af";
  ctx.font = "400 18px system-ui, sans-serif";
  ctx.fillText(showtime || "", 48, textY);

  ctx.fillStyle = "#6b7280";
  ctx.font = "400 16px system-ui, sans-serif";
  ctx.fillText("MovieTix", 48, height - 40);

  ctx.strokeStyle = "#f97316";
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, width - 24, height - 24);

  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve({ canvas, blob }), "image/png");
    } catch {
      resolve({ canvas, blob: null });
    }
  });
};
