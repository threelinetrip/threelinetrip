import path from "path";
import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas";
import { ALL_FORMATS, BufferSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output } from "mediabunny";
import { COVER_HEIGHT, COVER_WIDTH, DEFAULT_FRAMING, drawCover, getCropRect } from "@/lib/insta-cover";
import type { SnsCover, SnsPlatform } from "@/lib/sns";

/**
 * Buffer 가 가져갈 사진·영상 만들기. 저장하지 않고 요청이 올 때마다 만든다.
 * - 사진: 사이트의 WebP → JPEG (인스타는 JPEG 만 받음)
 * - 표지: 관리자 화면 미리보기와 같은 drawCover 로 그린다
 * - 영상: 화질은 그대로 두고 파일 순서만 바꾼다 (재생 정보가 파일 앞에 있어야 받음)
 */

const WEIGHTS = [500, 700, 900] as const;
let fontsReady = false;

function registerFonts() {
  if (fontsReady) return;
  for (const w of WEIGHTS) {
    for (const part of ["korean", "latin"]) {
      const file = path.join(process.cwd(), "assets/fonts", `noto-sans-kr-${part}-${w}-normal.woff2`);
      // 굵기마다 이름을 따로 둔다: 한 이름에 여러 굵기를 넣으면 이 라이브러리가 굵기를 구분하지 못한다
      if (!GlobalFonts.registerFromPath(file, `Cover-${part}-${w}`)) throw new Error(`폰트 없음: ${file}`);
    }
  }
  fontsReady = true;
}

async function download(url: string): Promise<Buffer> {
  const allowed = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).host;
  if (new URL(url).host !== allowed) throw new Error("사이트에 올린 파일만 쓸 수 있어요.");
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`파일을 불러오지 못했어요 (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

export async function makeCoverJpeg(url: string, cover: SnsCover): Promise<Buffer> {
  registerFonts();
  const img = await loadImage(await download(url));
  const canvas = createCanvas(COVER_WIDTH, COVER_HEIGHT);
  drawCover(
    canvas as unknown as HTMLCanvasElement,
    img as unknown as HTMLImageElement,
    cover,
    cover.framing ?? DEFAULT_FRAMING,
    (w) => `"Cover-latin-${w}", "Cover-korean-${w}"`
  );
  return canvas.encode("jpeg", 92);
}

export async function makePhotoJpeg(url: string, platform: SnsPlatform): Promise<Buffer> {
  const img = await loadImage(await download(url));
  if (platform === "instagram") {
    // 인스타는 모든 사진을 첫 장(표지 4:5) 비율로 자른다. 미리보기와 같게 여기서 가운데를 잘라 보낸다
    const { sx, sy, sw, sh } = getCropRect(img.width, img.height, DEFAULT_FRAMING);
    const canvas = createCanvas(COVER_WIDTH, COVER_HEIGHT);
    canvas.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, COVER_WIDTH, COVER_HEIGHT);
    return canvas.encode("jpeg", 90);
  }
  const scale = Math.min(1, 1440 / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  const canvas = createCanvas(w, h);
  canvas.getContext("2d").drawImage(img, 0, 0, w, h);
  return canvas.encode("jpeg", 90);
}

export async function makeVideoMp4(url: string): Promise<Uint8Array<ArrayBuffer>> {
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(await download(url)) });
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const conversion = await Conversion.init({ input, output });
  if (!conversion.isValid) throw new Error("영상 형식을 바꾸지 못했어요.");
  await conversion.execute();
  return new Uint8Array(target.buffer!);
}
