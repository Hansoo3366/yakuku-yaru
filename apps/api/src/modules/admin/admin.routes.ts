import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireAdmin } from '../../middleware/require-admin.js';
import { rateLimit } from '../../middleware/rate-limit.js';
import { HttpError } from '../../utils/http-error.js';
import { purgeWebCache } from '../../lib/web-cache.js';
import { normalizeExternalHttpUrl } from '../../utils/external-url.js';
import { deleteUploadedFile } from '../../utils/upload-file.js';
import { deleteComment } from '../comments/comment.repository.js';
import {
  deleteTeamCheer,
  deletePlayerCheer,
  findPlayerCheerByPlayerId,
  findTeamCheerByTeamId,
  listTeamCheers,
  listPlayerCheers,
  upsertTeamCheer,
  upsertPlayerCheer,
} from '../player-cheers/player-cheer.repository.js';
import { deletePost } from '../posts/post.repository.js';
import { updatePostModeration } from '../posts/post.repository.js';
import {
  deleteAttendanceRecord,
  findAttendanceRecordById,
} from '../attendance/attendance.repository.js';
import { reconcileAttendanceRecordsForGame } from '../attendance/attendance-reconcile.js';
import {
  listAdminReports,
  updateContentReport,
} from '../reports/report.repository.js';
import {
  findUserById,
  setUserEmailVerified,
} from '../users/user.repository.js';
import {
  createAdminGame,
  clearAdminAttendancePhoto,
  clearAdminUserProfileImage,
  deleteAdminUser,
  getAdminSummary,
  listAdminComments,
  listAdminAttendanceRecords,
  listAdminGames,
  listAdminPosts,
  listAdminUsers,
  listAdminUserUploadUrls,
  updateAdminGame,
  updateUserRole,
} from './admin.repository.js';
import {
  findFreeAgentById,
  findLatestFreeAgentYear,
  listFreeAgentYears,
  listFreeAgents,
  updateFreeAgentTerms,
} from '../free-agents/free-agent.repository.js';
import {
  createForeignPlayer,
  deleteForeignPlayer,
  findForeignPlayerById,
  FOREIGN_PLAYER_STATUSES,
  listForeignPlayers,
  updateForeignPlayer,
  type ForeignPlayerStatus,
} from '../free-agents/foreign-player.repository.js';
import {
  getCurrentSyncJob,
  getSyncJob,
  isAdminSyncJobType,
  parseAdminSyncJobParams,
  startSyncJob,
} from './sync-job.runner.js';

export const adminRouter = Router();

const adminWriteLimit = rateLimit({
  scope: 'admin:write',
  windowMs: 60 * 1000,
  max: 30,
});

const ADMIN_POST_CATEGORIES = new Set([
  'review',
  'free',
  'info',
  'feature',
  'notice',
]);

adminRouter.use(authenticate, requireAdmin);

function optionalKeyword(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function nullableNumber(value: unknown) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function nullableString(value: unknown) {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed || null;
}

function parsePlayerId(value: unknown) {
  const playerId = Number(value);

  if (!Number.isSafeInteger(playerId) || playerId < 1) {
    throw new HttpError(400, 'INVALID_INPUT', '올바른 선수 ID가 필요합니다.');
  }

  return playerId;
}

function optionalTeamId(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    return undefined;
  }

  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new HttpError(400, 'INVALID_INPUT', '올바른 팀 ID가 필요합니다.');
  }

  return parsed;
}

function optionalPositiveInteger(
  value: unknown,
  fallback: number,
  label: string,
) {
  if (typeof value !== 'string' || !value.trim()) {
    return fallback;
  }

  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      `${label} 값이 올바르지 않습니다.`,
    );
  }

  return parsed;
}

function rosterScope(value: unknown) {
  if (value === 'recentLineup') {
    return 'recentLineup' as const;
  }

  if (value === 'all') {
    return 'all' as const;
  }

  return 'firstTeam' as const;
}

function extractYoutubeId(value: string | null) {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();

  if (/^[A-Za-z0-9_-]{6,32}$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const url = new URL(trimmed);

    if (url.hostname.includes('youtu.be')) {
      const id = url.pathname.split('/').filter(Boolean)[0] ?? '';
      return /^[A-Za-z0-9_-]{6,32}$/.test(id) ? id : null;
    }

    const queryId = url.searchParams.get('v') ?? '';

    if (/^[A-Za-z0-9_-]{6,32}$/.test(queryId)) {
      return queryId;
    }

    const embedMatch = url.pathname.match(/\/embed\/([A-Za-z0-9_-]{6,32})/);
    return embedMatch?.[1] ?? null;
  } catch {
    return null;
  }
}

function parsePlayerCheerInput(
  body: Record<string, unknown>,
  player: {
    playerId: number;
    position: string | null;
    recentLineupRole: string | null;
  },
) {
  const youtubeIdSource =
    nullableString(body.youtubeId) ?? nullableString(body.youtubeUrl);
  const youtubeId = extractYoutubeId(youtubeIdSource);

  if (youtubeIdSource && !youtubeId) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      '올바른 유튜브 영상 ID가 필요합니다.',
    );
  }

  return {
    playerId: player.playerId,
    title:
      player.position?.includes('투수') ||
      player.recentLineupRole?.startsWith('pitcher')
        ? '등장곡'
        : '응원가',
    youtubeId,
    youtubeUrl: null,
    lyrics: nullableString(body.lyrics),
  };
}

function parseTeamCheerInput(body: Record<string, unknown>, teamId: number) {
  const youtubeIdSource =
    nullableString(body.youtubeId) ?? nullableString(body.youtubeUrl);
  const youtubeId = extractYoutubeId(youtubeIdSource);

  if (youtubeIdSource && !youtubeId) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      '올바른 유튜브 영상 ID가 필요합니다.',
    );
  }

  return {
    teamId,
    title: nullableString(body.title),
    youtubeId,
    youtubeUrl: null,
    lyrics: nullableString(body.lyrics),
  };
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** 만 원 단위 상한. 1조 원(1억 만 원)을 넘는 계약은 없다. */
const MAX_FA_AMOUNT = 100_000_000;

function nullableWholeNumber(value: unknown, label: string, max: number) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > max) {
    throw new HttpError(400, 'INVALID_INPUT', `${label} 값이 올바르지 않습니다.`);
  }

  return parsed;
}

function parseFreeAgentTermsInput(body: Record<string, unknown>) {
  const newTeamId = nullableWholeNumber(body.newTeamId, '계약 팀', Number.MAX_SAFE_INTEGER);
  const signedOn = nullableString(body.signedOn);
  const note = nullableString(body.note);

  if (signedOn && !DATE_ONLY_RE.test(signedOn)) {
    throw new HttpError(400, 'INVALID_INPUT', '계약일 형식이 올바르지 않습니다.');
  }

  if (note && note.length > 200) {
    throw new HttpError(400, 'INVALID_INPUT', '메모는 200자까지 쓸 수 있습니다.');
  }

  return {
    newTeamId: newTeamId || null,
    signedOn,
    contractYears: nullableWholeNumber(body.contractYears, '계약 기간', 20),
    optionYears: nullableWholeNumber(body.optionYears, '옵션 기간', 20) || null,
    totalAmount: nullableWholeNumber(body.totalAmount, '총액', MAX_FA_AMOUNT),
    signingBonus: nullableWholeNumber(body.signingBonus, '계약금', MAX_FA_AMOUNT),
    salaryAmount: nullableWholeNumber(body.salaryAmount, '연봉', MAX_FA_AMOUNT),
    incentiveAmount: nullableWholeNumber(body.incentiveAmount, '옵션', MAX_FA_AMOUNT),
    note,
  };
}

const FOREIGN_PLAYER_POSITIONS = ['투수', '포수', '내야수', '외야수', '지명타자'];

function parseForeignPlayerDetails(body: Record<string, unknown>) {
  const statusOn = nullableString(body.statusOn);
  const fromClub = nullableString(body.fromClub);
  const note = nullableString(body.note);

  if (statusOn && !DATE_ONLY_RE.test(statusOn)) {
    throw new HttpError(400, 'INVALID_INPUT', '발표일 형식이 올바르지 않습니다.');
  }

  if (fromClub && fromClub.length > 100) {
    throw new HttpError(400, 'INVALID_INPUT', '직전 소속은 100자까지 쓸 수 있습니다.');
  }

  if (note && note.length > 200) {
    throw new HttpError(400, 'INVALID_INPUT', '메모는 200자까지 쓸 수 있습니다.');
  }

  return {
    statusOn,
    fromClub,
    totalAmount: parseForeignPlayerAmount(body.totalAmount),
    signingBonus: parseForeignPlayerAmount(body.signingBonus),
    salaryAmount: parseForeignPlayerAmount(body.salaryAmount),
    incentiveAmount: parseForeignPlayerAmount(body.incentiveAmount),
    note,
  };
}

/** 외국인 계약 금액(달러). 비우면 null. 1억 달러를 넘는 값은 입력 실수로 본다. */
function parseForeignPlayerAmount(value: unknown) {
  if (value == null || value === '') {
    return null;
  }

  const amount = Number(value);

  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 100_000_000) {
    throw new HttpError(400, 'INVALID_INPUT', '금액은 0 이상의 달러 정수로 넣어 주세요.');
  }

  return amount;
}

function parseForeignPlayerUpdate(body: Record<string, unknown>) {
  const status = body.status as ForeignPlayerStatus;

  if (!FOREIGN_PLAYER_STATUSES.includes(status)) {
    throw new HttpError(400, 'INVALID_INPUT', '외국인 선수 상태가 올바르지 않습니다.');
  }

  return { status, ...parseForeignPlayerDetails(body) };
}

function parseForeignPlayerCreate(body: Record<string, unknown>) {
  const seasonYear = Number(body.seasonYear);
  const teamId = Number(body.teamId);
  const playerName = nullableString(body.playerName);
  const position = nullableString(body.position);

  if (!Number.isSafeInteger(seasonYear) || seasonYear < 2000) {
    throw new HttpError(400, 'INVALID_INPUT', '올바른 연도가 필요합니다.');
  }

  if (!Number.isSafeInteger(teamId) || teamId < 1) {
    throw new HttpError(400, 'INVALID_INPUT', '팀을 골라 주세요.');
  }

  if (!playerName || playerName.length > 50) {
    throw new HttpError(400, 'INVALID_INPUT', '선수 이름을 50자 안으로 입력해 주세요.');
  }

  if (!position || !FOREIGN_PLAYER_POSITIONS.includes(position)) {
    throw new HttpError(400, 'INVALID_INPUT', '포지션을 골라 주세요.');
  }

  return {
    seasonYear,
    teamId,
    playerName,
    position,
    ...parseForeignPlayerDetails(body),
  };
}

function parseGameInput(body: Record<string, unknown>) {
  const gameDate =
    typeof body.gameDate === 'string' ? body.gameDate.trim() : '';
  const stadium = typeof body.stadium === 'string' ? body.stadium.trim() : '';
  const homeTeamId = Number(body.homeTeamId);
  const awayTeamId = Number(body.awayTeamId);
  const status =
    typeof body.status === 'string' ? body.status.trim() : 'scheduled';

  if (
    !gameDate ||
    !stadium ||
    !Number.isSafeInteger(homeTeamId) ||
    !Number.isSafeInteger(awayTeamId)
  ) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      '경기 날짜, 구장, 홈/원정 팀을 입력해주세요.',
    );
  }

  return {
    gameDate,
    stadium,
    homeTeamId,
    awayTeamId,
    homeScore: nullableNumber(body.homeScore),
    awayScore: nullableNumber(body.awayScore),
    status,
    ticketUrl: normalizeExternalHttpUrl(body.ticketUrl, '예매 링크'),
    ticketOpenAt:
      typeof body.ticketOpenAt === 'string' && body.ticketOpenAt.trim()
        ? body.ticketOpenAt.trim()
        : null,
  };
}

adminRouter.get('/summary', async (_req, res, next) => {
  try {
    res.json(await getAdminSummary());
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/users', async (req, res, next) => {
  try {
    res.json({
      items: await listAdminUsers(optionalKeyword(req.query.keyword)),
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch(
  '/users/:userId/role',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const role = req.body?.role;
      if (role !== 'admin' && role !== 'user') {
        throw new HttpError(
          400,
          'INVALID_INPUT',
          '역할은 admin 또는 user만 가능합니다.',
        );
      }

      await updateUserRole(Number(req.params.userId), role);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.patch(
  '/users/:userId/email-verification',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const userId = Number(req.params.userId);
      const { verified } = req.body as { verified?: boolean };

      if (typeof verified !== 'boolean') {
        throw new HttpError(
          400,
          'INVALID_INPUT',
          'verified 값(true/false)이 필요합니다.',
        );
      }

      const user = await findUserById(userId);

      if (!user) {
        throw new HttpError(
          404,
          'USER_NOT_FOUND',
          '사용자를 찾을 수 없습니다.',
        );
      }

      await setUserEmailVerified(userId, verified);
      res.json({ ok: true, verified });
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.delete(
  '/users/:userId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const userId = Number(req.params.userId);

      if (userId === req.user?.id) {
        throw new HttpError(
          400,
          'INVALID_INPUT',
          '자기 자신은 삭제할 수 없습니다.',
        );
      }

      const uploadUrls = await listAdminUserUploadUrls(userId);
      await deleteAdminUser(userId);
      await Promise.all(
        uploadUrls.map((assetUrl) => deleteUploadedFile(assetUrl)),
      );
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.delete(
  '/users/:userId/profile-image',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const profileImageUrl = await clearAdminUserProfileImage(
        Number(req.params.userId),
      );
      await deleteUploadedFile(profileImageUrl);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.get('/posts', async (req, res, next) => {
  try {
    const page = optionalPositiveInteger(req.query.page, 1, 'page');
    const size = Math.min(
      optionalPositiveInteger(req.query.size, 20, 'size'),
      50,
    );
    const category =
      typeof req.query.category === 'string' &&
      ADMIN_POST_CATEGORIES.has(req.query.category)
        ? req.query.category
        : undefined;
    const isPinned =
      req.query.pin === 'pinned'
        ? true
        : req.query.pin === 'unpinned'
          ? false
          : undefined;
    const result = await listAdminPosts({
      keyword: optionalKeyword(req.query.keyword),
      page,
      size,
      category,
      isPinned,
    });

    res.json({
      items: result.items,
      pagination: {
        page,
        size,
        total: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / size)),
      },
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete(
  '/posts/:postId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      await deletePost(Number(req.params.postId));
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.patch(
  '/posts/:postId/moderation',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const category = req.body?.category;
      const requestedPinned = req.body?.isPinned;
      const requestStatus = req.body?.requestStatus;
      const categories = new Set([
        'review',
        'free',
        'info',
        'feature',
        'notice',
      ]);
      const requestStatuses = new Set([
        'received',
        'reviewing',
        'in_progress',
        'completed',
        'deferred',
      ]);

      const hasValidPinnedValue =
        typeof requestedPinned === 'boolean' ||
        requestedPinned === 0 ||
        requestedPinned === 1;

      if (!categories.has(category) || !hasValidPinnedValue) {
        throw new HttpError(
          400,
          'INVALID_INPUT',
          '게시글 분류와 고정 상태를 확인해주세요.',
        );
      }

      const isPinned = requestedPinned === true || requestedPinned === 1;

      const normalizedStatus =
        category === 'feature'
          ? requestStatuses.has(requestStatus)
            ? requestStatus
            : 'received'
          : null;
      const post = await updatePostModeration({
        id: Number(req.params.postId),
        category,
        isPinned,
        requestStatus: normalizedStatus,
      });

      if (!post) {
        throw new HttpError(
          404,
          'POST_NOT_FOUND',
          '게시글을 찾을 수 없습니다.',
        );
      }

      res.json({ post });
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.get('/comments', async (req, res, next) => {
  try {
    res.json({
      items: await listAdminComments(optionalKeyword(req.query.keyword)),
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete(
  '/comments/:commentId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      await deleteComment(Number(req.params.commentId));
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.get('/attendance-records', async (req, res, next) => {
  try {
    res.json({
      items: await listAdminAttendanceRecords(
        optionalKeyword(req.query.keyword),
      ),
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete(
  '/attendance-records/:recordId/photo',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const photoUrl = await clearAdminAttendancePhoto(
        Number(req.params.recordId),
      );
      await deleteUploadedFile(photoUrl);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.delete(
  '/attendance-records/:recordId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const recordId = Number(req.params.recordId);
      const record = await findAttendanceRecordById(recordId);
      await deleteAttendanceRecord(recordId);
      await deleteUploadedFile(record?.photoUrl);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.get('/reports', async (req, res, next) => {
  try {
    const status =
      typeof req.query.status === 'string' && req.query.status
        ? req.query.status
        : undefined;
    res.json({ items: await listAdminReports(status) });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch(
  '/reports/:reportId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const status = req.body?.status;
      const statuses = new Set([
        'pending',
        'reviewing',
        'resolved',
        'dismissed',
      ]);
      if (!statuses.has(status)) {
        throw new HttpError(
          400,
          'INVALID_INPUT',
          '신고 처리 상태를 확인해주세요.',
        );
      }

      await updateContentReport({
        id: Number(req.params.reportId),
        status,
        adminNote: nullableString(req.body?.adminNote),
        resolverUserId: req.user?.id ?? 0,
      });
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.get('/player-cheers', async (req, res, next) => {
  try {
    res.json(
      await listPlayerCheers({
        keyword: optionalKeyword(req.query.keyword),
        teamId: optionalTeamId(req.query.teamId),
        page: optionalPositiveInteger(req.query.page, 1, 'page'),
        rosterScope: rosterScope(req.query.rosterScope),
        size: optionalPositiveInteger(req.query.size, 24, 'size'),
      }),
    );
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/team-cheers', async (_req, res, next) => {
  try {
    res.json({ items: await listTeamCheers() });
  } catch (error) {
    next(error);
  }
});

adminRouter.put(
  '/team-cheers/:teamId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const teamId = Number(req.params.teamId);

      if (!Number.isSafeInteger(teamId) || teamId < 1) {
        throw new HttpError(400, 'INVALID_INPUT', '올바른 팀 ID가 필요합니다.');
      }

      const teamCheer = await findTeamCheerByTeamId(teamId);

      if (!teamCheer) {
        throw new HttpError(404, 'TEAM_NOT_FOUND', '팀을 찾을 수 없습니다.');
      }

      await upsertTeamCheer(parseTeamCheerInput(req.body ?? {}, teamId));
      res.json({ item: await findTeamCheerByTeamId(teamId) });
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.delete(
  '/team-cheers/:teamId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const teamId = Number(req.params.teamId);

      if (!Number.isSafeInteger(teamId) || teamId < 1) {
        throw new HttpError(400, 'INVALID_INPUT', '올바른 팀 ID가 필요합니다.');
      }

      await deleteTeamCheer(teamId);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.put(
  '/player-cheers/:playerId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const playerId = parsePlayerId(req.params.playerId);
      const player = await findPlayerCheerByPlayerId(playerId);

      if (!player) {
        throw new HttpError(
          404,
          'PLAYER_NOT_FOUND',
          '선수를 찾을 수 없습니다.',
        );
      }

      await upsertPlayerCheer(parsePlayerCheerInput(req.body ?? {}, player));
      res.json({ item: await findPlayerCheerByPlayerId(playerId) });
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.delete(
  '/player-cheers/:playerId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const playerId = parsePlayerId(req.params.playerId);
      await deletePlayerCheer(playerId);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.get('/games', async (req, res, next) => {
  try {
    const page = optionalPositiveInteger(req.query.page, 1, 'page');
    const size = Math.min(
      optionalPositiveInteger(req.query.size, 25, 'size'),
      50,
    );
    const status =
      req.query.status === 'scheduled' ||
      req.query.status === 'finished' ||
      req.query.status === 'cancelled'
        ? req.query.status
        : undefined;
    const result = await listAdminGames({ page, size, status });

    res.json({
      items: result.items,
      pagination: {
        page,
        size,
        total: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / size)),
      },
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/games', adminWriteLimit, async (req, res, next) => {
  try {
    const id = await createAdminGame(parseGameInput(req.body ?? {}));
    res.status(201).json({ id });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch('/games/:gameId', adminWriteLimit, async (req, res, next) => {
  try {
    const gameId = Number(req.params.gameId);

    await updateAdminGame({
      id: gameId,
      ...parseGameInput(req.body ?? {}),
    });
    await reconcileAttendanceRecordsForGame(gameId);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/free-agents', async (req, res, next) => {
  try {
    const requestedYear =
      typeof req.query.year === 'string' && req.query.year
        ? Number(req.query.year)
        : null;

    if (
      requestedYear !== null &&
      (!Number.isSafeInteger(requestedYear) || requestedYear < 2000)
    ) {
      throw new HttpError(400, 'INVALID_INPUT', '올바른 연도가 필요합니다.');
    }

    const faYear = requestedYear ?? (await findLatestFreeAgentYear());

    res.json({
      faYear,
      years: await listFreeAgentYears(),
      items: faYear ? await listFreeAgents(faYear) : [],
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch(
  '/free-agents/:freeAgentId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const freeAgentId = Number(req.params.freeAgentId);

      if (!Number.isSafeInteger(freeAgentId) || freeAgentId < 1) {
        throw new HttpError(400, 'INVALID_INPUT', '올바른 FA ID가 필요합니다.');
      }

      const input = parseFreeAgentTermsInput(req.body ?? {});

      if (!(await findFreeAgentById(freeAgentId))) {
        throw new HttpError(404, 'FREE_AGENT_NOT_FOUND', 'FA 선수를 찾을 수 없습니다.');
      }

      await updateFreeAgentTerms(freeAgentId, input);
      // 홈 FA 화면에 바로 보이도록 웹 서버 캐시를 비운다
      await purgeWebCache();

      res.json({ item: await findFreeAgentById(freeAgentId) });
    } catch (error) {
      next(error);
    }
  },
);

/** 스토브리그 외국인 재계약 현황. 연도는 FA 와 같은 스토브리그 연도다. */
adminRouter.get('/foreign-players', async (req, res, next) => {
  try {
    const requestedYear =
      typeof req.query.year === 'string' && req.query.year
        ? Number(req.query.year)
        : null;

    if (
      requestedYear !== null &&
      (!Number.isSafeInteger(requestedYear) || requestedYear < 2000)
    ) {
      throw new HttpError(400, 'INVALID_INPUT', '올바른 연도가 필요합니다.');
    }

    const seasonYear = requestedYear ?? (await findLatestFreeAgentYear());

    res.json({
      seasonYear,
      years: await listFreeAgentYears(),
      items: seasonYear ? await listForeignPlayers(seasonYear) : [],
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/foreign-players', adminWriteLimit, async (req, res, next) => {
  try {
    const input = parseForeignPlayerCreate(req.body ?? {});
    let id: number;

    try {
      id = await createForeignPlayer(input);
    } catch (error) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') {
        throw new HttpError(409, 'FOREIGN_PLAYER_EXISTS', '그 팀에 같은 이름의 외국인 선수가 이미 있습니다.');
      }

      if ((error as { code?: string }).code === 'ER_NO_REFERENCED_ROW_2') {
        throw new HttpError(400, 'INVALID_INPUT', '팀을 찾을 수 없습니다.');
      }

      throw error;
    }

    await purgeWebCache();
    res.status(201).json({ item: await findForeignPlayerById(id) });
  } catch (error) {
    next(error);
  }
});

function parseForeignPlayerId(value: string) {
  const id = Number(value);

  if (!Number.isSafeInteger(id) || id < 1) {
    throw new HttpError(400, 'INVALID_INPUT', '올바른 외국인 선수 ID가 필요합니다.');
  }

  return id;
}

adminRouter.patch(
  '/foreign-players/:foreignPlayerId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const id = parseForeignPlayerId(req.params.foreignPlayerId);
      const input = parseForeignPlayerUpdate(req.body ?? {});

      if (!(await findForeignPlayerById(id))) {
        throw new HttpError(404, 'FOREIGN_PLAYER_NOT_FOUND', '외국인 선수를 찾을 수 없습니다.');
      }

      await updateForeignPlayer(id, input);
      await purgeWebCache();
      res.json({ item: await findForeignPlayerById(id) });
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.delete(
  '/foreign-players/:foreignPlayerId',
  adminWriteLimit,
  async (req, res, next) => {
    try {
      const id = parseForeignPlayerId(req.params.foreignPlayerId);

      if (!(await findForeignPlayerById(id))) {
        throw new HttpError(404, 'FOREIGN_PLAYER_NOT_FOUND', '외국인 선수를 찾을 수 없습니다.');
      }

      await deleteForeignPlayer(id);
      await purgeWebCache();
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

adminRouter.post('/sync-jobs', adminWriteLimit, async (req, res, next) => {
  try {
    const type = req.body?.type;

    if (!isAdminSyncJobType(type)) {
      throw new HttpError(
        400,
        'INVALID_INPUT',
        '올바른 동기화 유형이 필요합니다.',
      );
    }

    let params;
    try {
      params = parseAdminSyncJobParams(req.body ?? {});
    } catch (error) {
      const code = error instanceof Error ? error.message : 'INVALID_INPUT';
      const messages: Record<string, string> = {
        INVALID_DATE: '날짜는 YYYY-MM-DD 형식이어야 합니다.',
        INVALID_YEAR: '연도는 2000~2100 사이여야 합니다.',
        INVALID_MONTH: '월은 1~12 사이여야 합니다.',
        YEAR_REQUIRED_FOR_MONTH: '월을 지정하려면 연도도 함께 필요합니다.',
      };
      throw new HttpError(
        400,
        'INVALID_INPUT',
        messages[code] ?? '동기화 파라미터가 올바르지 않습니다.',
      );
    }

    const result = startSyncJob(type, params);

    if (!result.ok) {
      throw new HttpError(
        409,
        'SYNC_JOB_BUSY',
        '이미 실행 중인 동기화 작업이 있습니다.',
      );
    }

    res.status(202).json({ job: result.job });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/sync-jobs/current', async (_req, res, next) => {
  try {
    res.json({ job: getCurrentSyncJob() });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/sync-jobs/:jobId', async (req, res, next) => {
  try {
    const job = getSyncJob(String(req.params.jobId));

    if (!job) {
      throw new HttpError(
        404,
        'SYNC_JOB_NOT_FOUND',
        '동기화 작업을 찾을 수 없습니다.',
      );
    }

    res.json({ job });
  } catch (error) {
    next(error);
  }
});
