'use client';

import { useMutation } from '@tanstack/react-query';
import { useMemo, useState, type FormEvent } from 'react';
import {
  createAdminForeignPlayer,
  deleteAdminForeignPlayer,
  updateAdminForeignPlayer,
} from '@/lib/admin-api';
import type {
  ForeignPlayer,
  ForeignPlayerStatus,
  Team,
} from '@/lib/baseball-api';
import {
  formatDollars,
  formatForeignPlayerBreakdown,
  formatForeignPlayerDeal,
} from '@/lib/fa-amount';
import { getPlayerProfileImageSrc } from '@/lib/player-image';
import { useTeamsQuery } from '@/lib/queries';
import {
  useAdminForeignPlayersQuery,
  useAdminToken,
  useInvalidateAdmin,
} from '@/lib/queries/admin';
import { AdminDialog } from '../_components/AdminDialog';
import { errorMessage, useAdminFeedback } from '../_components/feedback';
import {
  Avatar,
  Chip,
  FilterSelect,
  listState,
  PanelHeading,
  ResultCount,
  SearchBox,
  Segmented,
  TeamName,
  Toolbar,
} from '../_components/ui';

type StatusFilter = 'all' | ForeignPlayerStatus;

const STATUS_LABEL: Record<ForeignPlayerStatus, string> = {
  pending: '미정',
  re_signed: '재계약',
  released: '결별',
  new: '새 외국인',
};

const STATUS_TONE = {
  pending: 'warning',
  re_signed: 'success',
  released: 'danger',
  new: 'info',
} as const;

const POSITIONS = ['투수', '포수', '내야수', '외야수', '지명타자'];

type AmountKey =
  | 'signingBonus'
  | 'salaryAmount'
  | 'incentiveAmount'
  | 'totalAmount';

/** 금액은 만·달러 두 칸으로 받는다. 47만 5,000달러 → { man: '47', dollar: '5000' } */
type Dollars = { man: string; dollar: string };

const AMOUNT_FIELDS: { key: Exclude<AmountKey, 'totalAmount'>; label: string }[] =
  [
    { key: 'signingBonus', label: '계약금' },
    { key: 'salaryAmount', label: '연봉' },
    { key: 'incentiveAmount', label: '인센티브' },
  ];

/** 수정·추가 폼에서 함께 쓰는 칸 */
type DetailsForm = {
  statusOn: string;
  fromClub: string;
  note: string;
  amounts: Record<AmountKey, Dollars>;
};

function toDollarsForm(amount: number | null): Dollars {
  if (amount == null) return { man: '', dollar: '' };
  const man = Math.floor(amount / 10000);
  const dollar = amount % 10000;
  return { man: man ? String(man) : '', dollar: dollar ? String(dollar) : '' };
}

/** 빈 칸이면 null, 숫자가 아니거나 달러 칸이 9999를 넘으면 NaN */
function dollarsToAmount({ man, dollar }: Dollars) {
  if (man.trim() === '' && dollar.trim() === '') return null;
  const manValue = man.trim() === '' ? 0 : Number(man);
  const dollarValue = dollar.trim() === '' ? 0 : Number(dollar);

  if (
    !Number.isInteger(manValue) ||
    !Number.isInteger(dollarValue) ||
    manValue < 0 ||
    dollarValue < 0 ||
    dollarValue > 9999
  ) {
    return Number.NaN;
  }

  return manValue * 10000 + dollarValue;
}

function emptyDetailsForm(): DetailsForm {
  return {
    statusOn: '',
    fromClub: '',
    note: '',
    amounts: {
      signingBonus: toDollarsForm(null),
      salaryAmount: toDollarsForm(null),
      incentiveAmount: toDollarsForm(null),
      totalAmount: toDollarsForm(null),
    },
  };
}

function toDetailsForm(player: ForeignPlayer): DetailsForm {
  return {
    statusOn: player.statusOn ?? '',
    fromClub: player.fromClub ?? '',
    note: player.note ?? '',
    amounts: {
      signingBonus: toDollarsForm(player.signingBonus),
      salaryAmount: toDollarsForm(player.salaryAmount),
      incentiveAmount: toDollarsForm(player.incentiveAmount),
      totalAmount: toDollarsForm(player.totalAmount),
    },
  };
}

function toDetailsInput(form: DetailsForm) {
  return {
    statusOn: form.statusOn || null,
    fromClub: form.fromClub.trim() || null,
    totalAmount: dollarsToAmount(form.amounts.totalAmount),
    signingBonus: dollarsToAmount(form.amounts.signingBonus),
    salaryAmount: dollarsToAmount(form.amounts.salaryAmount),
    incentiveAmount: dollarsToAmount(form.amounts.incentiveAmount),
    note: form.note.trim() || null,
  };
}

/** 금액 칸에 잘못된 값이 있으면 안내 문구 */
function amountError(form: DetailsForm) {
  const input = toDetailsInput(form);
  const amounts = [
    input.totalAmount,
    input.signingBonus,
    input.salaryAmount,
    input.incentiveAmount,
  ];

  return amounts.some((value) => value != null && Number.isNaN(value))
    ? '금액은 만·달러 칸에 0 이상의 정수로 넣어 주세요. 달러 칸은 9999까지입니다. 예: 47만 5,000달러 → 47만 5000'
    : '';
}

export function ForeignPlayersTab() {
  const [year, setYear] = useState<number | null>(null);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [teamId, setTeamId] = useState('all');
  const [editing, setEditing] = useState<ForeignPlayer | null>(null);
  const [adding, setAdding] = useState(false);
  const foreignPlayersQuery = useAdminForeignPlayersQuery(year);
  const teamsQuery = useTeamsQuery();
  const teams = useMemo(() => teamsQuery.data?.items ?? [], [teamsQuery.data]);
  const teamColors = useMemo(
    () => new Map(teams.map((team) => [team.id, team.primaryColor])),
    [teams],
  );
  const data = foreignPlayersQuery.data;
  const allItems = data?.items ?? [];
  const count = (value: ForeignPlayerStatus) =>
    allItems.filter((item) => item.status === value).length;
  const items = allItems.filter(
    (item) =>
      (status === 'all' || item.status === status) &&
      (teamId === 'all' || String(item.team.id) === teamId) &&
      (!keyword || item.playerName.includes(keyword)),
  );

  const state = listState({
    ...foreignPlayersQuery,
    isEmpty: !items.length,
    empty: {
      title: allItems.length
        ? '조건에 맞는 외국인 선수가 없습니다'
        : '외국인 명단이 아직 없습니다',
      description: allItems.length
        ? undefined
        : '데이터 갱신 탭에서 FA 명단·계약을 실행하면 지난 시즌 외국인이 채워집니다.',
    },
  });

  return (
    <section className="admin-panel">
      <PanelHeading
        actions={
          data?.seasonYear ? (
            <button
              className="btn btn-primary"
              onClick={() => setAdding(true)}
              type="button"
            >
              새 외국인 추가
            </button>
          ) : null
        }
        description="지난 시즌 뛴 외국인(아시아쿼터 포함)은 KBO 출전 기록으로 채우고, 시즌이 끝난 뒤 자유계약선수 공시가 나면 결별로 바뀝니다. 시즌 중 방출된 선수는 넣지 않습니다. 재계약·새 외국인과 계약 금액(달러)은 여기서 넣습니다."
        title="외국인 FA"
      />
      <Toolbar>
        {data?.years.length ? (
          <Segmented
            label="스토브리그"
            onChange={(value) => setYear(Number(value))}
            options={data.years.map((item) => ({
              value: String(item),
              label: `${item} 겨울`,
            }))}
            value={String(data.seasonYear ?? '')}
          />
        ) : null}
        <Segmented
          label="상태"
          onChange={setStatus}
          options={[
            { value: 'all', label: '전체', count: allItems.length },
            { value: 'pending', label: '미정', count: count('pending') },
            { value: 're_signed', label: '재계약', count: count('re_signed') },
            { value: 'released', label: '결별', count: count('released') },
            { value: 'new', label: '새 외국인', count: count('new') },
          ]}
          value={status}
        />
        <FilterSelect
          label="팀"
          onChange={setTeamId}
          options={[
            { value: 'all', label: '전체 팀' },
            ...teams.map((team) => ({
              value: String(team.id),
              label: team.shortName,
            })),
          ]}
          value={teamId}
        />
        <SearchBox
          label="선수 이름 검색"
          onSearch={setKeyword}
          placeholder="선수 이름"
        />
        <ResultCount
          fetching={
            foreignPlayersQuery.isFetching && !foreignPlayersQuery.isPending
          }
          total={items.length}
          unit="명"
        />
      </Toolbar>

      {state ?? (
        <div className="admin-table-wrap">
          <table className="admin-table admin-table--free-agents">
            <thead>
              <tr>
                <th scope="col">선수</th>
                <th scope="col">팀</th>
                <th scope="col">상태</th>
                <th scope="col">계약</th>
                <th className="is-actions" scope="col">
                  <span className="sr-only">수정</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((player) => (
                <tr key={player.id}>
                  <td className="is-primary">
                    <span className="admin-person">
                      <Avatar
                        name={player.playerName}
                        src={
                          player.profileImageUrl
                            ? getPlayerProfileImageSrc(player.profileImageUrl)
                            : null
                        }
                      />
                      <span>
                        <strong>{player.playerName}</strong>
                        <small>
                          {player.position}
                          {player.fromClub ? ` · 前 ${player.fromClub}` : ''}
                        </small>
                      </span>
                    </span>
                  </td>
                  <td data-label="팀">
                    <TeamName
                      color={teamColors.get(player.team.id)}
                      name={player.team.shortName}
                    />
                  </td>
                  <td data-label="상태">
                    <span className="admin-fa-signed">
                      <Chip tone={STATUS_TONE[player.status]}>
                        {STATUS_LABEL[player.status]}
                      </Chip>
                      {player.statusOn ? <small>{player.statusOn}</small> : null}
                    </span>
                  </td>
                  <ContractCell player={player} />
                  <td className="is-actions">
                    <button
                      aria-label={`${player.playerName} 수정`}
                      className="admin-row-btn"
                      onClick={() => setEditing(player)}
                      type="button"
                    >
                      수정
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing ? (
        <ForeignPlayerEditor
          key={editing.id}
          onClose={() => setEditing(null)}
          player={editing}
        />
      ) : null}
      {adding && data?.seasonYear ? (
        <ForeignPlayerCreator
          onClose={() => setAdding(false)}
          seasonYear={data.seasonYear}
          teams={teams}
        />
      ) : null}
    </section>
  );
}

/** 목록의 계약 칸: "100만 달러" + 세부 항목 · 메모 */
function ContractCell({ player }: { player: ForeignPlayer }) {
  const deal = formatForeignPlayerDeal(player);
  const detail = [formatForeignPlayerBreakdown(player), player.note]
    .filter(Boolean)
    .join(' · ');

  if (!deal && !detail) {
    return (
      <td className="is-empty" data-label="계약">
        <span className="admin-muted">-</span>
      </td>
    );
  }

  return (
    <td data-label="계약">
      <span className="admin-fa-deal">
        {deal ? <strong>{deal}</strong> : null}
        {detail ? <small>{detail}</small> : null}
      </span>
    </td>
  );
}

/** 만 · 달러 두 칸 입력 */
function DollarsInput({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: Dollars;
  onChange: (value: Dollars) => void;
  placeholder?: Dollars;
}) {
  return (
    <span className="fa-editor__money-inputs">
      <span className="fa-editor__unit">
        <input
          aria-label={`${label} 만 달러`}
          className="admin-input admin-input--num"
          inputMode="numeric"
          min={0}
          onChange={(event) => onChange({ ...value, man: event.target.value })}
          placeholder={placeholder?.man || '0'}
          step={1}
          type="number"
          value={value.man}
        />
        <i aria-hidden="true">만</i>
      </span>
      <span className="fa-editor__unit is-man">
        <input
          aria-label={`${label} 달러`}
          className="admin-input admin-input--num"
          inputMode="numeric"
          max={9999}
          min={0}
          onChange={(event) =>
            onChange({ ...value, dollar: event.target.value })
          }
          placeholder={placeholder?.dollar || '0'}
          step={1}
          type="number"
          value={value.dollar}
        />
        <i aria-hidden="true">달러</i>
      </span>
    </span>
  );
}

/** 계약금 · 연봉 · 인센티브 · 총액 (달러) */
function AmountFields({
  form,
  onChange,
}: {
  form: DetailsForm;
  onChange: (form: DetailsForm) => void;
}) {
  const update = (key: AmountKey, value: Dollars) =>
    onChange({ ...form, amounts: { ...form.amounts, [key]: value } });
  const parts = AMOUNT_FIELDS.map((field) =>
    dollarsToAmount(form.amounts[field.key]),
  ).filter((value): value is number => value != null && !Number.isNaN(value));
  const partsSum = parts.length
    ? parts.reduce((sum, value) => sum + value, 0)
    : null;
  const total = dollarsToAmount(form.amounts.totalAmount);

  return (
    <section className="fa-editor__section">
      <h3>
        계약 금액 <small>달러 기준 · 47만 5,000달러 → 47만 5000</small>
      </h3>
      <div className="fa-editor__money">
        {AMOUNT_FIELDS.map((field) => (
          <div className="fa-editor__money-row" key={field.key}>
            <span>{field.label}</span>
            <DollarsInput
              label={field.label}
              onChange={(value) => update(field.key, value)}
              value={form.amounts[field.key]}
            />
          </div>
        ))}
        <div className="fa-editor__money-row is-total">
          <span>총액</span>
          <DollarsInput
            label="총액"
            onChange={(value) => update('totalAmount', value)}
            placeholder={partsSum ? toDollarsForm(partsSum) : undefined}
            value={form.amounts.totalAmount}
          />
        </div>
        <p className="fa-editor__hint">
          {total != null
            ? '발표된 총액을 그대로 씁니다.'
            : partsSum
              ? `총액을 비우면 세 항목 합계 ${formatDollars(partsSum)} 달러로 보여요.`
              : '발표된 항목만 채우면 됩니다.'}
        </p>
      </div>
    </section>
  );
}

/** 발표일 · 직전 소속 · 금액 · 메모 칸 */
function DetailsFields({
  form,
  showsFromClub,
  onChange,
}: {
  form: DetailsForm;
  showsFromClub: boolean;
  onChange: (form: DetailsForm) => void;
}) {
  return (
    <>
      <div className="fa-editor__row">
        <label className="admin-field">
          <span>발표일 (선택)</span>
          <input
            className="admin-input"
            onChange={(event) =>
              onChange({ ...form, statusOn: event.target.value })
            }
            type="date"
            value={form.statusOn}
          />
        </label>
        {showsFromClub ? (
          <label className="admin-field">
            <span>직전 소속 (선택)</span>
            <input
              autoComplete="off"
              className="admin-input"
              maxLength={100}
              onChange={(event) =>
                onChange({ ...form, fromClub: event.target.value })
              }
              placeholder="예: 피츠버그 파이리츠"
              value={form.fromClub}
            />
          </label>
        ) : null}
      </div>
      <AmountFields form={form} onChange={onChange} />
      <label className="admin-field">
        <span>메모 (선택)</span>
        <input
          autoComplete="off"
          className="admin-input"
          maxLength={200}
          onChange={(event) => onChange({ ...form, note: event.target.value })}
          placeholder="예: 보장 80만 · 옵션 2년"
          value={form.note}
        />
      </label>
    </>
  );
}

function ForeignPlayerEditor({
  player,
  onClose,
}: {
  player: ForeignPlayer;
  onClose: () => void;
}) {
  const token = useAdminToken();
  const invalidate = useInvalidateAdmin();
  const { confirm, notify, notifyError } = useAdminFeedback();
  const [status, setStatus] = useState<ForeignPlayerStatus>(player.status);
  const [form, setForm] = useState<DetailsForm>(() => toDetailsForm(player));
  const [formError, setFormError] = useState('');
  const isNew = player.status === 'new';

  const saveMutation = useMutation({
    mutationFn: () =>
      updateAdminForeignPlayer(
        player.id,
        { status, ...toDetailsInput(form) },
        token,
      ),
    onSuccess: () => {
      notify(`${player.playerName} 정보를 저장했습니다.`);
      onClose();
      return invalidate(['admin', 'foreign-players'], ['free-agents']);
    },
    onError: (error) => {
      setFormError(errorMessage(error, '저장하지 못했습니다.'));
      notifyError(error, '저장하지 못했습니다.');
    },
  });
  const deleteMutation = useMutation({
    mutationFn: () => deleteAdminForeignPlayer(player.id, token),
    onSuccess: () => {
      notify(`${player.playerName}을(를) 명단에서 지웠습니다.`);
      onClose();
      return invalidate(['admin', 'foreign-players'], ['free-agents']);
    },
    onError: (error) => notifyError(error, '지우지 못했습니다.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const error = amountError(form);
    setFormError(error);
    if (!error) saveMutation.mutate();
  }

  return (
    <AdminDialog
      dismissOnBackdrop={false}
      eyebrow="외국인 FA"
      footer={
        <>
          <button
            className="btn btn-secondary"
            disabled={deleteMutation.isPending}
            onClick={async () => {
              if (
                await confirm({
                  title: `${player.playerName}을(를) 명단에서 지울까요?`,
                  description: isNew
                    ? '새 외국인 영입 소식이 홈에서 사라집니다.'
                    : '외국인이 아닌 선수가 잘못 들어왔을 때만 지우세요. 다시 자동으로 채워지지 않습니다.',
                  confirmLabel: '지우기',
                })
              ) {
                deleteMutation.mutate();
              }
            }}
            type="button"
          >
            명단에서 지우기
          </button>
          <button className="btn btn-secondary" onClick={onClose} type="button">
            취소
          </button>
          <button
            className="btn btn-primary"
            disabled={saveMutation.isPending}
            form="admin-foreign-player-form"
            type="submit"
          >
            {saveMutation.isPending ? '저장 중' : '저장'}
          </button>
        </>
      }
      onClose={onClose}
      open
      title={player.playerName}
    >
      <form
        className="fa-editor"
        id="admin-foreign-player-form"
        onSubmit={handleSubmit}
      >
        <div className="fa-editor__player">
          <Avatar
            name={player.playerName}
            src={
              player.profileImageUrl
                ? getPlayerProfileImageSrc(player.profileImageUrl)
                : null
            }
          />
          <span>
            <strong>{player.playerName}</strong>
            <small>
              {player.team.name} · {player.position}
            </small>
          </span>
        </div>

        {isNew ? null : (
          <section className="fa-editor__section">
            <h3>재계약</h3>
            <div
              aria-label="재계약 상태"
              className="fa-editor__choice"
              role="radiogroup"
            >
              {(['pending', 're_signed', 'released'] as const).map((value) => (
                <button
                  aria-checked={status === value}
                  className={status === value ? 'is-active' : undefined}
                  key={value}
                  onClick={() => setStatus(value)}
                  role="radio"
                  type="button"
                >
                  {STATUS_LABEL[value]}
                </button>
              ))}
            </div>
          </section>
        )}

        <DetailsFields
          form={form}
          onChange={setForm}
          showsFromClub={isNew}
        />

        <p className="fa-editor__note">
          KBO 자유계약선수 공시가 나면 미정인 선수만 결별로 바뀝니다. 직접 고른
          상태는 그대로 둡니다.
        </p>

        {formError ? (
          <p className="form-error" role="alert">
            {formError}
          </p>
        ) : null}
      </form>
    </AdminDialog>
  );
}

function ForeignPlayerCreator({
  seasonYear,
  teams,
  onClose,
}: {
  seasonYear: number;
  teams: Team[];
  onClose: () => void;
}) {
  const token = useAdminToken();
  const invalidate = useInvalidateAdmin();
  const { notify, notifyError } = useAdminFeedback();
  const [teamId, setTeamId] = useState(teams[0] ? String(teams[0].id) : '');
  const [playerName, setPlayerName] = useState('');
  const [position, setPosition] = useState(POSITIONS[0]);
  const [form, setForm] = useState<DetailsForm>(emptyDetailsForm);
  const [formError, setFormError] = useState('');

  const createMutation = useMutation({
    mutationFn: () =>
      createAdminForeignPlayer(
        {
          seasonYear,
          teamId: Number(teamId),
          playerName: playerName.trim(),
          position,
          ...toDetailsInput(form),
        },
        token,
      ),
    onSuccess: () => {
      notify(`${playerName.trim()}을(를) 새 외국인으로 넣었습니다.`);
      onClose();
      return invalidate(['admin', 'foreign-players'], ['free-agents']);
    },
    onError: (error) => {
      setFormError(errorMessage(error, '넣지 못했습니다.'));
      notifyError(error, '넣지 못했습니다.');
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!playerName.trim()) {
      setFormError('선수 이름을 입력해 주세요.');
      return;
    }

    const error = amountError(form);
    setFormError(error);
    if (!error) createMutation.mutate();
  }

  return (
    <AdminDialog
      dismissOnBackdrop={false}
      eyebrow={`${seasonYear} 겨울`}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose} type="button">
            취소
          </button>
          <button
            className="btn btn-primary"
            disabled={createMutation.isPending}
            form="admin-foreign-player-create-form"
            type="submit"
          >
            {createMutation.isPending ? '넣는 중' : '넣기'}
          </button>
        </>
      }
      onClose={onClose}
      open
      title="새 외국인 추가"
    >
      <form
        className="fa-editor"
        id="admin-foreign-player-create-form"
        onSubmit={handleSubmit}
      >
        <div className="fa-editor__row">
          <label className="admin-field">
            <span>팀</span>
            <select
              className="admin-input"
              onChange={(event) => setTeamId(event.target.value)}
              value={teamId}
            >
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>
          <label className="admin-field">
            <span>포지션</span>
            <select
              className="admin-input"
              onChange={(event) => setPosition(event.target.value)}
              value={position}
            >
              {POSITIONS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="admin-field">
          <span>선수 이름</span>
          <input
            autoComplete="off"
            className="admin-input"
            maxLength={50}
            onChange={(event) => setPlayerName(event.target.value)}
            placeholder="KBO 표기대로 (예: 디아즈)"
            value={playerName}
          />
        </label>

        <DetailsFields form={form} onChange={setForm} showsFromClub />

        <p className="fa-editor__note">
          KBO에 등록되면 선수 명단과 이름·팀이 같은 선수를 찾아 사진이 붙습니다.
        </p>

        {formError ? (
          <p className="form-error" role="alert">
            {formError}
          </p>
        ) : null}
      </form>
    </AdminDialog>
  );
}
