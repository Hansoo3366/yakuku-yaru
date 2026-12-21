import type { RowDataPacket } from 'mysql2';
import { db } from './database.js';
import { env } from './env.js';

async function tableExists(tableName: string) {
  const [rows] = await db.query<(RowDataPacket & { count: number })[]>(
    `SELECT COUNT(*) AS count
     FROM information_schema.tables
     WHERE table_schema = ?
       AND table_name = ?`,
    [env.database.name, tableName],
  );

  return Number(rows[0]?.count ?? 0) > 0;
}

async function columnExists(tableName: string, columnName: string) {
  const [rows] = await db.query<(RowDataPacket & { count: number })[]>(
    `SELECT COUNT(*) AS count
     FROM information_schema.columns
     WHERE table_schema = ?
       AND table_name = ?
       AND column_name = ?`,
    [env.database.name, tableName, columnName],
  );

  return Number(rows[0]?.count ?? 0) > 0;
}

async function indexExists(tableName: string, indexName: string) {
  const [rows] = await db.query<(RowDataPacket & { count: number })[]>(
    `SELECT COUNT(*) AS count
     FROM information_schema.statistics
     WHERE table_schema = ?
       AND table_name = ?
       AND index_name = ?`,
    [env.database.name, tableName, indexName],
  );

  return Number(rows[0]?.count ?? 0) > 0;
}

/**
 * 버전 관리 도입 전까지 부팅마다 돌던 스키마 보강·데이터 보정 전체.
 * 각 단계가 존재 여부를 확인하므로 기존 DB 에서도 한 번 더 돌려도 안전하며, 이후로는 다시 돌지 않는다.
 */
async function migrateBaseline() {
  const hasSessionVersion = await columnExists('users', 'session_version');

  if (!hasSessionVersion) {
    await db.execute(
      `ALTER TABLE users
       ADD COLUMN session_version INT UNSIGNED NOT NULL DEFAULT 0
       AFTER password_hash`,
    );
  }

  const hasRefreshSessions = await tableExists('refresh_sessions');

  if (!hasRefreshSessions) {
    await db.execute(
      `CREATE TABLE refresh_sessions (
         id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         user_id BIGINT UNSIGNED NOT NULL,
         family_id CHAR(36) NOT NULL,
         token_hash CHAR(64) NOT NULL,
         session_version INT UNSIGNED NOT NULL,
         remember_me BOOLEAN NOT NULL DEFAULT FALSE,
         expires_at DATETIME NOT NULL,
         rotated_at DATETIME NULL,
         revoked_at DATETIME NULL,
         replaced_by_session_id BIGINT UNSIGNED NULL,
         created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         PRIMARY KEY (id),
         UNIQUE KEY uq_refresh_sessions_token_hash (token_hash),
         KEY idx_refresh_sessions_user_id (user_id),
         KEY idx_refresh_sessions_family_id (family_id),
         KEY idx_refresh_sessions_expires_at (expires_at),
         KEY idx_refresh_sessions_replacement (replaced_by_session_id),
         CONSTRAINT fk_refresh_sessions_user
           FOREIGN KEY (user_id) REFERENCES users(id)
           ON DELETE CASCADE,
         CONSTRAINT fk_refresh_sessions_replacement
           FOREIGN KEY (replaced_by_session_id) REFERENCES refresh_sessions(id)
           ON DELETE SET NULL
       )`,
    );
  }

  const hasUniqueNicknameIndex = await indexExists(
    'users',
    'uq_users_nickname',
  );

  if (!hasUniqueNicknameIndex) {
    const [duplicateNicknames] = await db.query<
      (RowDataPacket & { nickname: string; count: number })[]
    >(
      `SELECT nickname, COUNT(*) AS count
       FROM users
       GROUP BY nickname
       HAVING COUNT(*) > 1
       LIMIT 1`,
    );

    if (duplicateNicknames.length) {
      throw new Error(
        `닉네임 고유 제약을 추가할 수 없습니다. 중복 닉네임을 먼저 정리해주세요: ${duplicateNicknames[0].nickname}`,
      );
    }

    await db.execute(
      `ALTER TABLE users
       ADD UNIQUE KEY uq_users_nickname (nickname)`,
    );
  }

  const hasWatchType = await columnExists('attendance_records', 'watch_type');

  if (!hasWatchType) {
    await db.execute(
      `ALTER TABLE attendance_records
       ADD COLUMN watch_type VARCHAR(20) NOT NULL DEFAULT 'stadium'
       AFTER game_id`,
    );
  }

  const hasLastModifiedByUserId = await columnExists(
    'attendance_records',
    'last_modified_by_user_id',
  );

  if (!hasLastModifiedByUserId) {
    await db.execute(
      `ALTER TABLE attendance_records
       ADD COLUMN last_modified_by_user_id BIGINT UNSIGNED NULL AFTER user_id`,
    );

    await db.execute(
      `UPDATE attendance_records
       SET last_modified_by_user_id = user_id
       WHERE last_modified_by_user_id IS NULL`,
    );
  }

  const hasTeamTicketUrl = await columnExists('teams', 'ticket_url');

  if (!hasTeamTicketUrl) {
    await db.execute(
      `ALTER TABLE teams
       ADD COLUMN ticket_url VARCHAR(500) NULL AFTER primary_color`,
    );
  }

  const hasGameExternalSource = await columnExists('games', 'external_source');

  if (!hasGameExternalSource) {
    await db.execute(
      `ALTER TABLE games
       ADD COLUMN external_source VARCHAR(20) NULL AFTER status,
       ADD COLUMN external_id VARCHAR(64) NULL AFTER external_source`,
    );

    await db.execute(
      `CREATE UNIQUE INDEX uq_games_external
       ON games (external_source, external_id)`,
    );
  }

  const hasCancellationReason = await columnExists(
    'games',
    'cancellation_reason',
  );

  if (!hasCancellationReason) {
    await db.execute(
      `ALTER TABLE games
       ADD COLUMN cancellation_reason VARCHAR(30) NULL AFTER status`,
    );
  }

  const hasLineupConfirmed = await columnExists('games', 'lineup_confirmed');

  if (!hasLineupConfirmed) {
    await db.execute(
      `ALTER TABLE games
       ADD COLUMN lineup_confirmed BOOLEAN NULL AFTER cancellation_reason`,
    );
  }

  const hasProfileImageUrl = await columnExists('users', 'profile_image_url');

  if (!hasProfileImageUrl) {
    await db.execute(
      `ALTER TABLE users
       ADD COLUMN profile_image_url VARCHAR(500) NULL AFTER nickname`,
    );
  }

  await db.execute(
    `UPDATE attendance_records
     SET photo_url = SUBSTRING(photo_url, LOCATE('/uploads/', photo_url))
     WHERE photo_url IS NOT NULL
       AND photo_url NOT LIKE '/uploads/%'
       AND LOCATE('/uploads/', photo_url) > 0`,
  );

  await db.execute(
    `UPDATE users
     SET profile_image_url = SUBSTRING(profile_image_url, LOCATE('/uploads/', profile_image_url))
     WHERE profile_image_url IS NOT NULL
       AND profile_image_url NOT LIKE '/uploads/%'
       AND LOCATE('/uploads/', profile_image_url) > 0`,
  );

  const hasUserRole = await columnExists('users', 'role');

  if (!hasUserRole) {
    await db.execute(
      `ALTER TABLE users
       ADD COLUMN role VARCHAR(20) NOT NULL DEFAULT 'user' AFTER profile_image_url`,
    );
  }

  await db.execute(
    `UPDATE teams
     SET ticket_url = CASE short_name
       WHEN 'LG' THEN 'https://www.ticketlink.co.kr/sports/137/59'
       WHEN '두산' THEN 'https://nol.yanolja.com/ticket/genre/sports/bears'
       WHEN 'KIA' THEN 'https://www.ticketlink.co.kr/sports/137/58'
       WHEN '삼성' THEN 'https://www.ticketlink.co.kr/sports/137/57'
       WHEN '한화' THEN 'https://www.ticketlink.co.kr/sports/137/63'
       WHEN '롯데' THEN 'https://ticket.giantsclub.com/loginForm.do'
       WHEN 'SSG' THEN 'https://ticket.ssg.com/ticket'
       WHEN 'NC' THEN 'https://ticket.ncdinos.com/games'
       WHEN 'KT' THEN 'https://www.ticketlink.co.kr/sports/137/62'
       WHEN '키움' THEN 'https://nol.yanolja.com/ticket/genre/sports/heroes'
       ELSE ticket_url
     END
     WHERE short_name IN ('LG', '두산', 'KIA', '삼성', '한화', '롯데', 'SSG', 'NC', 'KT', '키움')
       AND (
         ticket_url IS NULL
         OR (
           short_name = '두산'
           AND ticket_url = 'https://ticket.interpark.com/Contents/Sports/GoodsInfo?SportsCode=07001&TeamCode=PB004'
         )
         OR (
           short_name = '키움'
           AND ticket_url = 'https://ticket.interpark.com/Contents/Sports/GoodsInfo?SportsCode=07001&TeamCode=PB003'
         )
       )`,
  );

  const hasTermsAgreedAt = await columnExists('users', 'terms_agreed_at');

  if (!hasTermsAgreedAt) {
    await db.execute(
      `ALTER TABLE users
       ADD COLUMN terms_agreed_at DATETIME NULL AFTER email_verified_at,
       ADD COLUMN privacy_agreed_at DATETIME NULL AFTER terms_agreed_at,
       ADD COLUMN age_confirmed_at DATETIME NULL AFTER privacy_agreed_at`,
    );
  }

  const hasPostCategory = await columnExists('posts', 'category');

  if (!hasPostCategory) {
    await db.execute(
      `ALTER TABLE posts
       ADD COLUMN category VARCHAR(20) NOT NULL DEFAULT 'review' AFTER user_id,
       ADD COLUMN is_pinned BOOLEAN NOT NULL DEFAULT FALSE AFTER content,
       ADD COLUMN request_status VARCHAR(20) NULL AFTER is_pinned,
       ADD INDEX idx_posts_category_pinned_created (category, is_pinned, created_at)`,
    );
  }

  await db.execute(
    `CREATE TABLE IF NOT EXISTS content_reports (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      reporter_user_id BIGINT UNSIGNED NOT NULL,
      target_type VARCHAR(20) NOT NULL,
      target_id BIGINT UNSIGNED NOT NULL,
      reason VARCHAR(30) NOT NULL,
      detail VARCHAR(500) NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      admin_note VARCHAR(500) NULL,
      resolved_by_user_id BIGINT UNSIGNED NULL,
      resolved_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_content_reports_reporter_target (reporter_user_id, target_type, target_id),
      KEY idx_content_reports_status_created (status, created_at),
      CONSTRAINT fk_content_reports_reporter
        FOREIGN KEY (reporter_user_id) REFERENCES users(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_content_reports_resolver
        FOREIGN KEY (resolved_by_user_id) REFERENCES users(id)
        ON DELETE SET NULL
    )`,
  );

  await db.execute(
    `UPDATE games SET ticket_url = NULL
     WHERE ticket_url = 'https://www.ticketlink.co.kr/sports/baseball'`,
  );

  await db.execute(
    `CREATE TABLE IF NOT EXISTS stadium_guides (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      stadium VARCHAR(100) NOT NULL,
      food_summary TEXT NULL,
      parking_summary TEXT NULL,
      map_url VARCHAR(500) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_stadium_guides_stadium (stadium)
    )`,
  );

  await db.execute(
    `CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id BIGINT UNSIGNED NOT NULL,
      token VARCHAR(255) NOT NULL,
      expires_at DATETIME NOT NULL,
      used_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_password_reset_tokens_token (token),
      KEY idx_password_reset_tokens_user_id (user_id),
      CONSTRAINT fk_password_reset_tokens_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON DELETE CASCADE
    )`,
  );

  await db.execute(
    `CREATE TABLE IF NOT EXISTS game_reminders (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id BIGINT UNSIGNED NOT NULL,
      game_id BIGINT UNSIGNED NOT NULL,
      reminder_type VARCHAR(20) NOT NULL DEFAULT 'game_day',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_game_reminders_user_game_type (user_id, game_id, reminder_type),
      KEY idx_game_reminders_game_id (game_id),
      CONSTRAINT fk_game_reminders_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_game_reminders_game
        FOREIGN KEY (game_id) REFERENCES games(id)
        ON DELETE CASCADE
    )`,
  );

  await db.execute(
    `CREATE TABLE IF NOT EXISTS players (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      team_id BIGINT UNSIGNED NOT NULL,
      kbo_player_id VARCHAR(64) NULL,
      name VARCHAR(50) NOT NULL,
      back_number VARCHAR(10) NULL,
      position VARCHAR(20) NULL,
      height_cm INT NULL,
      weight_kg INT NULL,
      throws_hand VARCHAR(10) NULL,
      bats_hand VARCHAR(10) NULL,
      birth_date DATE NULL,
      school VARCHAR(500) NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_players_kbo_player_id (kbo_player_id),
      KEY idx_players_team_id (team_id),
      KEY idx_players_name (name),
      CONSTRAINT fk_players_team
        FOREIGN KEY (team_id) REFERENCES teams(id)
        ON DELETE CASCADE
    )`,
  );

  const hasPlayerHeight = await columnExists('players', 'height_cm');

  if (!hasPlayerHeight) {
    await db.execute(
      `ALTER TABLE players
       ADD COLUMN height_cm INT NULL AFTER position,
       ADD COLUMN weight_kg INT NULL AFTER height_cm`,
    );
  }

  const hasPlayerSchool = await columnExists('players', 'school');

  if (!hasPlayerSchool) {
    await db.execute(
      `ALTER TABLE players
       ADD COLUMN school VARCHAR(500) NULL AFTER birth_date`,
    );
  }

  const hasPlayerProfileImageUrl = await columnExists(
    'players',
    'profile_image_url',
  );

  if (!hasPlayerProfileImageUrl) {
    await db.execute(
      `ALTER TABLE players
       ADD COLUMN profile_image_url VARCHAR(500) NULL AFTER school`,
    );
  }

  const hasPlayerSeasonBattingAvg = await columnExists(
    'players',
    'season_batting_avg',
  );

  if (!hasPlayerSeasonBattingAvg) {
    await db.execute(
      `ALTER TABLE players
       ADD COLUMN season_batting_avg DECIMAL(5,3) NULL AFTER profile_image_url,
       ADD COLUMN season_ops DECIMAL(5,3) NULL AFTER season_batting_avg`,
    );
  }

  await db.execute(
    `CREATE TABLE IF NOT EXISTS game_starting_pitchers (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      game_id BIGINT UNSIGNED NOT NULL,
      team_id BIGINT UNSIGNED NOT NULL,
      player_id BIGINT UNSIGNED NOT NULL,
      is_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
      era DECIMAL(5,2) NULL,
      war DECIMAL(5,2) NULL,
      games INT NULL,
      starter_average_innings VARCHAR(10) NULL,
      quality_starts INT NULL,
      whip DECIMAL(5,2) NULL,
      season_record VARCHAR(50) NULL,
      source VARCHAR(20) NULL,
      synced_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_game_starting_pitchers_game_team (game_id, team_id),
      KEY idx_game_starting_pitchers_player_id (player_id),
      CONSTRAINT fk_game_starting_pitchers_game
        FOREIGN KEY (game_id) REFERENCES games(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_game_starting_pitchers_team
        FOREIGN KEY (team_id) REFERENCES teams(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_game_starting_pitchers_player
        FOREIGN KEY (player_id) REFERENCES players(id)
        ON DELETE CASCADE
    )`,
  );

  const startingPitcherStatColumns = [
    ['era', 'DECIMAL(5,2) NULL AFTER is_confirmed'],
    ['war', 'DECIMAL(5,2) NULL AFTER era'],
    ['games', 'INT NULL AFTER war'],
    ['starter_average_innings', 'VARCHAR(10) NULL AFTER games'],
    ['quality_starts', 'INT NULL AFTER starter_average_innings'],
    ['whip', 'DECIMAL(5,2) NULL AFTER quality_starts'],
    ['season_record', 'VARCHAR(50) NULL AFTER whip'],
  ] as const;

  for (const [columnName, columnSql] of startingPitcherStatColumns) {
    const exists = await columnExists('game_starting_pitchers', columnName);

    if (!exists) {
      await db.execute(
        `ALTER TABLE game_starting_pitchers
         ADD COLUMN ${columnName} ${columnSql}`,
      );
    }
  }

  await db.execute(
    `CREATE TABLE IF NOT EXISTS game_lineups (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      game_id BIGINT UNSIGNED NOT NULL,
      team_id BIGINT UNSIGNED NOT NULL,
      player_id BIGINT UNSIGNED NOT NULL,
      batting_order INT NULL,
      field_position VARCHAR(20) NULL,
      war DECIMAL(5,2) NULL,
      is_starter BOOLEAN NOT NULL DEFAULT TRUE,
      source VARCHAR(20) NULL,
      synced_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_game_lineups_game_team_order (game_id, team_id, batting_order),
      KEY idx_game_lineups_player_id (player_id),
      CONSTRAINT fk_game_lineups_game
        FOREIGN KEY (game_id) REFERENCES games(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_game_lineups_team
        FOREIGN KEY (team_id) REFERENCES teams(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_game_lineups_player
        FOREIGN KEY (player_id) REFERENCES players(id)
        ON DELETE CASCADE
    )`,
  );

  const hasLineupWar = await columnExists('game_lineups', 'war');

  if (!hasLineupWar) {
    await db.execute(
      `ALTER TABLE game_lineups
       ADD COLUMN war DECIMAL(5,2) NULL AFTER field_position`,
    );
  }

  await db.execute(
    `CREATE TABLE IF NOT EXISTS player_cheers (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      player_id BIGINT UNSIGNED NOT NULL,
      title VARCHAR(100) NULL,
      youtube_id VARCHAR(32) NULL,
      youtube_url VARCHAR(500) NULL,
      lyrics TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_player_cheers_player_id (player_id),
      CONSTRAINT fk_player_cheers_player
        FOREIGN KEY (player_id) REFERENCES players(id)
        ON DELETE CASCADE
    )`,
  );

  await db.execute(
    `CREATE TABLE IF NOT EXISTS team_cheers (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      team_id BIGINT UNSIGNED NOT NULL,
      title VARCHAR(100) NULL,
      youtube_id VARCHAR(32) NULL,
      youtube_url VARCHAR(500) NULL,
      lyrics TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_team_cheers_team_id (team_id),
      CONSTRAINT fk_team_cheers_team
        FOREIGN KEY (team_id) REFERENCES teams(id)
        ON DELETE CASCADE
    )`,
  );

  await db.execute(
    `UPDATE player_cheers pc
     JOIN players p ON p.id = pc.player_id
     SET pc.title = CASE
       WHEN p.position LIKE '%투수%' THEN '등장곡'
       ELSE '응원가'
     END
     WHERE pc.title IS NULL
        OR pc.title NOT IN ('등장곡', '응원가')`,
  );

  const hasPlayerCheerYoutubeId = await columnExists(
    'player_cheers',
    'youtube_id',
  );

  if (!hasPlayerCheerYoutubeId) {
    await db.execute(
      `ALTER TABLE player_cheers
       ADD COLUMN youtube_id VARCHAR(32) NULL AFTER title`,
    );
  }

  await db.execute(
    `CREATE TABLE IF NOT EXISTS attendance_companions (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      attendance_record_id BIGINT UNSIGNED NOT NULL,
      user_id BIGINT UNSIGNED NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      responded_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_attendance_companions_record_user (attendance_record_id, user_id),
      KEY idx_attendance_companions_user_id (user_id),
      CONSTRAINT fk_attendance_companions_record
        FOREIGN KEY (attendance_record_id) REFERENCES attendance_records(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_attendance_companions_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON DELETE CASCADE
    )`,
  );

  await db.execute(
    `CREATE TABLE IF NOT EXISTS user_follows (
      follower_user_id BIGINT UNSIGNED NOT NULL,
      followed_user_id BIGINT UNSIGNED NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (follower_user_id, followed_user_id),
      KEY idx_user_follows_followed_created (followed_user_id, created_at),
      CONSTRAINT fk_user_follows_follower
        FOREIGN KEY (follower_user_id) REFERENCES users(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_user_follows_followed
        FOREIGN KEY (followed_user_id) REFERENCES users(id)
        ON DELETE CASCADE,
      CONSTRAINT chk_user_follows_different_users
        CHECK (follower_user_id <> followed_user_id)
    )`,
  );

  const hasCompanionRespondedAt = await columnExists(
    'attendance_companions',
    'responded_at',
  );

  if (!hasCompanionRespondedAt) {
    await db.execute(
      `ALTER TABLE attendance_companions
       ADD COLUMN responded_at DATETIME NULL AFTER status`,
    );
  }

  await db.execute(
    `UPDATE attendance_companions
     SET status = 'pending'
     WHERE status NOT IN ('pending', 'accepted', 'rejected')`,
  );

  await db.execute(
    `CREATE TABLE IF NOT EXISTS attendance_viewer_preferences (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id BIGINT UNSIGNED NOT NULL,
      game_id BIGINT UNSIGNED NOT NULL,
      cheered_team_id BIGINT UNSIGNED NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_attendance_viewer_preferences_user_game (user_id, game_id),
      KEY idx_attendance_viewer_preferences_game_id (game_id),
      KEY idx_attendance_viewer_preferences_cheered_team_id (cheered_team_id),
      CONSTRAINT fk_attendance_viewer_preferences_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_attendance_viewer_preferences_game
        FOREIGN KEY (game_id) REFERENCES games(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_attendance_viewer_preferences_cheered_team
        FOREIGN KEY (cheered_team_id) REFERENCES teams(id)
        ON DELETE CASCADE
    )`,
  );

  await db.execute(
    `CREATE TABLE IF NOT EXISTS notifications (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id BIGINT UNSIGNED NOT NULL,
      actor_user_id BIGINT UNSIGNED NULL,
      attendance_record_id BIGINT UNSIGNED NULL,
      post_id BIGINT UNSIGNED NULL,
      type VARCHAR(50) NOT NULL,
      message VARCHAR(255) NOT NULL,
      read_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_notifications_user_read (user_id, read_at, created_at),
      KEY idx_notifications_attendance_record_id (attendance_record_id),
      KEY idx_notifications_post_id (post_id),
      CONSTRAINT fk_notifications_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_notifications_actor_user
        FOREIGN KEY (actor_user_id) REFERENCES users(id)
        ON DELETE SET NULL,
      CONSTRAINT fk_notifications_attendance_record
        FOREIGN KEY (attendance_record_id) REFERENCES attendance_records(id)
        ON DELETE CASCADE
    )`,
  );

  const hasNotificationPostId = await columnExists('notifications', 'post_id');

  if (!hasNotificationPostId) {
    await db.execute(
      `ALTER TABLE notifications
       ADD COLUMN post_id BIGINT UNSIGNED NULL AFTER attendance_record_id,
       ADD KEY idx_notifications_post_id (post_id)`,
    );
  }

  await db.execute(
    `INSERT INTO stadium_guides (stadium, food_summary, parking_summary, map_url)
     VALUES
       ('잠실야구장', '종합운동장역 주변 분식, 치킨, 맥주 포장 매장이 많습니다. 경기 전에는 새내역 방면 식당도 선택지가 좋습니다.', '종합운동장 부설 주차장은 경기일 혼잡이 심합니다. 대중교통 이용을 권장하고, 차량 이용 시 탄천 주차장과 주변 공영주차장을 함께 확인하세요.', 'https://map.naver.com/p/search/잠실야구장'),
       ('광주-KIA 챔피언스 필드', '구장 주변 상무지구와 광주송정역 방면 식당을 함께 보기 좋습니다. 경기 전후 이동 시간을 고려하세요.', '챔피언스 필드 주차장은 조기 만차 가능성이 높습니다. 임시 주차장 운영 여부와 셔틀 안내를 경기일에 확인하세요.', 'https://map.naver.com/p/search/광주-KIA%20챔피언스%20필드'),
       ('대전 한화생명 볼파크', '대전역, 중앙로, 둔산동 방면 맛집을 경기 일정과 함께 묶어보기 좋습니다.', '구장 인근 교통 통제가 있을 수 있어 공영주차장과 대중교통 동선을 함께 확인하세요.', 'https://map.naver.com/p/search/대전%20한화생명%20볼파크'),
       ('사직야구장', '사직동, 미남역, 동래 방면에 부산식 돼지국밥, 밀면, 치킨 포장 선택지가 많습니다.', '사직종합운동장 주차장은 경기일 혼잡합니다. 주변 공영주차장과 도시철도 이동을 우선 검토하세요.', 'https://map.naver.com/p/search/사직야구장'),
       ('창원 NC파크', '마산회원구와 창동 방면 식당을 함께 보기 좋고, 구장 주변 포장 메뉴도 많습니다.', 'NC파크 주차장은 경기일 빠르게 혼잡해질 수 있습니다. 임시 주차장 안내와 셔틀 정보를 확인하세요.', 'https://map.naver.com/p/search/창원%20NC파크'),
       ('고척스카이돔', '고척돔 주변과 구일역, 개봉역 방면 식당을 함께 찾기 좋습니다. 실내 구장이라 우천 시에도 일정 활용도가 높습니다.', '구장 주차 공간이 제한적입니다. 지하철 1호선 구일역 이용을 권장합니다.', 'https://map.naver.com/p/search/고척스카이돔'),
       ('수원 KT위즈파크', '수원종합운동장 주변과 화서역 방면 식당을 함께 보기 좋습니다.', '종합운동장 주차장은 경기일 혼잡합니다. 대중교통과 주변 공영주차장을 함께 확인하세요.', 'https://map.naver.com/p/search/수원%20KT위즈파크'),
       ('인천 SSG랜더스필드', '문학경기장역 주변 포장 메뉴와 인천터미널 방면 식당을 함께 보기 좋습니다.', '문학경기장 주차장은 경기일 혼잡할 수 있습니다. 지하철 문학경기장역 이용을 권장합니다.', 'https://map.naver.com/p/search/인천%20SSG랜더스필드'),
       ('대구 삼성 라이온즈 파크', '대공원역 주변과 수성구 연호동·시지 방면 식당을 함께 보기 좋습니다. 구장 안 먹거리와 치킨 포장 선택지도 많습니다.', '구장 주차장은 경기일 일찍 혼잡해집니다. 대구 도시철도 2호선 대공원역 이용을 권장하고, 차량 이용 시 주변 공영주차장을 함께 확인하세요.', 'https://map.naver.com/p/search/대구%20삼성%20라이온즈%20파크')
     ON DUPLICATE KEY UPDATE
       food_summary = VALUES(food_summary),
       parking_summary = VALUES(parking_summary),
       map_url = VALUES(map_url)`,
  );

  const hasTeamStandings = await tableExists('team_standings');

  if (!hasTeamStandings) {
    await db.execute(
      `CREATE TABLE team_standings (
         id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         season_year INT NOT NULL,
         rank_date DATE NOT NULL,
         series_id VARCHAR(20) NOT NULL DEFAULT '0',
         team_id BIGINT UNSIGNED NOT NULL,
         rank_position INT NOT NULL,
         games INT NOT NULL,
         wins INT NOT NULL,
         losses INT NOT NULL,
         draws INT NOT NULL,
         win_rate DECIMAL(5, 3) NOT NULL,
         games_behind DECIMAL(4, 1) NOT NULL DEFAULT 0,
         recent_ten VARCHAR(20) NULL,
         streak VARCHAR(20) NULL,
         synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         PRIMARY KEY (id),
         UNIQUE KEY uq_team_standings_snapshot (season_year, rank_date, series_id, team_id),
         KEY idx_team_standings_lookup (season_year, series_id, rank_date),
         CONSTRAINT fk_team_standings_team
           FOREIGN KEY (team_id) REFERENCES teams(id)
           ON DELETE CASCADE
       )`,
    );
  }

  const hasTeamStandingsRecentTen = await columnExists(
    'team_standings',
    'recent_ten',
  );

  if (!hasTeamStandingsRecentTen) {
    await db.execute(
      `ALTER TABLE team_standings
       ADD COLUMN recent_ten VARCHAR(20) NULL AFTER games_behind`,
    );
  }

  const hasTeamStandingsStreak = await columnExists('team_standings', 'streak');

  if (!hasTeamStandingsStreak) {
    await db.execute(
      `ALTER TABLE team_standings
       ADD COLUMN streak VARCHAR(20) NULL AFTER recent_ten`,
    );
  }

  const hasSeasonProjectionSnapshots = await tableExists(
    'season_projection_snapshots',
  );

  if (!hasSeasonProjectionSnapshots) {
    await db.execute(
      `CREATE TABLE season_projection_snapshots (
         id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         season_year INT NOT NULL,
         rank_date DATE NOT NULL,
         series_id VARCHAR(20) NOT NULL DEFAULT '0',
         model_version VARCHAR(80) NOT NULL,
         simulations INT NOT NULL,
         min_games INT NOT NULL,
         remaining_games INT NOT NULL,
         projected_games INT NOT NULL,
         generated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         PRIMARY KEY (id),
         UNIQUE KEY uq_season_projection_snapshot (season_year, rank_date, series_id, model_version),
         KEY idx_season_projection_lookup (season_year, series_id, model_version, rank_date, generated_at)
       )`,
    );
  }

  const hasSeasonProjectionRows = await tableExists('season_projection_rows');

  if (!hasSeasonProjectionRows) {
    await db.execute(
      `CREATE TABLE season_projection_rows (
         id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         snapshot_id BIGINT UNSIGNED NOT NULL,
         team_id BIGINT UNSIGNED NOT NULL,
         playoff_probability DECIMAL(7, 4) NOT NULL DEFAULT 0,
         average_rank DECIMAL(8, 4) NOT NULL,
         average_wins DECIMAL(8, 4) NOT NULL,
         average_draws DECIMAL(8, 4) NOT NULL,
         average_losses DECIMAL(8, 4) NOT NULL,
         expected_win_rate DECIMAL(7, 4) NOT NULL,
         current_win_rate DECIMAL(7, 4) NOT NULL,
         pythagorean_win_rate DECIMAL(7, 4) NOT NULL,
         schedule_adjusted_win_rate DECIMAL(7, 4) NOT NULL,
         current_rank INT NOT NULL,
         PRIMARY KEY (id),
         UNIQUE KEY uq_season_projection_row (snapshot_id, team_id),
         KEY idx_season_projection_rows_team (team_id),
         CONSTRAINT fk_season_projection_rows_snapshot
           FOREIGN KEY (snapshot_id) REFERENCES season_projection_snapshots(id)
           ON DELETE CASCADE,
         CONSTRAINT fk_season_projection_rows_team
           FOREIGN KEY (team_id) REFERENCES teams(id)
           ON DELETE CASCADE
       )`,
    );
  }

  const hasSeasonProjectionRowsPlayoffProbability = await columnExists(
    'season_projection_rows',
    'playoff_probability',
  );

  if (!hasSeasonProjectionRowsPlayoffProbability) {
    await db.execute(
      `ALTER TABLE season_projection_rows
       ADD COLUMN playoff_probability DECIMAL(7, 4) NOT NULL DEFAULT 0
       AFTER team_id`,
    );
  }

  const hasSeasonPostseasonProjectionRows = await tableExists(
    'season_postseason_projection_rows',
  );

  if (!hasSeasonPostseasonProjectionRows) {
    await db.execute(
      `CREATE TABLE season_postseason_projection_rows (
         id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         snapshot_id BIGINT UNSIGNED NOT NULL,
         team_id BIGINT UNSIGNED NOT NULL,
         seed INT NOT NULL,
         average_final_rank DECIMAL(8, 4) NOT NULL,
         korean_series_probability DECIMAL(7, 4) NOT NULL,
         championship_probability DECIMAL(7, 4) NOT NULL,
         pythagorean_win_rate DECIMAL(7, 4) NOT NULL,
         projected_win_rate DECIMAL(7, 4) NOT NULL,
         PRIMARY KEY (id),
         UNIQUE KEY uq_season_postseason_projection_row (snapshot_id, team_id),
         KEY idx_season_postseason_projection_rows_team (team_id),
         CONSTRAINT fk_season_postseason_projection_rows_snapshot
           FOREIGN KEY (snapshot_id) REFERENCES season_projection_snapshots(id)
           ON DELETE CASCADE,
         CONSTRAINT fk_season_postseason_projection_rows_team
           FOREIGN KEY (team_id) REFERENCES teams(id)
           ON DELETE CASCADE
       )`,
    );
  }

  await db.execute(
    `DELETE g
     FROM games g
     WHERE g.external_source IS NULL
       AND g.ticket_url = 'https://www.ticketlink.co.kr/sports/baseball'
       AND (g.game_date, g.home_team_id, g.away_team_id) IN (
         ('2026-06-02 18:30:00', 1, 5),
         ('2026-06-03 18:30:00', 1, 5),
         ('2026-06-04 18:30:00', 1, 5),
         ('2026-06-05 18:30:00', 9, 6),
         ('2026-06-06 17:00:00', 7, 2),
         ('2026-06-07 14:00:00', 3, 8),
         ('2026-06-11 18:30:00', 5, 10),
         ('2026-06-13 17:00:00', 6, 4),
         ('2026-06-14 14:00:00', 10, 1),
         ('2026-06-20 17:00:00', 8, 7),
         ('2026-06-21 14:00:00', 2, 3)
       )
       AND NOT EXISTS (
         SELECT 1
         FROM attendance_records ar
         WHERE ar.game_id = g.id
       )`,
  );

  const hasCheeredTeamId = await columnExists(
    'attendance_records',
    'cheered_team_id',
  );

  if (!hasCheeredTeamId) {
    await db.execute(
      `ALTER TABLE attendance_records
       ADD COLUMN cheered_team_id BIGINT UNSIGNED NULL AFTER watch_type,
       ADD KEY idx_attendance_cheered_team_id (cheered_team_id),
       ADD CONSTRAINT fk_attendance_cheered_team
         FOREIGN KEY (cheered_team_id) REFERENCES teams(id)
         ON DELETE SET NULL`,
    );
  }

  const hasUserStadiumNotes = await tableExists('user_stadium_notes');

  if (!hasUserStadiumNotes) {
    await db.execute(
      `CREATE TABLE user_stadium_notes (
         id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         user_id BIGINT UNSIGNED NOT NULL,
         stadium VARCHAR(100) NOT NULL,
         food_memo TEXT NOT NULL,
         parking_memo TEXT NOT NULL,
         created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         PRIMARY KEY (id),
         UNIQUE KEY uq_user_stadium_notes_user_stadium (user_id, stadium),
         KEY idx_user_stadium_notes_stadium (stadium),
         CONSTRAINT fk_user_stadium_notes_user
           FOREIGN KEY (user_id) REFERENCES users(id)
           ON DELETE CASCADE
       )`,
    );
  } else {
    const hasFoodMemo = await columnExists('user_stadium_notes', 'food_memo');

    if (!hasFoodMemo) {
      await db.execute(
        `ALTER TABLE user_stadium_notes
         ADD COLUMN food_memo TEXT NULL AFTER stadium,
         ADD COLUMN parking_memo TEXT NULL AFTER food_memo`,
      );

      const hasLegacyMemo = await columnExists('user_stadium_notes', 'memo');

      if (hasLegacyMemo) {
        await db.execute(
          `UPDATE user_stadium_notes
           SET food_memo = COALESCE(NULLIF(memo, ''), food_memo, '')`,
        );
        await db.execute(`ALTER TABLE user_stadium_notes DROP COLUMN memo`);
      }

      await db.execute(
        `UPDATE user_stadium_notes
         SET food_memo = COALESCE(food_memo, ''),
             parking_memo = COALESCE(parking_memo, '')`,
      );

      await db.execute(
        `ALTER TABLE user_stadium_notes
         MODIFY COLUMN food_memo TEXT NOT NULL,
         MODIFY COLUMN parking_memo TEXT NOT NULL`,
      );
    }
  }

  const hasStadiumNoteIsPublic = await columnExists(
    'user_stadium_notes',
    'is_public',
  );

  if (!hasStadiumNoteIsPublic) {
    // 구장 정보 페이지에서 다른 팬 메모를 모아 보여준다. 기본 공개, 작성자가 비공개 전환 가능.
    await db.execute(
      `ALTER TABLE user_stadium_notes
       ADD COLUMN is_public BOOLEAN NOT NULL DEFAULT TRUE AFTER parking_memo,
       ADD KEY idx_user_stadium_notes_public (stadium, is_public, updated_at)`,
    );
  }
}

async function dropEmailVerificationTokenUnique() {
  // 6자리 코드는 사용자끼리 겹칠 수 있다. 조회는 이메일+코드로 하므로 전역 고유 제약이 필요 없다.
  if (
    await indexExists(
      'email_verification_tokens',
      'uq_email_verification_tokens_token',
    )
  ) {
    await db.execute(
      `ALTER TABLE email_verification_tokens
       DROP INDEX uq_email_verification_tokens_token`,
    );
  }
}

async function addIndexIfMissing(
  tableName: string,
  indexName: string,
  columns: string,
) {
  if (!(await indexExists(tableName, indexName))) {
    await db.execute(`ALTER TABLE ${tableName} ADD KEY ${indexName} (${columns})`);
  }
}

async function addListQueryIndexes() {
  // 알림 목록: WHERE user_id = ? ORDER BY created_at DESC LIMIT 30
  await addIndexIfMissing(
    'notifications',
    'idx_notifications_user_created',
    'user_id, created_at',
  );
  // 게시글 전체 목록 기본 정렬: ORDER BY is_pinned DESC, created_at DESC
  await addIndexIfMissing(
    'posts',
    'idx_posts_pinned_created',
    'is_pinned, created_at',
  );
  // 사용자별 최근 글·마지막 활동 시각: WHERE user_id = ? ORDER BY is_pinned, created_at / MAX(created_at)
  await addIndexIfMissing(
    'posts',
    'idx_posts_user_pinned_created',
    'user_id, is_pinned, created_at',
  );
}

/** 포스트시즌 대진표용 시리즈 구분과, 끝난 경기의 박스스코어 보관 테이블 */
async function addGameSeriesAndBoxScores() {
  if (!(await columnExists('games', 'kbo_series_id'))) {
    await db.execute(
      `ALTER TABLE games
       ADD COLUMN kbo_series_id VARCHAR(4) NOT NULL DEFAULT '0' AFTER external_id`,
    );
  }

  await addIndexIfMissing('games', 'idx_games_series_date', 'kbo_series_id, game_date');

  await db.execute(
    `CREATE TABLE IF NOT EXISTS game_box_scores (
       game_id BIGINT UNSIGNED NOT NULL,
       payload JSON NOT NULL,
       synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
       created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       PRIMARY KEY (game_id),
       CONSTRAINT fk_game_box_scores_game
         FOREIGN KEY (game_id) REFERENCES games(id)
         ON DELETE CASCADE
     )`,
  );
}

/** 인증번호를 틀린 횟수. 일정 횟수를 넘긴 번호는 더 이상 받지 않는다. */
async function addEmailVerificationFailedAttempts() {
  if (!(await columnExists('email_verification_tokens', 'failed_attempts'))) {
    await db.execute(
      `ALTER TABLE email_verification_tokens
       ADD COLUMN failed_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER used_at`,
    );
  }
}

/**
 * 스토브리그 FA 명단. 명단과 계약 팀은 KBO 선수 이동현황에서 받고,
 * KBO 가 공개하지 않는 계약 조건(기간·금액)은 관리자가 채운다. 금액 단위는 만 원.
 */
async function addFreeAgents() {
  await db.execute(
    `CREATE TABLE IF NOT EXISTS free_agents (
       id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
       fa_year SMALLINT UNSIGNED NOT NULL,
       player_name VARCHAR(50) NOT NULL,
       position VARCHAR(20) NOT NULL,
       previous_team_id BIGINT UNSIGNED NOT NULL,
       player_id BIGINT UNSIGNED NULL,
       qualified_on DATE NOT NULL,
       new_team_id BIGINT UNSIGNED NULL,
       signed_on DATE NULL,
       contract_years TINYINT UNSIGNED NULL,
       total_amount INT UNSIGNED NULL,
       signing_bonus INT UNSIGNED NULL,
       salary_amount INT UNSIGNED NULL,
       incentive_amount INT UNSIGNED NULL,
       note VARCHAR(200) NULL,
       created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       PRIMARY KEY (id),
       UNIQUE KEY uq_free_agents_player (fa_year, player_name, position, previous_team_id),
       CONSTRAINT fk_free_agents_previous_team
         FOREIGN KEY (previous_team_id) REFERENCES teams(id),
       CONSTRAINT fk_free_agents_new_team
         FOREIGN KEY (new_team_id) REFERENCES teams(id),
       CONSTRAINT fk_free_agents_player
         FOREIGN KEY (player_id) REFERENCES players(id)
         ON DELETE SET NULL
     )`,
  );
}

/**
 * KBO 선수 기록 페이지에서 받은 선수 정보·올시즌·최근 10경기·통산 기록.
 * 페이지 구조를 그대로 옮긴 JSON 이라 표 모양이 바뀌어도 마이그레이션 없이 다시 받으면 된다.
 */
async function addKboPlayerRecords() {
  await db.execute(
    `CREATE TABLE IF NOT EXISTS kbo_player_records (
       kbo_player_id VARCHAR(64) NOT NULL,
       role VARCHAR(10) NOT NULL,
       payload JSON NOT NULL,
       synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
       PRIMARY KEY (kbo_player_id)
     )`,
  );
}

/** 2+1년처럼 기본 기간 뒤에 붙는 옵션 기간. 옵션이 없는 계약은 비워 둔다. */
async function addFreeAgentOptionYears() {
  if (!(await columnExists('free_agents', 'option_years'))) {
    await db.execute(
      `ALTER TABLE free_agents
       ADD COLUMN option_years TINYINT UNSIGNED NULL AFTER contract_years`,
    );
  }
}

/** 외국인 계약 금액. 외국인 계약은 달러로 발표하므로 달러 단위로 저장한다. */
/** 프로필 자기소개. 공개 프로필에 보이는 100자 이내 한마디. */
async function addUserBio() {
  if (!(await columnExists('users', 'bio'))) {
    await db.execute(
      'ALTER TABLE users ADD COLUMN bio VARCHAR(100) NULL AFTER profile_image_url',
    );
  }
}

/**
 * 선수 카드 컬렉션. 은퇴·이적 선수도 담을 수 있게 players 테이블에 묶지 않고,
 * 담을 때의 KBO 정보(이름·마지막 팀·포지션·사진)를 그대로 저장한다.
 * variant는 같은 선수의 시즌 카드("2017")와 통산 카드("career")를 구분한다.
 * 담을 때의 기록(overall·games·stats_json)도 같이 저장해 KBO가 안 될 때도 카드가 보인다.
 */
async function addPlayerCards() {
  await db.execute(
    `CREATE TABLE IF NOT EXISTS user_player_cards (
       user_id BIGINT UNSIGNED NOT NULL,
       kbo_player_id VARCHAR(64) NOT NULL,
       variant VARCHAR(20) NOT NULL,
       season SMALLINT UNSIGNED NULL,
       player_name VARCHAR(50) NOT NULL,
       team_label VARCHAR(20) NULL,
       team_id BIGINT UNSIGNED NULL,
       position VARCHAR(20) NULL,
       back_number VARCHAR(10) NULL,
       birth_date DATE NULL,
       profile_image_url VARCHAR(500) NULL,
       is_retired BOOLEAN NOT NULL DEFAULT FALSE,
       overall TINYINT UNSIGNED NULL,
       games INT UNSIGNED NOT NULL DEFAULT 0,
       stats_json JSON NULL,
       featured_order TINYINT UNSIGNED NULL,
       acquired_via VARCHAR(20) NOT NULL DEFAULT 'search',
       created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
       PRIMARY KEY (user_id, kbo_player_id, variant),
       KEY idx_user_player_cards_player (kbo_player_id),
       KEY idx_user_player_cards_featured (user_id, featured_order),
       CONSTRAINT fk_user_player_cards_user
         FOREIGN KEY (user_id) REFERENCES users(id)
         ON DELETE CASCADE,
       CONSTRAINT fk_user_player_cards_team
         FOREIGN KEY (team_id) REFERENCES teams(id)
         ON DELETE SET NULL
     )`,
  );

  // 선수마다 시즌·통산 카드 목록(기록·그해 사진) 캐시. 여러 사람이 같이 쓴다.
  await db.execute(
    `CREATE TABLE IF NOT EXISTS kbo_player_card_seasons (
       kbo_player_id VARCHAR(64) NOT NULL PRIMARY KEY,
       role VARCHAR(10) NOT NULL,
       cards_json JSON NOT NULL,
       fetched_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
     )`,
  );
}

async function addForeignPlayerAmounts() {
  for (const column of [
    'total_amount',
    'signing_bonus',
    'salary_amount',
    'incentive_amount',
  ]) {
    if (!(await columnExists('foreign_players', column))) {
      await db.execute(
        `ALTER TABLE foreign_players ADD COLUMN ${column} INT UNSIGNED NULL AFTER from_club`,
      );
    }
  }
}

/**
 * 스토브리그 외국인 선수 재계약 현황. 지난 시즌 뛴 외국인(아시아쿼터 포함)을 KBO 출전 기록으로 채우고,
 * 재계약·결별은 KBO 자유계약선수 공시와 관리자 입력으로, 새 외국인은 관리자가 넣는다.
 */
async function addForeignPlayersAndFaCompensations() {
  await db.execute(
    `CREATE TABLE IF NOT EXISTS foreign_players (
       id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
       season_year SMALLINT UNSIGNED NOT NULL,
       team_id BIGINT UNSIGNED NOT NULL,
       player_id BIGINT UNSIGNED NULL,
       player_name VARCHAR(50) NOT NULL,
       position VARCHAR(20) NOT NULL,
       status VARCHAR(16) NOT NULL DEFAULT 'pending',
       status_on DATE NULL,
       from_club VARCHAR(100) NULL,
       note VARCHAR(200) NULL,
       created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       PRIMARY KEY (id),
       UNIQUE KEY uq_foreign_players_player (season_year, team_id, player_name),
       CONSTRAINT fk_foreign_players_team
         FOREIGN KEY (team_id) REFERENCES teams(id),
       CONSTRAINT fk_foreign_players_player
         FOREIGN KEY (player_id) REFERENCES players(id)
         ON DELETE SET NULL
     )`,
  );

  // FA 를 내준 팀이 받아 오는 보상선수. KBO 선수 이동현황 'FA 보상선수' 그대로다.
  await db.execute(
    `CREATE TABLE IF NOT EXISTS fa_compensations (
       id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
       fa_year SMALLINT UNSIGNED NOT NULL,
       player_name VARCHAR(50) NOT NULL,
       position VARCHAR(20) NOT NULL,
       from_team_id BIGINT UNSIGNED NOT NULL,
       to_team_id BIGINT UNSIGNED NOT NULL,
       player_id BIGINT UNSIGNED NULL,
       moved_on DATE NOT NULL,
       created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       PRIMARY KEY (id),
       UNIQUE KEY uq_fa_compensations_player (fa_year, player_name, from_team_id, to_team_id),
       CONSTRAINT fk_fa_compensations_from_team
         FOREIGN KEY (from_team_id) REFERENCES teams(id),
       CONSTRAINT fk_fa_compensations_to_team
         FOREIGN KEY (to_team_id) REFERENCES teams(id),
       CONSTRAINT fk_fa_compensations_player
         FOREIGN KEY (player_id) REFERENCES players(id)
         ON DELETE SET NULL
     )`,
  );
}

type Migration = {
  /** 한 번 적용되면 schema_migrations 에 기록된다. 이미 배포된 id 는 바꾸지 않는다. */
  id: string;
  up: () => Promise<void>;
};

/**
 * 새 스키마 변경은 맨 뒤에 추가한다. 적용된 마이그레이션은 수정하지 말고 새 항목으로 고친다.
 * db/init/001_schema.sql 은 새 DB 의 출발점일 뿐이며, 이후 변경은 여기에 쌓인다.
 */
const MIGRATIONS: readonly Migration[] = [
  { id: '0001_baseline', up: migrateBaseline },
  {
    id: '0002_email_verification_token_not_unique',
    up: dropEmailVerificationTokenUnique,
  },
  { id: '0003_list_query_indexes', up: addListQueryIndexes },
  { id: '0004_game_series_and_box_scores', up: addGameSeriesAndBoxScores },
  {
    id: '0005_email_verification_failed_attempts',
    up: addEmailVerificationFailedAttempts,
  },
  { id: '0006_free_agents', up: addFreeAgents },
  { id: '0007_kbo_player_records', up: addKboPlayerRecords },
  { id: '0008_free_agent_option_years', up: addFreeAgentOptionYears },
  {
    id: '0009_foreign_players_and_fa_compensations',
    up: addForeignPlayersAndFaCompensations,
  },
  { id: '0010_foreign_player_amounts', up: addForeignPlayerAmounts },
  { id: '0011_user_bio', up: addUserBio },
  { id: '0012_player_cards', up: addPlayerCards },
];

const MIGRATION_LOCK_NAME = 'yakuku_yaru_migrations';
const MIGRATION_LOCK_TIMEOUT_SECONDS = 120;

/**
 * API 서버와 동기화 스크립트가 시작할 때 호출한다. 적용된 마이그레이션은 건너뛰므로 평소에는 조회 한 번으로 끝난다.
 * 여러 프로세스가 동시에 시작해도 DB 잠금으로 한 번에 하나만 적용한다.
 */
export async function runMigrations() {
  const connection = await db.getConnection();

  try {
    const [lockRows] = await connection.query<
      (RowDataPacket & { acquired: number | null })[]
    >('SELECT GET_LOCK(?, ?) AS acquired', [
      MIGRATION_LOCK_NAME,
      MIGRATION_LOCK_TIMEOUT_SECONDS,
    ]);

    if (Number(lockRows[0]?.acquired) !== 1) {
      throw new Error(
        `마이그레이션 잠금을 ${MIGRATION_LOCK_TIMEOUT_SECONDS}초 안에 얻지 못했습니다.`,
      );
    }

    try {
      await connection.query(
        `CREATE TABLE IF NOT EXISTS schema_migrations (
           id VARCHAR(100) NOT NULL,
           applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
           PRIMARY KEY (id)
         )`,
      );

      const [appliedRows] = await connection.query<
        (RowDataPacket & { id: string })[]
      >('SELECT id FROM schema_migrations');
      const applied = new Set(appliedRows.map((row) => row.id));

      for (const migration of MIGRATIONS) {
        if (applied.has(migration.id)) {
          continue;
        }

        console.log(`[migrations] ${migration.id} 적용 중`);
        await migration.up();
        await connection.query('INSERT INTO schema_migrations (id) VALUES (?)', [
          migration.id,
        ]);
      }
    } finally {
      await connection.query('SELECT RELEASE_LOCK(?)', [MIGRATION_LOCK_NAME]);
    }
  } finally {
    connection.release();
  }
}
