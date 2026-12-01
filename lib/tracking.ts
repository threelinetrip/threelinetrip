/**
 * 조회·공유 기록 분류 규칙
 * 모든 방문은 기록하고, 아래에 해당하면 표시만 붙인다 (관리자 집계에서는 제외).
 *
 * 1. 운영자 기기 제외
 *    - 관리자로 한 번이라도 로그인한 기기(브라우저)는 로그아웃 후에도 계속 제외
 *    - 로그인하지 않는 기기(예: 휴대폰)는 주소 뒤에 ?notrack=1 을 붙여 한 번 열면 제외
 *      (다시 집계하려면 ?notrack=0)
 * 2. 로봇 제외
 *    - 검색엔진 크롤러, 미리보기 봇, 자동화 브라우저 등
 * 3. 단기간 반복 제외
 *    - 같은 기기에서 같은 페이지를 REPEAT_WINDOW_MS 안에 다시 열면 기록하지 않음
 *      (새 탭·새 창을 열어도 적용)
 */

const EXCLUDE_KEY = "thlt:exclude-tracking";
const RECENT_KEY = "thlt:recent-events";

/** 같은 페이지 반복 조회를 무시하는 시간 (30분) */
export const REPEAT_WINDOW_MS = 30 * 60 * 1000;

const BOT_UA_PATTERN =
  /bot|crawl|spider|slurp|scrap|fetch|preview|headless|inspectiontool|read-aloud|lighthouse|pagespeed|webindexer|yeti|daumoa|dataprovider|facebookexternalhit|meta-external|python|curl|wget|axios|node-fetch|go-http|java\/|phantom|puppeteer|playwright|selenium|nexus 5x build\/mmb29p/i;

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 이 기기를 집계 대상에서 영구 제외 */
export function markDeviceExcluded(): void {
  safeLocalStorage()?.setItem(EXCLUDE_KEY, "1");
}

/** 이 기기의 집계 제외 해제 */
export function unmarkDeviceExcluded(): void {
  safeLocalStorage()?.removeItem(EXCLUDE_KEY);
}

/** 이 기기가 집계 제외 상태인지 */
export function isDeviceExcluded(): boolean {
  return safeLocalStorage()?.getItem(EXCLUDE_KEY) === "1";
}

/** 주소의 ?notrack=1 / ?notrack=0 을 반영 */
export function applyNoTrackParam(): void {
  if (typeof window === "undefined") return;
  const value = new URLSearchParams(window.location.search).get("notrack");
  if (value === "1") markDeviceExcluded();
  else if (value === "0") unmarkDeviceExcluded();
}

/**
 * 앱 내장 브라우저로 열린 경우 그 앱을 출처로 판별
 * (인스타·카톡 등은 링크를 자기 내장 브라우저로 열고, 브라우저 정보에 앱 이름을 남긴다)
 */
const IN_APP_SOURCES: { pattern: RegExp; source: string; medium: string }[] = [
  { pattern: /Instagram/i, source: "instagram", medium: "social" },
  { pattern: /Barcelona/i, source: "threads", medium: "social" },
  { pattern: /FBAN|FBAV|FB_IAB/i, source: "facebook", medium: "social" },
  { pattern: /KAKAOTALK/i, source: "kakaotalk", medium: "messenger" },
  { pattern: /NAVER\(inapp/i, source: "naver_app", medium: "app" },
  { pattern: /DaumApps/i, source: "daum_app", medium: "app" },
  { pattern: /Line\//, source: "line", medium: "messenger" },
];

export function detectInAppSource(): { source: string; medium: string } | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent || "";
  const hit = IN_APP_SOURCES.find((s) => s.pattern.test(ua));
  return hit ? { source: hit.source, medium: hit.medium } : null;
}

/**
 * 유입 출처: 주소의 ?utm_source 가 있으면 그 값, 없으면 앱 내장 브라우저 판별 결과
 */
export function getUtmSource(): string {
  if (typeof window === "undefined") return "";
  const fromUrl = new URLSearchParams(window.location.search).get("utm_source");
  if (fromUrl) return fromUrl.slice(0, 100);
  return detectInAppSource()?.source ?? "";
}

/**
 * GA 에 넘길 출처 설정: 주소에 utm 이 없고 앱 내장 브라우저로 열렸을 때만 반환
 * (화면의 실제 주소는 바꾸지 않음)
 */
export function getInAppCampaign(): { campaign_source: string; campaign_medium: string } | null {
  if (typeof window === "undefined") return null;
  if (new URLSearchParams(window.location.search).has("utm_source")) return null;
  const inApp = detectInAppSource();
  return inApp ? { campaign_source: inApp.source, campaign_medium: inApp.medium } : null;
}

/** 로봇·자동화 브라우저인지 */
export function isLikelyBot(): boolean {
  if (typeof navigator === "undefined") return true;
  if (navigator.webdriver) return true;
  const ua = navigator.userAgent || "";
  if (!ua) return true;
  return BOT_UA_PATTERN.test(ua);
}

/**
 * 같은 기기에서 같은 이벤트가 최근에 기록됐는지 확인하고,
 * 기록되지 않았다면 지금 시각으로 남긴다.
 * @returns true 면 반복이므로 기록하지 않아야 함
 */
export function isRecentRepeat(eventKey: string): boolean {
  const storage = safeLocalStorage();
  if (!storage) return false;

  const now = Date.now();
  let recent: Record<string, number> = {};
  try {
    recent = JSON.parse(storage.getItem(RECENT_KEY) || "{}");
  } catch {
    recent = {};
  }

  // 오래된 항목 정리
  for (const key of Object.keys(recent)) {
    if (now - recent[key] > REPEAT_WINDOW_MS) delete recent[key];
  }

  const repeated = recent[eventKey] !== undefined;
  if (!repeated) recent[eventKey] = now;

  try {
    storage.setItem(RECENT_KEY, JSON.stringify(recent));
  } catch {
    // 저장 실패는 무시
  }
  return repeated;
}
