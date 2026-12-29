import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { toDestination } from "@/lib/supabase";
import type { Destination } from "@/lib/db/schema";
import { regionKey } from "@/constants/regions";
import { DESTINATION_COORDS, SIGUNGU_CENTERS, type LatLng } from "@/constants/coordinates";

/** uuid 형식이 아닌 id는 DB 조회 없이 미존재로 처리 (Postgres 22P02 에러 회피) */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getServerClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("[server/destinations] NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY 미설정");
  }
  // 서버에는 로그인 세션이 없으므로 저장·갱신을 끈 읽기 전용 anon 클라이언트
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** 전체 여행지 (최신순). 조회 실패는 throw */
export const getAllDestinations = cache(async (): Promise<Destination[]> => {
  const { data, error } = await getServerClient()
    .from("destinations")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`[목록 조회 실패] ${error.message}`);
  return (data ?? []).map(toDestination);
});

/**
 * 단일 여행지. 없으면 null, 조회 실패는 throw.
 * 일시 장애를 404로 응답하면 검색엔진이 페이지를 색인에서 지울 수 있어 둘을 구분한다.
 */
export const getDestinationById = cache(async (id: string): Promise<Destination | null> => {
  if (!UUID_RE.test(id)) return null;
  const { data, error } = await getServerClient()
    .from("destinations")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`[여행지 조회 실패] ${error.message}`);
  return data ? toDestination(data as Record<string, unknown>) : null;
});

/** '근처'로 볼 최대 직선거리 */
const NEARBY_KM = 30;

export type RelatedDestination = Destination & {
  /** 직선거리(km). 정확한 좌표가 없어 어림한 경우 null (화면에 숫자를 보여주지 않음) */
  distanceKm: number | null;
};

export interface RelatedResult {
  items: RelatedDestination[];
  /** false = 근처에 추천할 곳이 없어 점수 높은 곳으로 대신함 */
  nearby: boolean;
}

function locate(d: Destination): { at: LatLng; exact: boolean } | null {
  const exact = DESTINATION_COORDS[d.id];
  if (exact) return { at: exact, exact: true };
  const center = SIGUNGU_CENTERS[`${regionKey(d.sido)} ${d.sigungu.trim()}`];
  return center ? { at: center, exact: false } : null;
}

function distanceKm([lat1, lng1]: LatLng, [lat2, lng2]: LatLng): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * 관련 여행지 (3점 이상, 최대 limit곳)
 * - 직선거리 30km 안에서 가까운 순
 * - 한 곳도 없으면 4점 이상 중 가까운 2곳 (화면 제목에서 '근처'를 뺀다)
 */
export async function getRelatedDestinations(d: Destination, limit = 3): Promise<RelatedResult> {
  const here = locate(d);
  if (!here) return { items: [], nearby: false };
  const candidates = (await getAllDestinations())
    .filter((o) => o.id !== d.id && o.rating >= 3)
    .flatMap((o) => {
      const there = locate(o);
      if (!there) return [];
      return [{ o, km: distanceKm(here.at, there.at), exact: here.exact && there.exact }];
    })
    .sort((a, b) => a.km - b.km);
  const near = candidates.filter((c) => c.km <= NEARBY_KM).slice(0, limit);
  const picked = near.length > 0 ? near : candidates.filter((c) => c.o.rating >= 4).slice(0, 2);
  return {
    items: picked.map(({ o, km, exact }) => ({ ...o, distanceKm: exact ? km : null })),
    nearby: near.length > 0,
  };
}
