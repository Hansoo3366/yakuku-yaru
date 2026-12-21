import assert from 'node:assert/strict';
import {
  buildSeasonCards,
  hitterOverall,
  parseInnings,
  pitcherOverall,
  roleFromPosition,
} from './player-card-stats.js';

const hitterColumns = [
  '연도', '팀명', 'AVG', 'G', 'PA', 'AB', 'R', 'H', '2B', '3B', 'HR', 'TB', 'RBI',
  'SB', 'CS', 'BB', 'HBP', 'SO', 'GDP', 'SLG', 'OBP', 'E',
].map((key) => ({ key, label: key }));

// 피렐라 KBO 기록(2021~2023)
const pirela = buildSeasonCards('hitter', {
  columns: hitterColumns,
  rows: [
    ['2021', '삼성', '0.286', '140', '621', '553', '102', '158', '25', '2', '29', '274', '97', '9', '6', '57', '8', '89', '8', '0.495', '0.359', '0'],
    ['2022', '삼성', '0.342', '141', '630', '561', '102', '192', '33', '4', '28', '317', '109', '15', '5', '55', '12', '81', '19', '0.565', '0.411', '5'],
    ['2023', '삼성', '0.285', '139', '605', '557', '66', '159', '28', '1', '16', '237', '80', '6', '4', '42', '4', '69', '20', '0.425', '0.339', '2'],
  ],
  total: [
    '통산', '0.305', '420', '1856', '1671', '270', '509', '86', '7', '73', '828',
    '286', '30', '15', '154', '24', '239', '47', '0.496', '0.370', '7',
  ],
});

// 최근 시즌부터, 맨 뒤가 통산
assert.deepEqual(
  pirela.map((card) => card.variant),
  ['2023', '2022', '2021', 'career'],
);
assert.equal(pirela[1].teamLabel, '삼성');
assert.deepEqual(
  pirela[1].items.map((item) => item.value),
  ['.342', '28', '109', '.976'],
);
// 2022 MVP급 시즌이 가장 높다
assert.ok((pirela[1].overall ?? 0) > (pirela[0].overall ?? 0));
const career = pirela[3];
assert.equal(career.games, 420);
assert.equal(career.teamLabel, null);
assert.deepEqual(
  career.items.map((item) => item.value),
  ['.305', '73', '286', '.866'],
);
assert.equal(career.overall, 81);

const pitcherColumns = [
  '연도', '팀명', 'ERA', 'G', 'CG', 'SHO', 'W', 'L', 'SV', 'HLD', 'WPCT', 'TBF',
  'IP', 'H', 'HR', 'BB', 'HBP', 'SO', 'R', 'ER',
].map((key) => ({ key, label: key }));

const gagnon = buildSeasonCards('pitcher', {
  columns: pitcherColumns,
  rows: [
    ['2020', 'KIA', '4.34', '28', '0', '0', '11', '8', '0', '0', '0.579', '702', '159 2/3', '162', '7', '64', '9', '141', '86', '77'],
  ],
  total: [
    '통산', '4.34', '28', '0', '0', '11', '8', '0', '0', '0.579', '702',
    '159 2/3', '162', '7', '64', '9', '141', '86', '77',
  ],
});
assert.deepEqual(
  gagnon.map((card) => card.variant),
  ['2020', 'career'],
);
assert.deepEqual(
  gagnon[1].items.map((item) => item.value),
  ['4.34', '11', '141', '1.42'],
);

// 기록이 없으면 카드도 없다
assert.deepEqual(buildSeasonCards('hitter', null), []);
assert.deepEqual(
  buildSeasonCards('hitter', { columns: hitterColumns, rows: [], total: null }),
  [],
);

// 몇 타석 부진한 선수는 평균이 아니라 낮은 점수 쪽으로 간다
assert.ok((hitterOverall(0.083, 30) ?? 99) < 65);
// 몇 타석 반짝한 선수도 최고점이 되지 않는다
assert.ok((hitterOverall(1.4, 20) ?? 99) < 75);
assert.equal(hitterOverall(0.7, 0), null);
assert.ok((pitcherOverall(0, 1) ?? 99) < 65);
assert.ok((pitcherOverall(1.5, 1500) ?? 0) >= 95);

assert.equal(parseInnings('159 2/3'), 159 + 2 / 3);
assert.equal(parseInnings('1/3'), 1 / 3);
assert.equal(parseInnings('12'), 12);

assert.equal(roleFromPosition('투수'), 'pitcher');
assert.equal(roleFromPosition('외야수'), 'hitter');
assert.equal(roleFromPosition(null), 'hitter');
