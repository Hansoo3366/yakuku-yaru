import { Router } from 'express';
import { rateLimit } from '../../middleware/rate-limit.js';
import {
  getPlayerCardOptions,
  listPlayerCatalog,
  parseCatalogQuery,
  normalizePlayerKeyword,
  parseKboPlayerId,
  searchPlayers,
} from './player-card.service.js';

export const playerRouter = Router();

// 검색어·카드마다 KBO 사이트를 부를 수 있어 너무 잦은 요청은 막는다.
const playerSearchRateLimit = rateLimit({
  scope: 'players:search',
  windowMs: 60 * 1000,
  max: 40,
  message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
});

const playerCardRateLimit = rateLimit({
  scope: 'players:card',
  windowMs: 60 * 1000,
  max: 30,
  message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
});

/** /players 그리드. 캐시된 기록만 붙이고 KBO는 부르지 않는다(검색어가 있을 때만 KBO 검색) */
playerRouter.get('/', playerSearchRateLimit, async (req, res, next) => {
  try {
    res.json(await listPlayerCatalog(parseCatalogQuery(req.query)));
  } catch (error) {
    next(error);
  }
});

playerRouter.get('/search', playerSearchRateLimit, async (req, res, next) => {
  try {
    const keyword = normalizePlayerKeyword(req.query.q);
    res.json({ items: await searchPlayers(keyword) });
  } catch (error) {
    next(error);
  }
});

/** 선수 한 명의 시즌·통산 카드 전부와 KBO 기록(프로필·최근 10경기·연도별 통산 표) */
playerRouter.get(
  '/:kboPlayerId/cards',
  playerCardRateLimit,
  async (req, res, next) => {
    try {
      const { player, cards, record, recordSyncedAt } =
        await getPlayerCardOptions({
          kboPlayerId: parseKboPlayerId(req.params.kboPlayerId),
          name: req.query.name,
        });
      res.json({ player, cards, record, recordSyncedAt });
    } catch (error) {
      next(error);
    }
  },
);
