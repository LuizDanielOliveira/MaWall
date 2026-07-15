import type { ImpactCockpit } from "./api";

export function sanitizeCsvCell(value: unknown): string;
export function csvRow(cells: unknown[]): string;
export function impactMetricRows(data: ImpactCockpit): Array<Array<string | number>>;
