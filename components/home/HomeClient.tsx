"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  Search, MapPin, Star, ArrowDownAZ, RotateCcw, ChevronDown, Check,
} from "lucide-react";
import { REGIONS, getSigunguBySido, matchesSidoFilter, shortSido } from "@/constants/regions";
import { TAGS_VISIBLE } from "@/constants/feature-flags";
import { insertViewLog } from "@/lib/supabase";
import {
  parseFiltersFromUrl,
  syncFiltersToUrl,
  saveMainScroll,
  saveMainReturnUrl,
  consumeMainScroll,
  restoreMainScroll,
  type MainPageFilters,
} from "@/lib/main-page-state";
import { getRatingLabel } from "@/constants/rating";
import { thumbUrlFor } from "@/lib/media";
import TagChip, { getColors } from "@/components/TagChip";
import type { Destination, Tag } from "@/lib/db/schema";
import { tagStringLabel, tagColorFromUnknown, hangulIncludes } from "@/lib/tag-utils";

// ─────────────────────────────────────────────
// 별점 표시
// ─────────────────────────────────────────────
function StarRating({ rating }: { rating: number }) {
  const full = Math.floor(rating);
  return (
    <div className="flex items-center gap-px shrink-0">
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${
            i <= full ? "fill-amber-400 text-amber-400" : "fill-slate-200 text-slate-200"
          }`}
        />
      ))}
      <span className="ml-1 text-xs font-medium text-slate-600">{rating}</span>
    </div>
  );
}

// ─────────────────────────────────────────────
// 여행지 카드
// ─────────────────────────────────────────────
function DestinationCard({
  item,
  filters,
}: {
  item: Destination;
  filters: MainPageFilters;
}) {
  const original = item.imageUrls?.[0];
  // 목록에는 작은 사진(약 70KB)을 쓰고, 아직 없으면 원본으로 대신 보여준다
  const [thumb, setThumb] = useState(original ? thumbUrlFor(original) : undefined);
  // '세 줄 여행'의 첫 줄(결론)을 카드에 미리 보여준다
  const firstLine = (item.summary ?? "").split("\n").map((l) => l.trim()).find(Boolean);
  const handleNavigate = () => {
    saveMainScroll();
    saveMainReturnUrl(filters);
  };
  return (
    <Link
      href={`/destination/${item.id}`}
      className="block group"
      onClick={handleNavigate}
    >
      <article className="flex flex-col h-full bg-white rounded-xl overflow-hidden border border-slate-100
                          hover:border-slate-200 hover:shadow-md hover:-translate-y-0.5
                          transition-all duration-200 ease-out">
        <div className="relative aspect-[4/3] shrink-0 bg-slate-100">
          {thumb ? (
            <Image
              src={thumb} alt={item.title} fill
              className="object-cover"
              onError={() => { if (original && thumb !== original) setThumb(original); }}
              sizes="(max-width: 1024px) 50vw, 33vw"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-slate-400 text-xs">
              이미지 없음
            </div>
          )}
        </div>
        <div className="flex flex-col justify-between flex-1 p-3 sm:p-4">
          <div className="mb-2">
            <h2 className="font-semibold text-sm sm:text-base text-slate-900 line-clamp-1 leading-snug">
              {item.title}
            </h2>
            {firstLine && (
              <p className="mt-1 text-xs sm:text-sm text-slate-600 line-clamp-2 leading-relaxed">
                {firstLine}
              </p>
            )}
          </div>
          <div className="flex items-center justify-between gap-1 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-1 text-slate-500 text-xs min-w-0">
              <MapPin className="w-3 h-3 shrink-0" />
              <span className="truncate">{shortSido(item.sido)} {item.sigungu}</span>
            </div>
            <StarRating rating={item.rating} />
          </div>
        </div>
      </article>
    </Link>
  );
}

// ─────────────────────────────────────────────
// 노션 스타일 태그 드롭다운
// ─────────────────────────────────────────────
function TagFilterDropdown({
  value,
  onChange,
  tags,
  fullWidth = false,
}: {
  value: string;
  onChange: (tag: string) => void;
  tags: Tag[];
  fullWidth?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // 바깥 클릭 닫기
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const close = useCallback(() => setOpen(false), []);

  // 현재 선택된 태그 객체 (색상 표시용)
  const selectedTag = tags.find((t) => t.name === value);

  return (
    <div ref={ref} className={`relative ${fullWidth ? "w-full" : "shrink-0"}`}>
      {/* 트리거 버튼 */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`h-9 flex items-center gap-1.5 px-2.5 text-sm border rounded-lg bg-gray-50
                    focus:outline-none focus:ring-2 focus:ring-slate-200 transition-colors
                    ${fullWidth ? "w-full" : "min-w-[90px]"}
                    ${open
                      ? "border-slate-300 bg-white"
                      : "border-slate-100 hover:border-slate-300 text-slate-700"
                    }`}
      >
        <span className="flex-1 text-left truncate">
          {value && selectedTag
            ? <TagChip tag={selectedTag.name} color={selectedTag.color || undefined} size="sm" />
            : <span className="text-slate-500">전체 태그</span>
          }
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {/* 드롭다운 패널 */}
      {open && (
        <div className="absolute z-50 top-full mt-1 left-0 min-w-full w-max max-w-[240px]
                        bg-white border border-slate-200 rounded-xl shadow-xl py-1.5
                        max-h-60 overflow-y-auto">
          {/* 전체 태그 (해제) */}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { onChange(""); close(); }}
            className="w-full flex items-center justify-between px-3 py-1.5 text-sm
                       text-slate-500 hover:bg-slate-50 rounded-lg mx-auto"
          >
            <span>전체 태그</span>
            {!value && <Check className="w-3.5 h-3.5 text-slate-400" />}
          </button>

          {/* 구분선 */}
          {tags.length > 0 && <hr className="my-1 border-slate-100" />}

          {/* 태그 목록 — 관리자 지정 색상 or 해시 색상 */}
          {tags.map((tag) => {
            const { bg, fg } = getColors(tag.name, tag.color || undefined);
            const isSelected = tag.name === value;
            return (
              <button
                key={tag.name}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { onChange(tag.name); close(); }}
                className="w-full flex items-center justify-between gap-2 px-3 py-1.5
                           hover:bg-slate-50 rounded-lg transition-colors"
              >
                <span
                  className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-medium"
                  style={{ backgroundColor: bg, color: fg }}
                >
                  {tag.name}
                </span>
                {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-slate-400" />}
              </button>
            );
          })}

          {tags.length === 0 && (
            <p className="px-3 py-2 text-xs text-slate-400">등록된 태그가 없습니다</p>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// 공용 스타일
// ─────────────────────────────────────────────
const selectCls =
  "h-9 px-2.5 text-sm border border-slate-100 rounded-lg bg-gray-50 " +
  "focus:outline-none focus:ring-2 focus:ring-slate-200 " +
  "text-slate-700 cursor-pointer " +
  "disabled:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400";

function SearchBox({
  value,
  onChange,
  extraCls = "",
}: {
  value: string;
  onChange: (value: string) => void;
  extraCls?: string;
}) {
  return (
    <div className={`relative flex-1 min-w-0 ${extraCls}`}>
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
      <input
        type="search"
        placeholder="제목 검색"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full pl-9 pr-3 text-sm border border-slate-100 rounded-lg bg-white
                   focus:outline-none focus:ring-2 focus:ring-slate-200 focus:border-slate-300
                   placeholder:text-slate-400"
      />
    </div>
  );
}

function SortBtn({
  active,
  onToggle,
}: {
  active: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={active ? "가나다순 해제" : "가나다순 정렬"}
      className={`h-9 w-9 flex items-center justify-center rounded-lg border shrink-0 transition-colors ${
        active
          ? "bg-brand border-brand text-white"
          : "bg-gray-50 border-slate-100 text-slate-500 hover:border-slate-300"
      }`}
    >
      <ArrowDownAZ className="w-4 h-4" />
    </button>
  );
}

function ResetBtn({
  hasFilter,
  onReset,
}: {
  hasFilter: boolean;
  onReset: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onReset}
      title="필터 초기화"
      className={`h-9 w-9 flex items-center justify-center rounded-lg border shrink-0 transition-colors ${
        hasFilter
          ? "bg-rose-50 border-rose-200 text-rose-500 hover:bg-rose-100"
          : "bg-gray-50 border-slate-100 text-slate-300 cursor-default"
      }`}
    >
      <RotateCcw className="w-3.5 h-3.5" />
    </button>
  );
}

function SidoSelect({
  value,
  onChange,
  fullW = false,
}: {
  value: string;
  onChange: (value: string) => void;
  fullW?: boolean;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`${selectCls} ${fullW ? "w-full" : "shrink-0"}`}
    >
      <option value="">전체 시/도</option>
      {REGIONS.map((r) => <option key={r.sido} value={r.sido}>{r.sido}</option>)}
    </select>
  );
}

function SigunguSelect({
  value,
  onChange,
  disabled,
  options,
  fullW = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  options: string[];
  fullW?: boolean;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      className={`${selectCls} ${fullW ? "w-full" : "shrink-0"}`}
    >
      <option value="">전체 시/군/구</option>
      {options.map((s) => <option key={s} value={s}>{s}</option>)}
    </select>
  );
}

// 점수 칩: 한 번 탭으로 고르고, 선택된 칩만 브랜드 색
function RatingChips({
  value,
  onChange,
}: {
  value: number | "";
  onChange: (value: number | "") => void;
}) {
  const options: { value: number | ""; label: string }[] = [
    { value: "", label: "전체" },
    ...[5, 4, 3, 2, 1].map((n) => ({ value: n, label: getRatingLabel(n) })),
  ];
  return (
    <div
      role="group"
      aria-label="점수로 거르기"
      className="flex gap-1.5 overflow-x-auto -mx-3 px-3 sm:mx-0 sm:px-0 [scrollbar-width:none]"
    >
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={`h-8 shrink-0 px-3.5 rounded-full text-sm whitespace-nowrap border transition-colors ${
              active
                ? "bg-brand border-brand text-white font-semibold"
                : "bg-white border-slate-200 text-slate-600 hover:border-slate-400"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// ─────────────────────────────────────────────
// 메인 페이지
// ─────────────────────────────────────────────
interface HomeClientProps {
  /** 서버에서 조회한 전체 여행지 (초기 HTML에 목록을 포함시키기 위해 서버에서 받는다) */
  destinations: Destination[];
}

export default function HomeClient({ destinations }: HomeClientProps) {
  const [search,       setSearch]       = useState("");
  const [sortByName,   setSortByName]   = useState(false);
  const [ratingFilter, setRatingFilter] = useState<number | "">("");
  const [sido,         setSido]         = useState("");
  const [sigungu,      setSigungu]      = useState("");
  const [tagFilter,    setTagFilter]    = useState("");
  const [filtersReady, setFiltersReady] = useState(false);
  const scrollRestored = useRef(false);

  const sigunguList = getSigunguBySido(sido);

  // URL → 필터 state 초기화
  useEffect(() => {
    const parsed = parseFiltersFromUrl(window.location.search);
    setSearch(parsed.search);
    setSido(parsed.sido);
    setSigungu(parsed.sigungu);
    setRatingFilter(parsed.ratingFilter);
    setTagFilter(parsed.tagFilter);
    setSortByName(parsed.sortByName);
    setFiltersReady(true);
  }, []);

  // 브라우저 기본 스크롤 복원 비활성화 (직접 제어)
  useEffect(() => {
    if ("scrollRestoration" in window.history) {
      const prev = window.history.scrollRestoration;
      window.history.scrollRestoration = "manual";
      return () => { window.history.scrollRestoration = prev; };
    }
  }, []);

  // 필터 state → URL 동기화
  useEffect(() => {
    if (!filtersReady) return;
    syncFiltersToUrl({
      search, sido, sigungu, ratingFilter, tagFilter, sortByName,
    } satisfies MainPageFilters);
  }, [filtersReady, search, sido, sigungu, ratingFilter, tagFilter, sortByName]);

  // 브라우저 뒤로/앞으로 시 URL → 필터 동기화
  useEffect(() => {
    const onPopState = () => {
      const parsed = parseFiltersFromUrl(window.location.search);
      setSearch(parsed.search);
      setSido(parsed.sido);
      setSigungu(parsed.sigungu);
      setRatingFilter(parsed.ratingFilter);
      setTagFilter(parsed.tagFilter);
      setSortByName(parsed.sortByName);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // 메인 조회 로그
  useEffect(() => {
    insertViewLog(null);
  }, []);

  // 전체 고유 태그 — Tag[] (이름 기준 중복 제거, 첫 발견 색상 사용)
  const allTags = useMemo<Tag[]>(() => {
    const map = new Map<string, string>(); // name → color
    destinations.forEach((d) =>
      (d.tags ?? []).forEach((t) => {
        const name = tagStringLabel(t);
        if (name && !map.has(name)) map.set(name, tagColorFromUnknown(t));
      })
    );
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, color]) => ({ name, color }));
  }, [destinations]);

  // 복합 필터 + 정렬
  const filteredAndSorted = useMemo(() => {
    let result = [...destinations];

    // 검색: 제목만 (한글 부분 음절 매칭 — "도"로 "동해"도 검색)
    if (search.trim()) {
      result = result.filter((d) => hangulIncludes(d.title, search));
    }

    if (sido)    result = result.filter((d) => matchesSidoFilter(d.sido, sido));
    if (sigungu) result = result.filter((d) => d.sigungu === sigungu);

    if (ratingFilter !== "") {
      result = result.filter((d) => d.rating === ratingFilter);
    }

    if (tagFilter) {
      result = result.filter((d) =>
        (d.tags ?? []).some((t) => tagStringLabel(t) === tagFilter)
      );
    }

    if (sortByName) {
      result.sort((a, b) => (a.title ?? "").localeCompare(b.title ?? ""));
    }

    return result;
  }, [destinations, search, sortByName, ratingFilter, sido, sigungu, tagFilter]);

  const handleSidoChange = (value: string) => { setSido(value); setSigungu(""); };

  const resetAll = () => {
    setSearch(""); setSortByName(false); setRatingFilter("");
    setSido(""); setSigungu(""); setTagFilter("");
    window.history.replaceState(null, "", "/");
  };

  // 뒤로가기·bfcache 복귀 시 스크롤 위치 복원
  useEffect(() => {
    if (!filtersReady || scrollRestored.current || destinations.length === 0) return;
    const y = consumeMainScroll();
    if (y === null) return;
    scrollRestored.current = true;
    restoreMainScroll(y);
  }, [filtersReady, destinations.length, filteredAndSorted.length]);

  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted || scrollRestored.current) return;
      const y = consumeMainScroll();
      if (y === null) return;
      scrollRestored.current = true;
      restoreMainScroll(y);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const currentFilters = useMemo<MainPageFilters>(
    () => ({ search, sido, sigungu, ratingFilter, tagFilter, sortByName }),
    [search, sido, sigungu, ratingFilter, tagFilter, sortByName]
  );

  const hasFilter =
    !!search || sortByName || ratingFilter !== "" || !!sido || !!sigungu || !!tagFilter;

  // ─────────────────────────────────────────────
  return (
    <main className="min-h-screen bg-white">

      {/* ── 필터 바 ── */}
      <div className="sticky top-14 z-40 bg-white/95 backdrop-blur-md border-b border-slate-100">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 py-2">

          {/* ────────────────────────────────────────
              모바일 전용 레이아웃 (sm 미만)
              3행 구조:
               1행: 검색 | 가나다순 | 초기화
               2행: 시/도 | 시/군/구
               3행: 점수  | 태그
          ──────────────────────────────────────── */}
          <div className="flex flex-col gap-1.5 sm:hidden">
            {/* 1행 */}
            <div className="flex items-center gap-1.5">
              <SearchBox value={search} onChange={setSearch} />
              <SortBtn active={sortByName} onToggle={() => setSortByName((v) => !v)} />
              <ResetBtn hasFilter={hasFilter} onReset={resetAll} />
            </div>
            {/* 2행 */}
            <div className="grid grid-cols-2 gap-1.5">
              <SidoSelect value={sido} onChange={handleSidoChange} fullW />
              <SigunguSelect
                value={sigungu}
                onChange={setSigungu}
                disabled={!sido}
                options={sigunguList}
                fullW
              />
            </div>
            {/* 3행: 점수 칩 */}
            <RatingChips value={ratingFilter} onChange={setRatingFilter} />
            {TAGS_VISIBLE && (
              <div className="grid grid-cols-2 gap-1.5">
                <TagFilterDropdown
                  value={tagFilter}
                  onChange={setTagFilter}
                  tags={allTags}
                  fullWidth
                />
              </div>
            )}
          </div>

          {/* ────────────────────────────────────────
              PC 전용 레이아웃 (sm 이상) — 단일 행
              [좌] 검색 · ↕ · ⟳   [우] 시/도 · 시/군/구 · 점수 · 태그
          ──────────────────────────────────────── */}
          <div className="hidden sm:flex sm:items-center sm:justify-between sm:gap-4">

            {/* ── 좌측: 검색 + 도구 버튼 ── */}
            <div className="flex items-center gap-1.5 shrink-0">
              <SearchBox
                value={search}
                onChange={setSearch}
                extraCls="min-w-[280px] max-w-[350px]"
              />
              <SortBtn active={sortByName} onToggle={() => setSortByName((v) => !v)} />
              <ResetBtn hasFilter={hasFilter} onReset={resetAll} />
            </div>

            {/* ── 우측: 상세 필터 ── */}
            <div className="flex items-center gap-2">
              <SidoSelect value={sido} onChange={handleSidoChange} />
              <SigunguSelect
                value={sigungu}
                onChange={setSigungu}
                disabled={!sido}
                options={sigunguList}
              />
              {TAGS_VISIBLE && (
                <TagFilterDropdown
                  value={tagFilter}
                  onChange={setTagFilter}
                  tags={allTags}
                />
              )}
            </div>
          </div>
          <div className="hidden sm:block mt-2">
            <RatingChips value={ratingFilter} onChange={setRatingFilter} />
          </div>

        </div>
      </div>

      {/* 카드 그리드 */}
      <section className="max-w-6xl mx-auto px-3 sm:px-6 py-4">
        {filteredAndSorted.length === 0 ? (
          <p className="text-center text-slate-500 py-12">
            조건에 맞는 여행지가 없습니다.
          </p>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-4">
            {filteredAndSorted.map((item) => (
              <DestinationCard key={item.id} item={item} filters={currentFilters} />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
