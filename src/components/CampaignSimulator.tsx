// 캠페인 시뮬레이션 — 시즌별 출발·예약·매출·마진·미달 위험 자동 산출
// projectCampaign(input)을 호출하여 결과 표시. 기본값은 한국 인바운드 시즌 패턴.
'use client';

import { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { InfoTip } from '@/components/InfoTip';
import { Input } from '@/components/ui/input';
import { projectCampaign } from '@/lib/pricing';
import type { SeasonKey } from '@/lib/pricing';

const SEASON_LABEL: Record<SeasonKey, string> = {
  off: '비수기',
  shoulder: '준성수기',
  peak: '성수기',
  holiday: '공휴일',
};

const PAL = {
  // 통일 팔레트 — page.tsx의 PAL과 동일 (OKLCH 정렬, L≈42 진한색·L≈93 파스텔)
  ink: '#1D2433',
  inkSoft: '#424B5E',
  mute: '#5A6478',
  line: '#E4E7EE',
  bg: '#F7F8FB',
  rose: '#B73564',
  rosePale: '#FFE8ED',
  emerald: '#177858',
  emeraldPale: '#D5FAE9',
  violet: '#7252C3',
  violetPale: '#EFECFF',
  amber: '#7D6915',
  amberPale: '#FFF4CB',
} as const;

// 음수는 "−₩13,020,000"(메인 화면과 같은 회계 표기)
const won = (n: number) => {
  const r = Math.round(n);
  return r < 0 ? `−₩${Math.abs(r).toLocaleString('ko-KR')}` : `₩${r.toLocaleString('ko-KR')}`;
};
// 로컬(사용자 시간대) 날짜 → YYYY-MM-DD (input[type=date] 값 형식)
const localYmd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// 입력 부족 시 결과 대신 표시하는 안내문
const INPUT_NOTICE = '출발 요일·목표 누적 인원·판매가를 입력하고, 시즌별 평균 예약을 1개 이상 입력해 주세요.';

const DEFAULT_SEASON_CAL = {
  monthToSeason: {
    1: 'off', 2: 'off', 3: 'shoulder', 4: 'peak',
    5: 'peak', 6: 'shoulder', 7: 'peak', 8: 'peak',
    9: 'shoulder', 10: 'peak', 11: 'shoulder', 12: 'off',
  } as Partial<Record<number, SeasonKey>>,
  defaultSeason: 'shoulder' as SeasonKey,
};

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

export interface CampaignSimulatorProps {
  perPersonItems: number;
  partySharedTotal: number;
  salePrice: number;
}

export function CampaignSimulator({ perPersonItems, partySharedTotal, salePrice }: CampaignSimulatorProps) {
  // 기본 기간 — 로컬 날짜 기준 (toISOString은 UTC라 한국 오전 9시 이전엔 하루 전 날짜가 됨)
  const today = new Date();
  const isoToday = localYmd(today);
  const isoMonthLater = localYmd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 30));

  // 활성화 토글 — OFF 기본. 사용자가 명시적으로 켜야 결과 산출 (선택사항).
  const [enabled, setEnabled] = useState(false);
  const [start, setStart] = useState(isoToday);
  const [end, setEnd] = useState(isoMonthLater);
  const [departWeekdays, setDepartWeekdays] = useState<number[]>([]); // 빈 배열 — 사용자가 직접 선택
  const [excludeHolidays, setExcludeHolidays] = useState(true);
  const [holidayText, setHolidayText] = useState('');
  const [targetPax, setTargetPax] = useState(0);
  const [avgOff, setAvgOff] = useState(0);
  const [avgShoulder, setAvgShoulder] = useState(0);
  const [avgPeak, setAvgPeak] = useState(0);
  const [avgHoliday, setAvgHoliday] = useState(0);
  const [holidaySurcharge, setHolidaySurcharge] = useState(1.2);

  const holidays = useMemo(
    () =>
      holidayText
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)),
    [holidayText],
  );

  // 입력 부족·기간 오류·예약 0명이면 결과 대신 안내문 — 계산상 '미달 위험 0%'(초록)가
  // 안전한 것처럼 보이는 오해를 막는다.
  const { result, notice } = useMemo(() => {
    const none = (msg: string) => ({ result: null, notice: msg });
    // 활성화 OFF면 계산 안 함 (선택사항)
    if (!enabled) return none(INPUT_NOTICE);
    // 필수 입력 누락 시 계산 안 함
    if (departWeekdays.length === 0 || targetPax <= 0 || salePrice <= 0) return none(INPUT_NOTICE);
    if (perPersonItems === 0 && partySharedTotal === 0 && salePrice === 0) return none(INPUT_NOTICE);
    if (avgOff + avgShoulder + avgPeak + avgHoliday <= 0) return none(INPUT_NOTICE);
    if (!start || !end || start > end) {
      return none('시작일이 비어 있거나 종료일보다 늦습니다. 기간을 다시 확인해 주세요.');
    }
    try {
      const r = projectCampaign({
        dateRange: { start, end },
        departWeekdays,
        excludeHolidays,
        holidays,
        seasonCalendar: DEFAULT_SEASON_CAL,
        avgPaxBySeason: {
          off: avgOff,
          shoulder: avgShoulder,
          peak: avgPeak,
          holiday: avgHoliday,
        },
        targetPax,
        salePrice,
        perPersonItems,
        partySharedTotal,
        holidaySurcharge,
      });
      if (r.departCount === 0) {
        return none('선택하신 기간에 해당 요일의 출발일이 없습니다. 기간 또는 출발 요일을 확인해 주세요.');
      }
      if (r.scenarioPax <= 0) {
        return none('선택하신 기간에 해당하는 시즌의 평균 예약이 모두 0명입니다. 시즌별 평균 예약을 확인해 주세요.');
      }
      return { result: r, notice: '' };
    } catch (e) {
      console.warn('[campaign]', e);
      return none('시뮬레이션을 계산하지 못했습니다. 입력값을 확인해 주세요.');
    }
  }, [enabled, start, end, departWeekdays, excludeHolidays, holidays, avgOff, avgShoulder, avgPeak, avgHoliday, targetPax, salePrice, perPersonItems, partySharedTotal, holidaySurcharge]);

  const toggleWeekday = (d: number) => {
    setDepartWeekdays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort()));
  };

  return (
    <Card className="print-avoid-break">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-base">
          📅 캠페인 시뮬레이션
          <span className="ml-2 text-xs font-normal" style={{ color: PAL.mute }}>
            — 선택사항 · 시즌별 출발·예약·매출·미달 위험 산출
          </span>
        </CardTitle>
        <button
          type="button"
          onClick={() => setEnabled((v) => !v)}
          className="min-h-9 shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-black transition hover:brightness-95"
          aria-pressed={enabled}
          style={{
            backgroundColor: enabled ? PAL.emerald : 'white',
            color: enabled ? 'white' : PAL.mute,
            border: `2px solid ${enabled ? PAL.emerald : PAL.line}`,
          }}
          title={enabled ? '시뮬레이션 활성 — 클릭하여 비활성' : '클릭하여 시뮬레이션 활성'}
        >
          {enabled ? '✓ 시뮬레이션 ON' : '○ 시뮬레이션 OFF'}
        </button>
      </CardHeader>
      <CardContent className="space-y-3">
        {!enabled && (
          <div className="rounded-xl border-2 border-dashed p-5 text-center" style={{ borderColor: PAL.line, backgroundColor: 'rgba(114, 82, 195,0.03)' }}>
            <div className="text-3xl mb-2">📅</div>
            <div className="text-base font-bold mb-1" style={{ color: PAL.inkSoft }}>캠페인 시뮬레이션은 선택사항입니다</div>
            <p className="text-sm leading-relaxed" style={{ color: PAL.mute }}>
              우측 상단 <strong style={{ color: PAL.emerald }}>○ 시뮬레이션 OFF</strong> 버튼을 눌러 활성화하면,
              <br />
              기간·운영 요일·시즌별 평균 예약을 입력해 누적 매출과 목표 미달 위험을 자동 산출합니다.
            </p>
          </div>
        )}
        {enabled && (
          <>
        {/* 입력 — 날짜·운영 요일·휴일·목표 */}
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="rounded-lg border bg-white p-3" style={{ borderColor: PAL.line }}>
            <div className="mb-2 text-xs font-black tracking-wider" style={{ color: PAL.rose }}>
              📆 기간 · 운영 요일
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="flex items-center gap-1"><Label htmlFor="camp-start" className="text-xs font-bold" style={{ color: PAL.inkSoft }}>시작일</Label><InfoTip label="시작일" text="판매·출발 기간의 첫날입니다. 기간 안에서 선택한 요일마다 1회씩 출발한다고 가정해 계산합니다." /></div>
                <Input id="camp-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} className="h-9 text-sm" />
              </div>
              <div>
                <div className="flex items-center gap-1"><Label htmlFor="camp-end" className="text-xs font-bold" style={{ color: PAL.inkSoft }}>종료일</Label><InfoTip label="종료일" text="판매·출발 기간의 마지막 날입니다(이날도 포함)." /></div>
                <Input id="camp-end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="h-9 text-sm" />
              </div>
            </div>
            <div className="mt-2">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-bold" style={{ color: PAL.mute }}>
                  출발 요일
                  <span className="ml-1.5 text-[10px] font-semibold" style={{ color: departWeekdays.length > 0 ? PAL.rose : PAL.mute }}>
                    ({departWeekdays.length}/7 선택)
                  </span>
                </Label>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setDepartWeekdays([0, 1, 2, 3, 4, 5, 6])}
                    className="inline-flex min-h-9 items-center rounded-full border px-3 text-xs font-black transition hover:brightness-95"
                    style={{ borderColor: PAL.emerald, color: PAL.emerald, backgroundColor: 'white' }}
                    title="월~일 7요일 모두 선택"
                  >
                    🌐 전체
                  </button>
                  <button
                    type="button"
                    onClick={() => setDepartWeekdays([1, 2, 3, 4, 5])}
                    className="inline-flex min-h-9 items-center rounded-full border px-3 text-xs font-black transition hover:brightness-95"
                    style={{ borderColor: PAL.violet, color: PAL.violet, backgroundColor: 'white' }}
                    title="월·화·수·목·금"
                  >
                    💼 주중
                  </button>
                  <button
                    type="button"
                    onClick={() => setDepartWeekdays([0, 6])}
                    className="inline-flex min-h-9 items-center rounded-full border px-3 text-xs font-black transition hover:brightness-95"
                    style={{ borderColor: PAL.amber, color: PAL.amber, backgroundColor: 'white' }}
                    title="토·일"
                  >
                    🎉 주말
                  </button>
                  <button
                    type="button"
                    onClick={() => setDepartWeekdays([])}
                    disabled={departWeekdays.length === 0}
                    className="inline-flex min-h-9 items-center rounded-full border px-3 text-xs font-black transition hover:brightness-95 disabled:opacity-40"
                    style={{ borderColor: PAL.line, color: PAL.mute, backgroundColor: 'white' }}
                    title="전체 해제"
                  >
                    ↻ 리셋
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                {WEEKDAYS.map((label, i) => {
                  const isWeekend = i === 0 || i === 6;
                  const active = departWeekdays.includes(i);
                  const activeColor = isWeekend ? PAL.amber : PAL.rose;
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => toggleWeekday(i)}
                      className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-full px-3 text-xs font-black transition hover:brightness-95"
                      style={{
                        backgroundColor: active ? activeColor : 'transparent',
                        color: active ? 'white' : isWeekend ? PAL.amber : PAL.mute,
                        border: `2px solid ${active ? activeColor : PAL.line}`,
                        boxShadow: active ? `0 2px 6px ${isWeekend ? 'rgba(125, 105, 21, 0.20)' : 'rgba(183, 53, 100, 0.20)'}` : undefined,
                      }}
                      title={`${label}요일 ${active ? '해제' : '선택'}`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label className="flex min-h-9 cursor-pointer items-center gap-2 text-xs font-semibold" style={{ color: PAL.inkSoft }}>
                <input
                  type="checkbox"
                  checked={excludeHolidays}
                  onChange={(e) => setExcludeHolidays(e.target.checked)}
                  className="h-5 w-5 cursor-pointer"
                />
                휴일 제외 (해제하시면 휴일 출발은 판매가 ×{holidaySurcharge}로 계산)
              </label>
            </div>
            <div className="mt-2">
              <div className="flex items-center gap-1"><Label htmlFor="camp-holidays" className="text-xs font-bold" style={{ color: PAL.inkSoft }}>휴일 목록 (날짜를 쉼표 또는 띄어쓰기로 구분)</Label></div>
              <Input
                id="camp-holidays"
                type="text"
                value={holidayText}
                onChange={(e) => setHolidayText(e.target.value)}
                placeholder="예: 2026-05-05, 2026-06-06, 2026-08-15"
                className="h-9 text-sm"
              />
            </div>
          </div>

          <div className="rounded-lg border bg-white p-3" style={{ borderColor: PAL.line }}>
            <div className="mb-2 text-xs font-black tracking-wider" style={{ color: PAL.rose }}>
              👥 목표 · 시즌별 평균 예약
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="flex items-center gap-1"><Label htmlFor="camp-target" className="text-xs font-bold" style={{ color: PAL.inkSoft }}>목표 누적 인원</Label><InfoTip label="목표 누적 인원" text="기간 전체에 모으려는 총 인원입니다. 예상 예약 인원과 비교해 부족·초과 인원을 알려 드립니다." /></div>
                <Input
                  id="camp-target"
                  type="number"
                  value={targetPax}
                  onChange={(e) => setTargetPax(Math.max(0, Number(e.target.value) || 0))}
                  className="h-9 text-sm tabular-nums"
                />
              </div>
              <div>
                <div className="flex items-center gap-1"><Label htmlFor="camp-surcharge" className="text-xs font-bold" style={{ color: PAL.inkSoft }}>휴일 단가 배수</Label><InfoTip label="휴일 단가 배수" text="휴일에 출발할 때 판매가에 곱하는 값입니다(예: 1.2 = 20% 할증). 왼쪽의 휴일 제외를 해제했을 때만 적용됩니다." /></div>
                <Input
                  id="camp-surcharge"
                  type="number"
                  value={holidaySurcharge}
                  step={0.05}
                  onChange={(e) => setHolidaySurcharge(Math.max(1, Number(e.target.value) || 1))}
                  className="h-9 text-sm tabular-nums"
                />
              </div>
            </div>
            <div className="mt-2 grid grid-cols-4 gap-1.5">
              <div>
                <div className="flex items-center gap-1"><Label htmlFor="camp-off" className="text-xs font-bold" style={{ color: PAL.inkSoft }}>비수기</Label><InfoTip label="비수기" text="12·1·2월 출발 1회당 예상 예약 인원입니다." /></div>
                <Input id="camp-off" type="number" value={avgOff} onChange={(e) => setAvgOff(Math.max(0, Number(e.target.value) || 0))} className="h-9 text-sm tabular-nums" />
              </div>
              <div>
                <div className="flex items-center gap-1"><Label htmlFor="camp-shoulder" className="text-xs font-bold" style={{ color: PAL.inkSoft }}>준성수기</Label><InfoTip label="준성수기" text="3·6·9·11월 출발 1회당 예상 예약 인원입니다." /></div>
                <Input id="camp-shoulder" type="number" value={avgShoulder} onChange={(e) => setAvgShoulder(Math.max(0, Number(e.target.value) || 0))} className="h-9 text-sm tabular-nums" />
              </div>
              <div>
                <div className="flex items-center gap-1"><Label htmlFor="camp-peak" className="text-xs font-bold" style={{ color: PAL.inkSoft }}>성수기</Label><InfoTip label="성수기" text="4·5·7·8·10월 출발 1회당 예상 예약 인원입니다." /></div>
                <Input id="camp-peak" type="number" value={avgPeak} onChange={(e) => setAvgPeak(Math.max(0, Number(e.target.value) || 0))} className="h-9 text-sm tabular-nums" />
              </div>
              <div>
                <div className="flex items-center gap-1"><Label htmlFor="camp-holiday" className="text-xs font-bold" style={{ color: PAL.inkSoft }}>공휴일</Label><InfoTip label="공휴일" text="휴일 목록에 넣은 날 출발 1회당 예상 예약 인원입니다(휴일 제외를 해제했을 때만 사용)." /></div>
                <Input id="camp-holiday" type="number" value={avgHoliday} onChange={(e) => setAvgHoliday(Math.max(0, Number(e.target.value) || 0))} className="h-9 text-sm tabular-nums" />
              </div>
            </div>
          </div>
        </div>

        {/* 결과 — 시즌 분해표 + 누적 매출·미달 위험 */}
        {result ? (
          <>
            <div className="grid gap-2 sm:grid-cols-4">
              <div className="rounded-xl border-2 bg-white p-3" style={{ borderColor: PAL.rose }}>
                <div className="text-xs font-bold" style={{ color: PAL.mute }}>총 출발 횟수</div>
                <div className="mt-1 text-2xl font-black tabular-nums" style={{ color: PAL.rose }}>{result.departCount}회</div>
              </div>
              <div className="rounded-xl border-2 bg-white p-3" style={{ borderColor: PAL.violet }}>
                <div className="text-xs font-bold" style={{ color: PAL.mute }}>출발당 필요 인원(목표 기준)</div>
                <div className="mt-1 text-2xl font-black tabular-nums" style={{ color: PAL.violet }}>{result.avgPaxPerDepart}명</div>
              </div>
              <div className="rounded-xl border-2 bg-white p-3" style={{ borderColor: PAL.emerald }}>
                <div className="text-xs font-bold" style={{ color: PAL.mute }}>목표 달성 시 매출</div>
                <div className="mt-1 text-xl font-black tabular-nums" style={{ color: PAL.emerald }}>{won(result.cumulativeRevenue)}</div>
                <div className="mt-0.5 text-xs font-semibold" style={{ color: PAL.inkSoft }}>예상 예약 기준 마진율 {result.cumulativeMarginRate}% (수수료 차감 전)</div>
              </div>
              <div
                className="rounded-xl border-2 bg-white p-3"
                style={{ borderColor: result.missRiskPercent < 0 ? PAL.emerald : result.missRiskPercent > 30 ? PAL.rose : result.missRiskPercent > 10 ? PAL.amber : PAL.emerald }}
              >
                <div className="text-xs font-bold" style={{ color: PAL.mute }}>
                  {result.missRiskPercent < 0 ? '목표 초과 달성' : result.missRiskPercent === 0 ? '목표 달성 예상' : '목표 대비 부족'}
                </div>
                <div
                  className="mt-1 text-2xl font-black tabular-nums"
                  style={{ color: result.missRiskPercent < 0 ? PAL.emerald : result.missRiskPercent > 30 ? PAL.rose : result.missRiskPercent > 10 ? PAL.amber : PAL.emerald }}
                >
                  {(() => {
                    const gap = Math.round(Math.abs(targetPax - result.scenarioPax));
                    return result.missRiskPercent < 0 ? `+${gap}명` : result.missRiskPercent === 0 ? '0명' : `−${gap}명`;
                  })()}
                </div>
                <div className="mt-0.5 text-xs font-semibold tabular-nums" style={{ color: PAL.inkSoft }}>
                  예상 {Math.round(result.scenarioPax)}명 / 목표 {targetPax}명 ({result.missRiskPercent < 0 ? `목표의 ${Math.round(100 - result.missRiskPercent)}%` : `목표 대비 ${result.missRiskPercent}% 부족`})
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b-2 text-left text-xs font-black tracking-wide" style={{ borderColor: PAL.rose, color: PAL.inkSoft }}>
                    <th className="py-2 pr-3">시즌</th>
                    <th className="py-2 pr-3 text-right">출발</th>
                    <th className="py-2 pr-3 text-right">평균 예약</th>
                    <th className="py-2 pr-3 text-right">누적 인원</th>
                    <th className="py-2 pr-3 text-right">단가</th>
                    <th className="py-2 pr-3 text-right">1인 원가</th>
                    <th className="py-2 pr-3 text-right">마진율<span className="block text-[10px] font-semibold">(수수료 차감 전)</span></th>
                    <th className="py-2 pr-3 text-right">매출</th>
                    <th className="py-2 pr-3 text-right">마진<span className="block text-[10px] font-semibold">(수수료 차감 전)</span></th>
                  </tr>
                </thead>
                <tbody>
                  {result.bySeasonBreakdown.map((row) => (
                    <tr key={row.season} className="border-b" style={{ borderColor: '#EEF0F5' }}>
                      <td className="py-2 pr-3 font-bold">{SEASON_LABEL[row.season]}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{row.departCount}회</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{row.avgPax}명</td>
                      <td className="py-2 pr-3 text-right tabular-nums font-bold">{row.bookedPax}명</td>
                      <td className="py-2 pr-3 text-right tabular-nums" style={{ color: row.season === 'holiday' ? PAL.rose : PAL.inkSoft }}>
                        {won(row.unitPrice)}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{won(row.costPerAdult)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums font-bold" style={{ color: row.marginRate >= 0 ? PAL.emerald : PAL.rose }}>
                        {row.marginRate >= 0 ? '+' : ''}{row.marginRate.toFixed(1)}%
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums font-bold">{won(row.revenue)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums font-black" style={{ color: row.margin >= 0 ? PAL.emerald : PAL.rose }}>
                        {won(row.margin)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="rounded-xl border border-dashed p-4 text-center text-sm font-medium" style={{ borderColor: PAL.line, color: PAL.mute }}>
            {notice}
          </div>
        )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
