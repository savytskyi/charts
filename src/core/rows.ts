// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

export type RowAccessor<Row> = string | number | ((row: Row) => unknown)

export type RowAxis<Row> = { value: RowAccessor<Row> } & (
  | { kind: 'category'; tick?: (value: string) => string; ticks?: readonly (string | number)[] }
  | { kind: 'time' | 'numeric'; tick?: (value: number) => string; ticks?: readonly number[]; precision?: number; domain?: readonly [number, number]; timeZone?: string }
)

export type RowValue = number | [number, number] | null

export function readRow<Row>(row: Row, accessor: RowAccessor<Row>) {
  return typeof accessor === 'function' ? accessor(row) : (row as Record<string | number, unknown>)[accessor]
}

export function readRowValue<Row>(row: Row, accessor: RowAccessor<Row>): RowValue {
  const value = readRow(row, accessor)
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (Array.isArray(value) && value.length === 2 && value.every(v => typeof v === 'number' && Number.isFinite(v))) {
    return [value[0], value[1]]
  }
  return null
}

type PreparedRow<Row> = { row: Row; index: number; coordinate: number; label: string | number }

export function prepareChartRows<Row>(rows: readonly Row[], axis: RowAxis<Row>): PreparedRow<Row>[] {
  const scale = axis.kind === 'numeric' ? 10 ** (axis.precision ?? 4) : 1
  const prepared = rows.flatMap<PreparedRow<Row>>((row, index) => {
    const raw = readRow(row, axis.value)
    if (axis.kind === 'category') return [{ row, index, coordinate: index, label: typeof raw === 'number' ? raw : String(raw ?? '') }]
    const value = typeof raw === 'number' ? raw : axis.kind === 'time' ? Date.parse(String(raw ?? '')) : NaN
    const coordinate = Math.round(value * scale)
    return Number.isSafeInteger(coordinate) ? [{ row, index, coordinate, label: value }] : []
  })
  if (axis.kind === 'category') return prepared
  prepared.sort((a, b) => a.coordinate - b.coordinate)
  return prepared.filter((item, index) => item.coordinate !== prepared[index + 1]?.coordinate)
}
