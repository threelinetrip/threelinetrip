/**
 * 인스타그램 게시물 표지(1080×1350, 4:5) 그리기
 * 브라우저 canvas 위에서 그리므로 서버 비용이 들지 않는다.
 *
 * 구성: 대표 사진(꽉 채움) + 아래쪽 어두운 그라데이션
 *       장소명 / 핀 + 시·도 시·군 / 가는 구분선 / 별 5개 | N점 한 단어 평가 / 작은 사이트 표시
 */

import { getRatingLabel } from "@/constants/rating";

export const COVER_WIDTH = 1080;
export const COVER_HEIGHT = 1350;

const PAD_X = 72;
const ACCENT = "#F2A93B"; // 사이트 브랜드 노랑(별점 색)

export interface CoverData {
  title: string;
  sido: string;
  sigungu: string;
  rating: number;
}

export interface CoverFraming {
  /** 사진에서 보여줄 중심 위치 (0 = 왼쪽/위, 1 = 오른쪽/아래) */
  focusX: number;
  focusY: number;
  /** 확대 배율 (1 = 화면을 딱 채우는 크기) */
  zoom: number;
}

export const DEFAULT_FRAMING: CoverFraming = { focusX: 0.5, focusY: 0.5, zoom: 1 };

/** 사진의 어느 부분을 잘라 쓸지 계산 (object-fit: cover + 중심 위치 + 확대) */
export function getCropRect(imgW: number, imgH: number, framing: CoverFraming) {
  const coverScale = Math.max(COVER_WIDTH / imgW, COVER_HEIGHT / imgH) * Math.max(1, framing.zoom);
  const sw = COVER_WIDTH / coverScale;
  const sh = COVER_HEIGHT / coverScale;
  const sx = (imgW - sw) * clamp01(framing.focusX);
  const sy = (imgH - sh) * clamp01(framing.focusY);
  return { sx, sy, sw, sh, scale: coverScale };
}

function clamp01(v: number) {
  return Math.min(1, Math.max(0, v));
}

/** 점수 표시: 3 → "3", 3.5 → "3.5" */
function formatScore(rating: number) {
  return Number.isInteger(rating) ? String(rating) : rating.toFixed(1);
}

/** 별 모양 경로 (중심 cx, cy / 바깥 반지름 r) */
function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  const inner = r * 0.48;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/** 위치 핀 아이콘 (윗부분 원 + 아래 뾰족) */
function drawPin(ctx: CanvasRenderingContext2D, cx: number, cy: number, h: number, color: string) {
  const r = h * 0.36;
  const top = cy - h / 2 + r;
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, top, r, Math.PI * 0.82, Math.PI * 0.18, false);
  ctx.lineTo(cx, cy + h / 2);
  ctx.closePath();
  ctx.fill();
  // 가운데 구멍
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.arc(cx, top, r * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 장소명이 한 줄에 들어가도록 글자 크기를 줄이고, 그래도 넘치면 두 줄로 나눈다 */
function fitTitle(ctx: CanvasRenderingContext2D, title: string, font: (size: number) => string, maxWidth: number) {
  const MAX = 116;
  const MIN = 84;
  for (let size = MAX; size >= MIN; size -= 4) {
    ctx.font = font(size);
    if (ctx.measureText(title).width <= maxWidth) return { size, lines: [title] };
  }
  // 두 줄: 띄어쓰기 기준으로 가장 균형 잡힌 지점에서 나눈다 (띄어쓰기가 없으면 글자 수 절반)
  const words = title.split(/\s+/).filter(Boolean);
  let lines: string[];
  if (words.length > 1) {
    let best = [title];
    let bestDiff = Infinity;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(" ");
      const b = words.slice(i).join(" ");
      const diff = Math.abs(a.length - b.length);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = [a, b];
      }
    }
    lines = best;
  } else {
    const half = Math.ceil(title.length / 2);
    lines = [title.slice(0, half), title.slice(half)];
  }
  for (let size = 100; size >= 64; size -= 4) {
    ctx.font = font(size);
    if (lines.every((l) => ctx.measureText(l).width <= maxWidth)) return { size, lines };
  }
  return { size: 64, lines };
}

/**
 * 표지 그리기. canvas 크기는 1080×1350 으로 맞춰서 넘겨야 한다.
 * fontFamily: 미리 불러온 한글 폰트 이름 (CSS font-family 문자열). 굵기마다 이름이 다르면 함수로 넘긴다
 */
export function drawCover(
  canvas: HTMLCanvasElement,
  img: CanvasImageSource & { width: number; height: number },
  data: CoverData,
  framing: CoverFraming,
  fontFamily: string | ((weight: 500 | 700 | 900) => string),
  options: { showBrand?: boolean } = {}
) {
  const { showBrand = true } = options;
  const font = (weight: 500 | 700 | 900, size: number) =>
    `${weight} ${size}px ${typeof fontFamily === "string" ? fontFamily : fontFamily(weight)}`;
  canvas.width = COVER_WIDTH;
  canvas.height = COVER_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = COVER_WIDTH;
  const H = COVER_HEIGHT;

  // 1) 사진
  ctx.fillStyle = "#111";
  ctx.fillRect(0, 0, W, H);
  const { sx, sy, sw, sh } = getCropRect(img.width, img.height, framing);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);

  // 2) 장소명 크기를 먼저 정해 글자 영역 높이를 안다
  const title = data.title.trim();
  const { size: titleSize, lines: titleLines } = fitTitle(ctx, title, (size) => font(900, size), W - PAD_X * 2);
  const titleLineGap = Math.round(titleSize * 1.12);

  // 아래에서 위로 배치
  const starsY = 1232; // 별점 줄 가운데
  const ruleY = 1180; // 가는 구분선
  const locY = 1132; // 지역 줄 가운데
  const titleBaseline = 1068; // 장소명 마지막 줄 기준선
  const titleTop = titleBaseline - titleSize * 0.86 - titleLineGap * (titleLines.length - 1);

  // 3) 아래쪽 그라데이션: 글자 시작점 위부터 서서히 어두워지고, 글자 영역은 충분히 어둡게
  const fadeStart = Math.max(0, titleTop - 260);
  const solidFrom = titleTop + 60;
  const g = ctx.createLinearGradient(0, fadeStart, 0, H);
  const span = H - fadeStart;
  const at = (y: number) => Math.min(1, Math.max(0, (y - fadeStart) / span));
  g.addColorStop(0, "rgba(10,10,12,0)");
  g.addColorStop(at(fadeStart + (solidFrom - fadeStart) * 0.35), "rgba(10,10,12,0.18)");
  g.addColorStop(at(fadeStart + (solidFrom - fadeStart) * 0.7), "rgba(10,10,12,0.5)");
  g.addColorStop(at(solidFrom), "rgba(10,10,12,0.78)");
  g.addColorStop(at(ruleY), "rgba(10,10,12,0.88)");
  g.addColorStop(1, "rgba(10,10,12,0.94)");
  ctx.fillStyle = g;
  ctx.fillRect(0, fadeStart, W, H - fadeStart);

  // 글자 그림자: 밝은 사진이 비쳐도 글자 가장자리가 묻히지 않게
  const shadowOn = () => {
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 2;
  };
  const shadowOff = () => {
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  };

  // 4) 장소명
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = "#FFFFFF";
  ctx.font = font(900, titleSize);
  shadowOn();
  titleLines.forEach((line, i) => {
    const y = titleBaseline - titleLineGap * (titleLines.length - 1 - i);
    ctx.fillText(line, PAD_X - titleSize * 0.04, y);
  });

  // 5) 핀 + 시·도 시·군
  const region = [data.sido, data.sigungu].map((s) => s.trim()).filter(Boolean).join(" ");
  drawPin(ctx, PAD_X + 12, locY, 34, "#FFFFFF");
  ctx.font = font(500, 36);
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.fillText(region, PAD_X + 40, locY + 2);
  shadowOff();

  // 6) 가는 구분선
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.fillRect(PAD_X, ruleY, W - PAD_X * 2, 2);

  // 7) 별 5개 (채운 별 = 노랑, 빈 별 = 흐린 흰색, 0.5점 단위 지원)
  const starR = 25;
  const starGap = 66;
  const rating = Math.max(0, Math.min(5, data.rating));
  for (let i = 0; i < 5; i++) {
    const cx = PAD_X + starR + i * starGap;
    starPath(ctx, cx, starsY, starR);
    ctx.fillStyle = "rgba(255,255,255,0.32)";
    ctx.fill();
    const fill = Math.min(1, Math.max(0, rating - i));
    if (fill > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx - starR, starsY - starR, starR * 2 * fill, starR * 2);
      ctx.clip();
      starPath(ctx, cx, starsY, starR);
      ctx.fillStyle = ACCENT;
      ctx.fill();
      ctx.restore();
    }
  }

  // 8) 세로 구분선 + N점 + 한 단어 평가
  let x = PAD_X + starR * 2 + starGap * 4 + 36;
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.fillRect(x, starsY - 26, 2, 52);
  x += 36;

  ctx.textBaseline = "middle";
  ctx.font = font(700, 58);
  ctx.fillStyle = ACCENT;
  const score = `${formatScore(rating)}점`;
  ctx.fillText(score, x, starsY + 2);
  x += ctx.measureText(score).width + 24;

  const label = getRatingLabel(rating);
  if (label) {
    ctx.font = font(500, 36);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(label, x, starsY + 4);
  }

  // 9) 사이트 표시 (작고 흐리게)
  if (showBrand) {
    ctx.font = font(500, 24);
    ctx.textAlign = "right";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.fillText("세줄여행 thlt.kr", W - PAD_X, H - 40);
    ctx.textAlign = "left";
  }
}

/** canvas → JPEG 파일 */
export function canvasToJpegFile(canvas: HTMLCanvasElement, fileName: string, quality = 0.92): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new Error("이미지를 만들지 못했어요."));
        resolve(new File([blob], fileName, { type: "image/jpeg" }));
      },
      "image/jpeg",
      quality
    );
  });
}

/** 주소의 사진을 canvas 에서 쓸 수 있게 불러온다 (다른 도메인 사진이라 crossOrigin 필요) */
export function loadCorsImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("사진을 불러오지 못했어요."));
    // 사이트에서 crossOrigin 없이 먼저 받아 둔 캐시와 섞이지 않도록 주소를 살짝 바꾼다
    img.src = url + (url.includes("?") ? "&" : "?") + "cover=1";
  });
}

/** 다른 사진들도 인스타에 같이 올릴 수 있게 JPEG 로 바꾼다 (webp 는 인스타가 못 받는 경우가 있음) */
export async function imageUrlToJpegFile(url: string, fileName: string, maxSide = 1440): Promise<File> {
  const img = await loadCorsImage(url);
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("이미지를 만들지 못했어요.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvasToJpegFile(canvas, fileName, 0.9);
}
