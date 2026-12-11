import * as XLSX from '@/lib/safeSpreadsheet';
import type { SubmissionApi } from '@/features/cham-diem/api/specialistApi';

const PRIMARY = '0072B8';

const titleStyle = {
  font: { bold: true, sz: 14 },
  alignment: { horizontal: 'left', vertical: 'center' },
} as const;

const metaStyle = {
  font: { italic: true },
  alignment: { horizontal: 'left', vertical: 'center' },
} as const;

const groupHeaderStyle = {
  fill: { fgColor: { rgb: PRIMARY } },
  font: { bold: true, color: { rgb: 'FFFFFF' } },
  alignment: { horizontal: 'left', vertical: 'center' },
} as const;

const columnHeaderStyle = {
  fill: { fgColor: { rgb: 'D9E8F5' } },
  font: { bold: true },
  alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
} as const;

const textStyle = {
  alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
} as const;

const numberStyle = {
  alignment: { horizontal: 'right', vertical: 'center' },
} as const;

const centerStyle = {
  alignment: { horizontal: 'center', vertical: 'center' },
} as const;

const totalStyle = {
  font: { bold: true },
  fill: { fgColor: { rgb: 'F2F2F2' } },
  alignment: { horizontal: 'right', vertical: 'center' },
} as const;

const totalLabelStyle = {
  font: { bold: true },
  fill: { fgColor: { rgb: 'F2F2F2' } },
  alignment: { horizontal: 'left', vertical: 'center' },
} as const;

function setCell(
  worksheet: XLSX.WorkSheet,
  r: number,
  c: number,
  value: string | number,
  style?: Record<string, unknown>,
): void {
  const address = XLSX.utils.encode_cell({ r, c });
  worksheet[address] = { t: typeof value === 'number' ? 'n' : 's', v: value, ...(style ? { s: style } : {}) } as XLSX.CellObject;
}

const formatScore = (value: number | null | undefined) => (value ?? '');

/** Xuất excel chi tiết chấm điểm của một địa phương trong kỳ: các nhóm tiêu chí × tiêu chí con. */
export async function exportLocalityDetailToExcel(
  localityName: string,
  periodName: string | null,
  submissions: SubmissionApi[],
  fileName: string,
): Promise<void> {
  const worksheet: XLSX.WorkSheet = {};
  const merges: NonNullable<XLSX.WorkSheet['!merges']> = [];
  const COLS = 8; // STT | Tieu chi con | Diem chuan | DP cham | Diem thuong DP | TP cham | Diem thuong TP | Ghi chu

  let row = 0;
  setCell(worksheet, row, 0, `Chi tiết chấm điểm — ${localityName}`, titleStyle);
  merges.push({ s: { r: row, c: 0 }, e: { r: row, c: COLS - 1 } });
  row += 1;
  if (periodName) {
    setCell(worksheet, row, 0, `Kỳ thi đua: ${periodName}`, metaStyle);
    merges.push({ s: { r: row, c: 0 }, e: { r: row, c: COLS - 1 } });
    row += 1;
  }
  row += 1;

  const columnHeaders = ['STT', 'Tiêu chí con', 'Điểm chuẩn', 'Địa phương chấm', 'Điểm thưởng địa phương', 'Thành phố chấm', 'Điểm thưởng thành phố', 'Ghi chú'];
  let grandProposed = 0;
  let grandProposedBonus = 0;
  let grandProvince = 0;
  let grandProvinceBonus = 0;
  let hasProvince = false;

  for (const submission of submissions) {
    const groupName = submission.criteriaGroupName?.trim() || 'Nhóm tiêu chí';
    const department = submission.departmentName ? ` — ${submission.departmentName}` : '';
    setCell(worksheet, row, 0, `${groupName}${department}`, groupHeaderStyle);
    for (let c = 1; c < COLS; c += 1) setCell(worksheet, row, c, '', groupHeaderStyle);
    merges.push({ s: { r: row, c: 0 }, e: { r: row, c: COLS - 1 } });
    row += 1;

    columnHeaders.forEach((header, c) => setCell(worksheet, row, c, header, columnHeaderStyle));
    row += 1;

    const results = submission.results.filter((result) => result.criteriaStatus !== 'Deleted');

    let subProposed = 0;
    let subProposedBonus = 0;
    let subProvince = 0;
    let subProvinceBonus = 0;

    results.forEach((result, index) => {
      setCell(worksheet, row, 0, index + 1, centerStyle);
      setCell(worksheet, row, 1, result.criteriaContent ?? '', textStyle);
      setCell(worksheet, row, 2, result.snapshotMaxPoint, numberStyle);
      setCell(worksheet, row, 3, formatScore(result.point), numberStyle);
      setCell(worksheet, row, 4, formatScore(result.bonusPoint), numberStyle);
      setCell(worksheet, row, 5, formatScore(result.officialPoint), numberStyle);
      setCell(worksheet, row, 6, formatScore(result.officialBonusPoint), numberStyle);
      setCell(worksheet, row, 7, result.officialReason ?? result.explanation ?? '', textStyle);
      subProposed += result.point ?? 0;
      subProposedBonus += result.bonusPoint ?? 0;
      subProvince += result.officialPoint ?? 0;
      subProvinceBonus += result.officialBonusPoint ?? 0;
      if (result.officialPoint != null) hasProvince = true;
      row += 1;
    });

    setCell(worksheet, row, 0, '', totalLabelStyle);
    setCell(worksheet, row, 1, 'Tổng nhóm tiêu chí', totalLabelStyle);
    setCell(worksheet, row, 2, '', totalLabelStyle);
    setCell(worksheet, row, 3, subProposed, totalStyle);
    setCell(worksheet, row, 4, subProposedBonus, totalStyle);
    setCell(worksheet, row, 5, subProvince, totalStyle);
    setCell(worksheet, row, 6, subProvinceBonus, totalStyle);
    setCell(worksheet, row, 7, '', totalLabelStyle);
    row += 2;

    grandProposed += subProposed;
    grandProposedBonus += subProposedBonus;
    grandProvince += subProvince;
    grandProvinceBonus += subProvinceBonus;
  }

  setCell(worksheet, row, 0, '', totalLabelStyle);
  setCell(worksheet, row, 1, 'TỔNG CỘNG', totalLabelStyle);
  setCell(worksheet, row, 2, '', totalLabelStyle);
  setCell(worksheet, row, 3, grandProposed, totalStyle);
  setCell(worksheet, row, 4, grandProposedBonus, totalStyle);
  setCell(worksheet, row, 5, hasProvince ? grandProvince : '', totalStyle);
  setCell(worksheet, row, 6, hasProvince ? grandProvinceBonus : '', totalStyle);
  setCell(worksheet, row, 7, '', totalLabelStyle);

  worksheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: row, c: COLS - 1 } });
  worksheet['!merges'] = merges;
  worksheet['!cols'] = [
    { wch: 6 },
    { wch: 55 },
    { wch: 10 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 35 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Chi tiết chấm điểm');
  await XLSX.writeFile(workbook, fileName);
}
