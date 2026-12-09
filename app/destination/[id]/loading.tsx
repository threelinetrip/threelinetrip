/** 상세 페이지를 불러오는 동안 바로 보여주는 뼈대 화면 (카드를 눌렀을 때 즉시 반응하게) */
export default function Loading() {
  return (
    <main className="min-h-screen bg-white" aria-busy="true" aria-label="불러오는 중">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 pt-4 sm:pt-8 pb-8 animate-pulse">
        <div className="aspect-[4/3] w-full rounded-xl bg-slate-100 mb-6" />
        <div className="h-7 w-40 rounded bg-slate-100 mb-3" />
        <div className="h-5 w-32 rounded bg-slate-100 mb-3" />
        <div className="h-4 w-56 rounded bg-slate-100 mb-8" />
        <div className="rounded-xl bg-slate-50 p-5 flex flex-col gap-3">
          <div className="h-4 w-full rounded bg-slate-100" />
          <div className="h-4 w-11/12 rounded bg-slate-100" />
          <div className="h-4 w-4/5 rounded bg-slate-100" />
        </div>
      </div>
    </main>
  );
}
