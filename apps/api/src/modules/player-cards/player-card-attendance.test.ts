import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  countAttendedGames,
  kstYear,
  promotionTierOf,
  yearRange,
} from './player-card-attendance.js';

void test('대표 카드 직관 횟수로 승급 등급을 정한다', () => {
  assert.equal(promotionTierOf(true, 0), null);
  assert.equal(promotionTierOf(true, 4), null);
  assert.equal(promotionTierOf(true, 5), 'platinum');
  assert.equal(promotionTierOf(true, 9), 'platinum');
  assert.equal(promotionTierOf(true, 10), 'diamond');
  assert.equal(promotionTierOf(true, 19), 'diamond');
  assert.equal(promotionTierOf(true, 20), 'legend');
  assert.equal(promotionTierOf(true, 35), 'legend');
});

void test('대표 카드에서 내리면 승급하지 않는다', () => {
  assert.equal(promotionTierOf(false, 5), null);
  assert.equal(promotionTierOf(false, 12), null);
  assert.equal(promotionTierOf(false, 20), null);
});

void test('연도는 한국 시간으로 정하고 그 해 범위만 센다', () => {
  // 한국 시간 2027-01-01 00:30
  assert.equal(kstYear(new Date('2026-12-31T15:30:00Z')), 2027);
  // 한국 시간 2026-12-31 23:30
  assert.equal(kstYear(new Date('2026-12-31T14:30:00Z')), 2026);
  assert.deepEqual(yearRange(2026), [
    '2026-01-01 00:00:00',
    '2027-01-01 00:00:00',
  ]);
});

void test('선발 라인업과 박스스코어를 합쳐 한 경기는 한 번만 센다', () => {
  const games = [
    { gameId: 1, homeTeamId: 10, awayTeamId: 20 },
    { gameId: 2, homeTeamId: 20, awayTeamId: 30 },
    { gameId: 3, homeTeamId: 40, awayTeamId: 50 },
  ];
  const lineups = [
    { gameId: 1, kboPlayerId: 'A' },
    // 직관하지 않은 경기의 라인업은 세지 않는다
    { gameId: 99, kboPlayerId: 'A' },
  ];
  const boxScores = new Map([
    // 1경기: 선발로도 나오고 박스스코어에도 있다 → 1번
    [1, { home: { hitters: [{ name: '김선수' }] } }],
    // 2경기: 불펜으로만 나왔다(박스스코어 투수)
    [2, { home: { pitchers: [{ name: '김선수' }] } }],
    // 3경기: 이름은 같지만 다른 팀 → 세지 않는다
    [3, { away: { hitters: [{ name: '김선수' }] } }],
  ]);
  const counts = countAttendedGames(games, lineups, boxScores, [
    { kboPlayerId: 'A', name: '김선수', teamIds: [10, 20] },
    { kboPlayerId: 'B', name: '박선수', teamIds: [10] },
  ]);
  assert.equal(counts.get('A'), 2);
  assert.equal(counts.get('B'), 0);
});
