'use client';

import './record-table.css';

import { StatTerm } from '@/components/StatGlossary';
import type { RecordTable } from '@/lib/baseball-api';

/** KBO 표 title 이 수식·장문 설명인 지표는 표준 약어로 보여 준다. */
const COLUMN_LABEL_OVERRIDES: Record<string, string> = {
  OPS: 'OPS',
  WHIP: 'WHIP',
};

export function recordColumnLabel(column: RecordTable['columns'][number]) {
  return COLUMN_LABEL_OVERRIDES[column.key] ?? (column.label || column.key);
}

/**
 * KBO 표를 그대로 그린다. 열이 많아 가로로 넘기고, 첫 열은 고정한다.
 * activeRowKey 와 첫 칸(연도 등)이 같은 줄은 강조한다.
 * onSelectRow 를 넘기면 연도 줄이나 합계 줄을 눌러 해당 시즌으로 바꿀 수 있다.
 */
export function RecordTableView({
  table,
  caption,
  activeRowKey,
  onSelectRow,
}: {
  table: RecordTable;
  caption: string;
  activeRowKey?: string | null;
  onSelectRow?: (rowKey: string) => void;
}) {
  const totalSpan = table.total
    ? table.columns.length - table.total.length + 1
    : 1;

  return (
    <div className="record-table-wrap">
      <table className="record-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {table.columns.map((column, index) => (
              <th
                key={`${column.key}-${index}`}
                scope="col"
                title={column.label}
              >
                <StatTerm abbr={column.key} label={recordColumnLabel(column)} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, rowIndex) => {
            const rowKey = row[0] ?? '';
            return (
              <tr
                data-active={
                  activeRowKey && rowKey === activeRowKey ? true : undefined
                }
                data-selectable={onSelectRow ? true : undefined}
                key={rowIndex}
                onClick={onSelectRow ? () => onSelectRow(rowKey) : undefined}
              >
                {row.map((cell, index) =>
                  index === 0 ? (
                    <th key={index} scope="row">
                      {cell}
                    </th>
                  ) : (
                    <td key={index}>{cell}</td>
                  ),
                )}
              </tr>
            );
          })}
        </tbody>
        {table.total ? (
          <tfoot
            data-active={activeRowKey === 'total' ? true : undefined}
            data-selectable={onSelectRow ? true : undefined}
            onClick={onSelectRow ? () => onSelectRow('total') : undefined}
          >
            <tr>
              <th colSpan={totalSpan} scope="row">
                {table.total[0]}
              </th>
              {table.total.slice(1).map((cell, index) => (
                <td key={index}>{cell}</td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
