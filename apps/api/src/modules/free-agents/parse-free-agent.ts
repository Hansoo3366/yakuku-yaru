/** KBO 선수 이동현황 표 한 줄: 날짜 / 항목 / 팀 / 선수(포지션) / 비고 */
export type KboTradeTable = {
  rows?: { row?: { Text?: string | null }[] }[];
  totalCnt?: number | string;
};

export type KboTradeRow = {
  date: string;
  section: string;
  teamShortName: string;
  playerName: string;
  position: string;
  /** 비고. FA 보상선수는 "SSG→삼성"처럼 이동 방향이 적힌다. */
  note: string;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLAYER_RE = /^(.+?)\s*\(([^()]+)\)$/;

export function parseKboTradeRows(table: KboTradeTable): KboTradeRow[] {
  const parsed: KboTradeRow[] = [];

  for (const item of table.rows ?? []) {
    const cells = (item.row ?? []).map((cell) => (cell.Text ?? '').trim());
    const [date, section, teamShortName, player, note] = cells;
    const match = player?.match(PLAYER_RE);

    if (!date || !DATE_RE.test(date) || !teamShortName || !match) {
      continue;
    }

    parsed.push({
      date,
      section: section ?? '',
      teamShortName,
      playerName: match[1].trim(),
      position: match[2].trim(),
      note: note ?? '',
    });
  }

  return parsed;
}

/**
 * FA 자격은 정규시즌이 끝난 11월에 공시되고 계약은 이듬해 봄까지 이어진다.
 * 11~12월은 그해, 1~3월은 지난해 스토브리그로 본다. 그 밖의 달은 스토브리그가 아니다.
 */
export function getStoveLeagueYear(dateKey: string) {
  const year = Number(dateKey.slice(0, 4));
  const month = Number(dateKey.slice(5, 7));

  if (month >= 11) return year;
  if (month <= 3) return year - 1;
  return null;
}

/** 이 스토브리그(faYear)의 계약인지. 다음 해 11월 공시부터는 다음 스토브리그다. */
export function isContractInStoveLeague(
  contractDate: string,
  faYear: number,
  qualifiedOn: string,
) {
  return contractDate >= qualifiedOn && contractDate < `${faYear + 1}-11-01`;
}

/** 한국 시간 기준 YYYY-MM-DD */
export function getKoreaDateKey(date: Date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

type PositionGroup =
  | 'pitcher'
  | 'catcher'
  | 'infield'
  | 'outfield'
  | 'designated';

const POSITION_GROUPS: Record<string, PositionGroup> = {
  투수: 'pitcher',
  포수: 'catcher',
  내야수: 'infield',
  '1루수': 'infield',
  '2루수': 'infield',
  '3루수': 'infield',
  유격수: 'infield',
  외야수: 'outfield',
  좌익수: 'outfield',
  중견수: 'outfield',
  우익수: 'outfield',
  지명타자: 'designated',
};

/** KBO FA 명단은 내야수·외야수로, 선수 명단은 유격수·좌익수처럼 세분해 적는다. 지명타자는 야수 누구와도 맞는다. */
function isSamePositionGroup(
  faPosition: string,
  playerPosition: string | null,
) {
  const faGroup = POSITION_GROUPS[faPosition];
  const playerGroup = playerPosition
    ? POSITION_GROUPS[playerPosition]
    : undefined;

  if (!faGroup || !playerGroup) return false;
  if (faGroup === playerGroup) return true;

  const fielders = faGroup !== 'pitcher' && playerGroup !== 'pitcher';
  return fielders && (faGroup === 'designated' || playerGroup === 'designated');
}

export type FreeAgentPlayerCandidate = {
  id: number;
  position: string | null;
  teamId: number;
  isActive: boolean;
};

/** 같은 이름의 선수 중 FA 선수와 같은 사람. 확신할 수 없으면 null. */
export function pickFreeAgentPlayer(
  freeAgent: { position: string; teamIds: (number | null)[] },
  candidates: FreeAgentPlayerCandidate[],
) {
  const samePosition = candidates.filter((player) =>
    isSamePositionGroup(freeAgent.position, player.position),
  );
  const sameTeam = samePosition
    .filter((player) => freeAgent.teamIds.includes(player.teamId))
    .sort(
      (a, b) =>
        Number(b.teamId === freeAgent.teamIds[0]) -
          Number(a.teamId === freeAgent.teamIds[0]) ||
        Number(b.isActive) - Number(a.isActive),
    );

  if (sameTeam[0]) return sameTeam[0].id;
  return samePosition.length === 1 ? samePosition[0].id : null;
}

/** FA 보상선수 비고 "SSG→삼성": 보상선수가 SSG 에서 삼성으로 갔다(삼성 FA 를 SSG 가 데려갔다). */
export function parseCompensationMove(note: string) {
  const match = note.match(/^\s*(.+?)\s*(?:→|->)\s*(.+?)\s*$/);

  return match ? { fromShortName: match[1], toShortName: match[2] } : null;
}

/**
 * KBO 선수 명단의 출신교로 외국인(아시아쿼터 포함)을 가린다.
 * 외국인은 "미국 Klein Collins(고)", "일본 도카이대"처럼 나라 이름으로 시작한다.
 */
const FOREIGN_COUNTRIES = [
  '미국', '일본', '대만', '호주', '캐나다', '도미니카', '베네수엘라', '쿠바',
  '멕시코', '파나마', '콜롬비아', '푸에르토리코', '니카라과', '네덜란드',
  '퀴라소', '아루바', '브라질', '이탈리아', '독일', '영국', '중국', '홍콩',
  '필리핀', '뉴질랜드', '남아프리카공화국', '인도네시아', '몽골', '싱가포르',
];

export function isForeignSchool(school: string | null) {
  if (!school) return false;

  const text = school.trim();
  const country = text.split(/\s/, 1)[0];

  return FOREIGN_COUNTRIES.includes(country) || /^[가-힣]+ [A-Za-z]/.test(text);
}

/** 선수 명단의 세부 포지션(1루수, 좌익수)을 FA 명단처럼 투수·포수·내야수·외야수로 묶는다. */
export function toPositionLabel(position: string | null) {
  switch (position ? POSITION_GROUPS[position] : undefined) {
    case 'pitcher':
      return '투수';
    case 'catcher':
      return '포수';
    case 'infield':
      return '내야수';
    case 'outfield':
      return '외야수';
    case 'designated':
      return '지명타자';
    default:
      return position || '선수';
  }
}
