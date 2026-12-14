import type { ForeignPlayer, FreeAgent } from './baseball-api';

/** 만 원 단위 금액 → "50억", "4억 5,000만", "8,000만" */
export function formatManwon(amount: number) {
  const eok = Math.floor(amount / 10000);
  const man = amount % 10000;

  if (eok && man)
    return `${eok.toLocaleString('ko-KR')}억 ${man.toLocaleString('ko-KR')}만`;
  if (eok) return `${eok.toLocaleString('ko-KR')}억`;
  return `${man.toLocaleString('ko-KR')}만`;
}

/** 총액을 따로 넣지 않았으면 계약금 + 연봉 + 옵션 합계 */
export function getFreeAgentTotal(freeAgent: FreeAgent) {
  if (freeAgent.totalAmount != null) return freeAgent.totalAmount;

  const parts = [
    freeAgent.signingBonus,
    freeAgent.salaryAmount,
    freeAgent.incentiveAmount,
  ].filter((value): value is number => value != null);

  return parts.length ? parts.reduce((sum, value) => sum + value, 0) : null;
}

/** "4년" / "2+1년" / null. 옵션 기간만 있으면 기간을 모르는 것으로 본다 */
export function formatContractYears(freeAgent: FreeAgent) {
  if (!freeAgent.contractYears) return null;
  return freeAgent.optionYears
    ? `${freeAgent.contractYears}+${freeAgent.optionYears}년`
    : `${freeAgent.contractYears}년`;
}

/** "4년 50억" / "2+1년 20억" / "4년" / "50억" / null */
export function formatFreeAgentDeal(freeAgent: FreeAgent) {
  const total = getFreeAgentTotal(freeAgent);
  const parts = [
    formatContractYears(freeAgent),
    total != null ? formatManwon(total) : null,
  ].filter(Boolean);

  return parts.length ? parts.join(' ') : null;
}

/** "계약금 20억 · 연봉 25억 · 옵션 5억" (채운 항목만) */
export function formatFreeAgentBreakdown(freeAgent: FreeAgent) {
  return [
    freeAgent.signingBonus != null
      ? `계약금 ${formatManwon(freeAgent.signingBonus)}`
      : null,
    freeAgent.salaryAmount != null
      ? `연봉 ${formatManwon(freeAgent.salaryAmount)}`
      : null,
    freeAgent.incentiveAmount != null
      ? `옵션 ${formatManwon(freeAgent.incentiveAmount)}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** 달러 금액 → "100만", "47만 5,000", "5,000" (단위 "달러"는 붙이지 않는다) */
export function formatDollars(amount: number) {
  const man = Math.floor(amount / 10000);
  const rest = amount % 10000;

  if (man && rest)
    return `${man.toLocaleString('ko-KR')}만 ${rest.toLocaleString('ko-KR')}`;
  if (man) return `${man.toLocaleString('ko-KR')}만`;
  return rest.toLocaleString('ko-KR');
}

/** 외국인 총액(달러). 총액을 따로 넣지 않았으면 계약금 + 연봉 + 인센티브 합계 */
export function getForeignPlayerTotal(player: ForeignPlayer) {
  if (player.totalAmount != null) return player.totalAmount;

  const parts = [
    player.signingBonus,
    player.salaryAmount,
    player.incentiveAmount,
  ].filter((value): value is number => value != null);

  return parts.length ? parts.reduce((sum, value) => sum + value, 0) : null;
}

/** "100만 달러" / null */
export function formatForeignPlayerDeal(player: ForeignPlayer) {
  const total = getForeignPlayerTotal(player);
  return total != null ? `${formatDollars(total)} 달러` : null;
}

/** "계약금 20만 · 연봉 60만 · 인센티브 20만 달러" (채운 항목만) */
export function formatForeignPlayerBreakdown(player: ForeignPlayer) {
  const parts = [
    player.signingBonus != null
      ? `계약금 ${formatDollars(player.signingBonus)}`
      : null,
    player.salaryAmount != null
      ? `연봉 ${formatDollars(player.salaryAmount)}`
      : null,
    player.incentiveAmount != null
      ? `인센티브 ${formatDollars(player.incentiveAmount)}`
      : null,
  ].filter(Boolean);

  return parts.length ? `${parts.join(' · ')} 달러` : null;
}

/** 팀 카드 조건 상자에 나눠 보일 항목. label 은 흐리게, value 는 진하게 */
export type TermPart = { label: string; value: string };

/** FA: 계약금 · 연봉 · 옵션 (채운 항목만) */
export function getFreeAgentTermParts(freeAgent: FreeAgent): TermPart[] {
  const parts: (TermPart | null)[] = [
    freeAgent.signingBonus != null
      ? { label: '계약금', value: formatManwon(freeAgent.signingBonus) }
      : null,
    freeAgent.salaryAmount != null
      ? { label: '연봉', value: formatManwon(freeAgent.salaryAmount) }
      : null,
    freeAgent.incentiveAmount != null
      ? { label: '옵션', value: formatManwon(freeAgent.incentiveAmount) }
      : null,
  ];
  return parts.filter((part): part is TermPart => part != null);
}

/** 외국인: 계약금 · 연봉 · 인센 (달러는 총액에만 붙인다) */
export function getForeignPlayerTermParts(player: ForeignPlayer): TermPart[] {
  const parts: (TermPart | null)[] = [
    player.signingBonus != null
      ? { label: '계약금', value: formatDollars(player.signingBonus) }
      : null,
    player.salaryAmount != null
      ? { label: '연봉', value: formatDollars(player.salaryAmount) }
      : null,
    player.incentiveAmount != null
      ? { label: '인센', value: formatDollars(player.incentiveAmount) }
      : null,
  ];
  return parts.filter((part): part is TermPart => part != null);
}
