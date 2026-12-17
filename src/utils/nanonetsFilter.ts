// Pure Nanonets payload extraction, filtering, and coordinate normalization (no server env coupling)
import {
  getStage1AllowedFieldKeysForDoc,
  getStage1AllowedTableKeysForDoc,
  normalizeStage1DocCode,
  resolveWhitelistedStage1Key,
} from "./stage1Config";

/**
 * Extracts request_file_id from Nanonets webhook or response body.
 * Handles BOTH formats:
 *   - Webhook POST: { result: { request_file_id, prediction } }  ← object
 *   - GET API:      { result: [{ request_file_id, prediction }] } ← array
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function extractNanonetsId(payload: any): string | null {
  if (!payload) return null;

  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

  if (str(payload.request_file_id)) return str(payload.request_file_id);
  if (str(payload.request_id)) return str(payload.request_id);
  if (str(payload.id)) return str(payload.id);

  if (payload.result && !Array.isArray(payload.result) && typeof payload.result === "object") {
    const r = payload.result;
    if (str(r.request_file_id)) return str(r.request_file_id);
    if (str(r.request_id)) return str(r.request_id);
    if (str(r.id)) return str(r.id);
  }

  if (Array.isArray(payload.result) && payload.result.length > 0) {
    const r = payload.result[0];
    if (str(r?.request_file_id)) return str(r.request_file_id);
    if (str(r?.request_id)) return str(r.request_id);
    if (str(r?.id)) return str(r.id);
  }

  if (Array.isArray(payload) && payload.length > 0) {
    const r = payload[0];
    if (str(r?.request_file_id)) return str(r.request_file_id);
    if (str(r?.request_id)) return str(r.request_id);
    if (str(r?.id)) return str(r.id);
  }

  return null;
}

function norm(s: string) {
  return s.toLowerCase().replace(/_/g, " ").replace(/\./g, "").trim();
}

export interface NormalizedBoxCoord {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
  page?: number;
}

function parsePageIndex(raw: unknown): number | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  for (const key of ["page", "page_no", "page_number", "pageNumber", "page_index", "pageIndex"]) {
    const val = obj[key];
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 0) return Math.floor(n);
    }
  }
  return undefined;
}

function isValidNormalizedBox(c?: NormalizedBoxCoord | null): c is NormalizedBoxCoord {
  if (!c) return false;
  if (c.xmin === 0 && c.ymin === 0 && c.xmax === 0 && c.ymax === 0) return false;
  return c.xmax > c.xmin && c.ymax > c.ymin;
}

function boxesOverlap2D(a: NormalizedBoxCoord, b: NormalizedBoxCoord): boolean {
  return a.xmin < b.xmax && a.xmax > b.xmin && a.ymin < b.ymax && a.ymax > b.ymin;
}

function getTableRowAnchorY(rowCoords: Record<string, NormalizedBoxCoord> | undefined): number | null {
  if (!rowCoords) return null;
  const validEntries = Object.entries(rowCoords).filter(([, c]) => isValidNormalizedBox(c));
  if (validEntries.length === 0) return null;
  const cellEntries = validEntries.filter(([k]) => !k.toLowerCase().includes("komoditi"));
  const target = cellEntries.length > 0 ? cellEntries : validEntries;
  return Math.min(...target.map(([, c]) => c.ymin));
}

const SUMMARY_HEADER_FIELD_RE =
  /^(gross_weight|net_weight|jumlah_coil|total_jumlah_berat|berat_kotor|berat_bersih|nilai_total_invoice|mata_uang|valuta|nilai_pabean|total_gross_weight|total_net_weight)$/;

function normHeaderCoordKey(key: string): string {
  return key
    .toLowerCase()
    .replace(/_action$/i, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function boxesOverlapX(a: NormalizedBoxCoord, b: NormalizedBoxCoord, pad = 0.06): boolean {
  return a.xmin < b.xmax + pad && a.xmax > b.xmin - pad;
}

/**
 * Infers missing 0-based PDF page indices for normalized OCR `tableCoordinates` and
 * post-table summary header `coordinates` when Nanonets omits per-page markers (e.g.
 * flat webhook payloads with all pages collapsed to `page: 0`):
 * 1. Detects page breaks between consecutive table rows when vertical `ymin` resets upward
 *    from the bottom half (`prevY > 0.50`) back toward the top (`currY < prevY - 0.25`).
 * 2. Shifts the starting page to Page 2 (`page: 1`) when Page-1 header field boxes collide
 *    in 2D (`>= 3` distinct header fields) with the initial table slice, proving the table
 *    begins on a subsequent page rather than on Cover/Page 1.
 * 3. When a Page-2+ wrapped table ends above the bottom margin (`lastSliceMaxY < 0.85`),
 *    assigns `lastTablePage` to compact summary/total header fields (`Gross_Weight`,
 *    `Net_Weight`, `Jumlah_Coil`, `Nilai_Total_Invoice`, `Mata_Uang`, etc.) that sit in
 *    the post-table total band and overlap Page-1 blocks or align with summary table columns.
 *
 * Returns inputs unchanged when any valid table box already specifies `page > 0`.
 */
export function inferMultiPageCoordinates(
  coordinates: Record<string, NormalizedBoxCoord> = {},
  tableCoordinates: Array<Record<string, NormalizedBoxCoord>> = []
): {
  coordinates: Record<string, NormalizedBoxCoord>;
  tableCoordinates: Array<Record<string, NormalizedBoxCoord>>;
  inferred: boolean;
} {
  if (!Array.isArray(tableCoordinates) || tableCoordinates.length === 0) {
    return { coordinates, tableCoordinates, inferred: false };
  }

  let hasExplicitMultiPage = false;
  for (const row of tableCoordinates) {
    for (const c of Object.values(row || {})) {
      if (isValidNormalizedBox(c) && Number(c.page ?? 0) > 0) {
        hasExplicitMultiPage = true;
        break;
      }
    }
    if (hasExplicitMultiPage) break;
  }

  if (hasExplicitMultiPage) {
    return { coordinates, tableCoordinates, inferred: false };
  }

  const rowWrapOffsets: number[] = [];
  const slice0CellBoxes: NormalizedBoxCoord[] = [];
  let wrapOffset = 0;
  let prevRowY: number | null = null;

  for (let i = 0; i < tableCoordinates.length; i++) {
    const row = tableCoordinates[i] || {};
    const anchorY = getTableRowAnchorY(row);
    if (anchorY !== null) {
      if (prevRowY !== null && prevRowY > 0.50 && anchorY < prevRowY - 0.25) {
        wrapOffset += 1;
      }
      prevRowY = anchorY;
    }
    rowWrapOffsets.push(wrapOffset);

    if (wrapOffset === 0) {
      for (const [colKey, box] of Object.entries(row)) {
        if (!colKey.toLowerCase().includes("komoditi") && isValidNormalizedBox(box)) {
          slice0CellBoxes.push(box);
        }
      }
    }
  }

  let overlappingHeaderCount = 0;
  if (slice0CellBoxes.length > 0) {
    for (const hBox of Object.values(coordinates || {})) {
      if (!isValidNormalizedBox(hBox) || Number(hBox.page ?? 0) !== 0) continue;
      if (slice0CellBoxes.some((cellBox) => boxesOverlap2D(hBox, cellBox))) {
        overlappingHeaderCount += 1;
      }
    }
  }

  const baseStartOffset = overlappingHeaderCount >= 3 ? 1 : 0;
  if (baseStartOffset === 0 && wrapOffset === 0) {
    return { coordinates, tableCoordinates, inferred: false };
  }

  const nextTableCoordinates = tableCoordinates.map((row, idx) => {
    const pageForRow = baseStartOffset + (rowWrapOffsets[idx] ?? 0);
    const updatedRow: Record<string, NormalizedBoxCoord> = {};
    for (const [k, c] of Object.entries(row || {})) {
      if (!c) continue;
      const existingPage = c.page ?? 0;
      updatedRow[k] = {
        ...c,
        page: isValidNormalizedBox(c) ? pageForRow : existingPage,
      };
    }
    return updatedRow;
  });

  const lastTablePage = baseStartOffset + wrapOffset;
  let nextCoordinates = coordinates;

  if (baseStartOffset >= 1 && lastTablePage >= 1) {
    const lastSliceCells: Array<[string, NormalizedBoxCoord]> = [];
    let lastSliceMaxY = 0;

    for (let i = 0; i < nextTableCoordinates.length; i++) {
      if (baseStartOffset + (rowWrapOffsets[i] ?? 0) === lastTablePage) {
        for (const [colKey, box] of Object.entries(nextTableCoordinates[i] || {})) {
          if (!colKey.toLowerCase().includes("komoditi") && isValidNormalizedBox(box)) {
            lastSliceCells.push([colKey, box]);
            if (box.ymax > lastSliceMaxY) {
              lastSliceMaxY = box.ymax;
            }
          }
        }
      }
    }

    if (lastSliceMaxY > 0 && lastSliceMaxY < 0.85) {
      const page0Headers = Object.entries(coordinates || {}).filter(
        ([, c]) => isValidNormalizedBox(c) && Number(c.page ?? 0) === 0
      );
      const totalColBoxes = lastSliceCells
        .filter(([colKey]) => /coil|weight|berat|nilai|amount|harga|price|total/i.test(colKey))
        .map(([, box]) => box);

      const postTableCands = page0Headers.filter(([key, hBox]) => {
        if (!SUMMARY_HEADER_FIELD_RE.test(normHeaderCoordKey(key))) return false;
        if (hBox.ymax - hBox.ymin > 0.06) return false;
        if (hBox.ymin < lastSliceMaxY - 0.01 || hBox.ymin > lastSliceMaxY + 0.16) return false;
        const collidesTallPage1 = page0Headers.some(
          ([otherKey, otherBox]) =>
            otherKey !== key &&
            otherBox.ymax - otherBox.ymin >= 0.08 &&
            boxesOverlap2D(hBox, otherBox)
        );
        const alignsTotalCol = totalColBoxes.some((tb) => boxesOverlapX(hBox, tb, 0.06));
        return collidesTallPage1 || alignsTotalCol;
      });

      if (postTableCands.length > 0) {
        const candYs = postTableCands.map(([, box]) => box.ymin);
        const directKeys = new Set(postTableCands.map(([k]) => k));
        const movedKeys = new Set<string>();

        for (const [key, hBox] of page0Headers) {
          if (!SUMMARY_HEADER_FIELD_RE.test(normHeaderCoordKey(key))) continue;
          if (hBox.ymax - hBox.ymin > 0.06) continue;
          if (hBox.ymin < lastSliceMaxY - 0.01 || hBox.ymin > lastSliceMaxY + 0.16) continue;
          if (directKeys.has(key) || candYs.some((cy) => Math.abs(hBox.ymin - cy) <= 0.025)) {
            movedKeys.add(key);
          }
        }

        if (movedKeys.size > 0) {
          nextCoordinates = { ...coordinates };
          for (const key of movedKeys) {
            const orig = coordinates[key];
            if (orig) {
              nextCoordinates[key] = { ...orig, page: lastTablePage };
            }
          }
        }
      }
    }
  }

  return {
    coordinates: nextCoordinates,
    tableCoordinates: nextTableCoordinates,
    inferred: true,
  };
}

function parseTableLabelOrder(label: string): number | null {
  const match = /^\s*(?:tab(?:le|el))\s*[_#-]?\s*(\d+)\s*$/i.exec(label);
  if (!match?.[1]) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Extracts prediction array from Nanonets webhook/API response body.
 * Handles multi-page `result[]` (reordering out-of-order pages by explicit page index),
 * single object `result`, `prediction[]`, and root arrays.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractPredictions(webhookBody: any): any[] {
  if (webhookBody?.result && !Array.isArray(webhookBody.result) && Array.isArray(webhookBody.result.prediction)) {
    const objPage = parsePageIndex(webhookBody.result);
    if (objPage === undefined) return webhookBody.result.prediction;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return webhookBody.result.prediction.map((pred: any) =>
      pred && parsePageIndex(pred) === undefined ? { ...pred, page: objPage } : pred
    );
  }
  if (Array.isArray(webhookBody?.result)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rawEntries = webhookBody.result.map((entry: any, entryIdx: number) => ({
      entry,
      entryIdx,
      explicitPage: parsePageIndex(entry),
    }));
    const hasAnyExplicitEntryPage = rawEntries.some((item: { explicitPage?: number }) => item.explicitPage !== undefined);
    const orderedEntries = hasAnyExplicitEntryPage
      ? [...rawEntries].sort((a, b) => {
          const pa = a.explicitPage ?? a.entryIdx;
          const pb = b.explicitPage ?? b.entryIdx;
          if (pa !== pb) return pa - pb;
          return a.entryIdx - b.entryIdx;
        })
      : rawEntries;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const collected: any[] = [];
    orderedEntries.forEach(
      (
        { entry, explicitPage }: { entry: { prediction?: unknown[] }; explicitPage?: number },
        sortedIdx: number
      ) => {
        if (!Array.isArray(entry?.prediction)) return;
        const entryPage =
          explicitPage !== undefined
            ? explicitPage
            : orderedEntries.length > 1
            ? sortedIdx
            : undefined;
        for (const pred of entry.prediction) {
          if (!pred || typeof pred !== "object") continue;
          const p = pred as Record<string, unknown>;
          collected.push(
            entryPage !== undefined && parsePageIndex(p) === undefined
              ? { ...p, page: entryPage }
              : p
          );
        }
      }
    );
    if (collected.length > 0) return collected;
  }
  if (Array.isArray(webhookBody?.prediction)) {
    return webhookBody.prediction;
  }
  if (Array.isArray(webhookBody)) {
    return webhookBody;
  }
  return [];
}

/**
 * Extracts raw OCR predictions without dropping table columns or mutating values,
 * merges split field blocks (e.g. multi-block No_SC_Order_No), infers multi-page table
 * page indices, and normalizes bounding box coordinates.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function filterCategoryData(webhookBody: any, categoryTitle?: string): {
  fields: Record<string, string>;
  table: Record<string, string>[];
  coordinates?: Record<string, { xmin: number; ymin: number; xmax: number; ymax: number; page?: number }>;
  tableCoordinates?: Array<Record<string, { xmin: number; ymin: number; xmax: number; ymax: number; page?: number }>>;
} {
  const cat = norm(categoryTitle ?? "");
  const docCodeUpper = (categoryTitle ?? "").toUpperCase().trim();
  const isLandscapeDoc =
    docCodeUpper === "WL" ||
    docCodeUpper === "MS" ||
    docCodeUpper.startsWith("WL") ||
    docCodeUpper.startsWith("MS") ||
    cat === "wl" ||
    cat === "ms" ||
    cat === "mtc" ||
    cat.startsWith("wl ") ||
    cat.endsWith(" wl") ||
    cat.includes("weight") ||
    cat.startsWith("ms ") ||
    cat.endsWith(" ms") ||
    cat.includes("mill") ||
    cat.includes("sheet");

  const isLandscape = Boolean(
    webhookBody?.isLandscape ||
    webhookBody?.docCode === "WL" ||
    webhookBody?.docCode === "MS" ||
    isLandscapeDoc
  );

  const pageH = isLandscape ? 2480 : 3508;
  const pageW = isLandscape ? 3508 : 2480;

  function normalizeCoord(
    raw: { xmin: number; ymin: number; xmax: number; ymax: number; page?: number }
  ): { xmin: number; ymin: number; xmax: number; ymax: number; page: number } {
    const xmin = raw.xmin;
    let ymin = raw.ymin;
    const xmax = raw.xmax;
    let ymax = raw.ymax;
    let page = Number(raw.page ?? 0);

    if (
      (xmin === 0 && ymin === 0 && xmax === 0 && ymax === 0) ||
      (xmin <= 1 && ymin <= 1 && xmax <= 50 && ymax <= 50)
    ) {
      return { xmin: 0, ymin: 0, xmax: 0, ymax: 0, page };
    }

    if (ymax > pageH * (page + 1) || ymin > pageH) {
      const actualPage = Math.floor(ymin / pageH);
      ymin = ymin - actualPage * pageH;
      ymax = ymax - actualPage * pageH;
      page = actualPage;
    }

    return {
      xmin: Number((xmin / pageW).toFixed(4)),
      ymin: Number((ymin / pageH).toFixed(4)),
      xmax: Number((xmax / pageW).toFixed(4)),
      ymax: Number((ymax / pageH).toFixed(4)),
      page,
    };
  }

  const predictions = extractPredictions(webhookBody);
  const stage1DocCode = normalizeStage1DocCode(categoryTitle);
  const allowedStage1Fields = stage1DocCode
    ? getStage1AllowedFieldKeysForDoc(stage1DocCode)
    : null;
  const allowedStage1TableCols = stage1DocCode
    ? getStage1AllowedTableKeysForDoc(stage1DocCode)
    : null;

  const fields: Record<string, string> = {};
  const coordinates: Record<string, { xmin: number; ymin: number; xmax: number; ymax: number; page?: number }> = {};

  interface ParsedTableRowEntry {
    bucketPage: number;
    rowIdx: number;
    row: Record<string, string>;
    rowCoords: Record<string, NormalizedBoxCoord>;
    anchorY: number | null;
  }

  interface ParsedTableBlock {
    originalOrder: number;
    explicitPage?: number;
    cumulativePage?: number;
    tableNum: number | null;
    rawMinY: number;
    rawMaxY: number;
    rawMinX: number;
    normMinY: number;
    normMinX: number;
    entries: ParsedTableRowEntry[];
  }

  const parsedTableBlocks: ParsedTableBlock[] = [];
  let tableOrderCounter = 0;

  for (const pred of predictions) {
    if (!pred) continue;
    const label = (pred.label ?? pred.name ?? "").toString();
    const type: string = pred.type ?? (Array.isArray(pred.cells) ? "table" : "field");

    if (type === "field") {
      if (!label.trim()) continue;
      const canonicalLabel = allowedStage1Fields
        ? resolveWhitelistedStage1Key(label, allowedStage1Fields)
        : label;
      if (!canonicalLabel) continue;
      const textVal = (pred.ocr_text ?? pred.text ?? "").toString();
      const existing = fields[canonicalLabel];
      if (!existing) {
        fields[canonicalLabel] = textVal;
      } else if (textVal.trim() !== "" && existing !== textVal && !existing.split("\n").includes(textVal)) {
        fields[canonicalLabel] = `${existing}\n${textVal}`;
      }
      if (
        pred.xmin !== undefined &&
        pred.ymin !== undefined &&
        pred.xmax !== undefined &&
        pred.ymax !== undefined
      ) {
        const predPage = parsePageIndex(pred);
        const coord = normalizeCoord({
          xmin: Number(pred.xmin),
          ymin: Number(pred.ymin),
          xmax: Number(pred.xmax),
          ymax: Number(pred.ymax),
          page: predPage ?? 0,
        });
        if (!(coord.xmin === 0 && coord.ymin === 0 && coord.xmax === 0 && coord.ymax === 0)) {
          const existingCoord = coordinates[canonicalLabel];
          if (
            !existingCoord ||
            coord.page < Number(existingCoord.page ?? 0) ||
            (coord.page === Number(existingCoord.page ?? 0) && coord.ymin < existingCoord.ymin)
          ) {
            coordinates[canonicalLabel] = coord;
          }
        }
      }
    } else if (type === "table" && Array.isArray(pred.cells)) {
      const explicitPredPage = parsePageIndex(pred);
      const rowMap: Record<string, Record<string, string>> = {};
      const rowCoordsMap: Record<string, Record<string, NormalizedBoxCoord>> = {};
      const rowMetaMap: Record<string, { bucketPage: number; rowIdx: number }> = {};

      let cellRawMinY = Number.POSITIVE_INFINITY;
      let cellRawMaxY = 0;
      let cellRawMinX = Number.POSITIVE_INFINITY;
      let minExplicitCellPage: number | undefined;

      for (const cell of pred.cells) {
        if (!cell) continue;
        const rawCellLabel = (cell.label ?? cell.name ?? "").toString();
        if (!rawCellLabel.trim()) continue;
        const cellLabel = allowedStage1TableCols
          ? resolveWhitelistedStage1Key(rawCellLabel, allowedStage1TableCols)
          : rawCellLabel;
        if (!cellLabel) continue;
        const parsedRow = Number(cell.row);
        const rowIdx = Number.isFinite(parsedRow) ? parsedRow : 0;
        const explicitCellPage = parsePageIndex(cell);
        if (explicitCellPage !== undefined) {
          minExplicitCellPage =
            minExplicitCellPage === undefined
              ? explicitCellPage
              : Math.min(minExplicitCellPage, explicitCellPage);
        }
        const bucketPage = explicitCellPage ?? explicitPredPage ?? -1;
        const groupKey = `${bucketPage}::${rowIdx}`;

        if (!rowMap[groupKey]) {
          rowMap[groupKey] = {};
          rowCoordsMap[groupKey] = {};
          rowMetaMap[groupKey] = { bucketPage, rowIdx };
        }

        const cellVal = (cell.text ?? cell.ocr_text ?? "").toString();
        if (rowMap[groupKey]![cellLabel] === undefined || cellVal.trim() !== "") {
          rowMap[groupKey]![cellLabel] = cellVal;
        }

        if (
          cell.xmin !== undefined &&
          cell.ymin !== undefined &&
          cell.xmax !== undefined &&
          cell.ymax !== undefined
        ) {
          const rawXmin = Number(cell.xmin);
          const rawYmin = Number(cell.ymin);
          const rawXmax = Number(cell.xmax);
          const rawYmax = Number(cell.ymax);
          const coord = normalizeCoord({
            xmin: rawXmin,
            ymin: rawYmin,
            xmax: rawXmax,
            ymax: rawYmax,
            page: explicitCellPage ?? explicitPredPage ?? 0,
          });
          if (!(coord.xmin === 0 && coord.ymin === 0 && coord.xmax === 0 && coord.ymax === 0)) {
            rowCoordsMap[groupKey]![cellLabel] = coord;
            if (rawYmin > 0 && rawYmin < cellRawMinY) cellRawMinY = rawYmin;
            if (rawYmax > cellRawMaxY) cellRawMaxY = rawYmax;
            if (rawXmin > 0 && rawXmin < cellRawMinX) cellRawMinX = rawXmin;
          }
        }
      }

      const rawEntries: ParsedTableRowEntry[] = Object.keys(rowMap)
        .filter((k) => {
          const row = rowMap[k];
          return Boolean(row && Object.values(row).some((v) => String(v).trim() !== ""));
        })
        .map((k) => {
          const rowCoords = rowCoordsMap[k] || {};
          const validCells = Object.entries(rowCoords).filter(([, c]) => isValidNormalizedBox(c));
          const specificCells = validCells.filter(
            ([colName]) => !/komoditi|spesifikasi/i.test(colName)
          );
          const yTarget = specificCells.length > 0 ? specificCells : validCells;
          const anchorY =
            yTarget.length > 0 ? Math.max(...yTarget.map(([, c]) => c.ymin)) : null;
          return {
            bucketPage: rowMetaMap[k]!.bucketPage,
            rowIdx: rowMetaMap[k]!.rowIdx,
            row: rowMap[k]!,
            rowCoords,
            anchorY,
          };
        })
        .sort((a, b) => {
          if (a.bucketPage !== b.bucketPage) return a.bucketPage - b.bucketPage;
          return a.rowIdx - b.rowIdx;
        });

      if (rawEntries.length === 0) continue;

      // Sort rows within each contiguous vertical page-slice if cell.row arrived out of visual order
      const slices: ParsedTableRowEntry[][] = [];
      let currentSlice: ParsedTableRowEntry[] = [];
      let prevBucket: number | null = null;
      let prevSliceY: number | null = null;
      for (const item of rawEntries) {
        const isPageSwitch =
          (prevBucket !== null && item.bucketPage !== prevBucket) ||
          (prevSliceY !== null &&
            item.anchorY !== null &&
            prevSliceY > 0.5 &&
            item.anchorY < prevSliceY - 0.25);
        if (isPageSwitch && currentSlice.length > 0) {
          slices.push(currentSlice);
          currentSlice = [];
        }
        currentSlice.push(item);
        prevBucket = item.bucketPage;
        if (item.anchorY !== null) prevSliceY = item.anchorY;
      }
      if (currentSlice.length > 0) slices.push(currentSlice);

      const orderedEntries: ParsedTableRowEntry[] = slices.flatMap((slice) => {
        if (slice.length <= 1) return slice;
        const allHaveY = slice.every((r) => r.anchorY !== null);
        if (!allHaveY) return slice;
        return [...slice].sort((a, b) => {
          const diffY = (a.anchorY ?? 0) - (b.anchorY ?? 0);
          if (Math.abs(diffY) > 0.008) return diffY;
          return a.rowIdx - b.rowIdx;
        });
      });

      const predMinY = pred.ymin !== undefined ? Number(pred.ymin) : Number.NaN;
      const predMaxY = pred.ymax !== undefined ? Number(pred.ymax) : Number.NaN;
      const predMinX = pred.xmin !== undefined ? Number(pred.xmin) : Number.NaN;
      const rawMinY =
        Number.isFinite(predMinY) && predMinY > 0
          ? predMinY
          : Number.isFinite(cellRawMinY)
          ? cellRawMinY
          : 0;
      const rawMaxY =
        Number.isFinite(predMaxY) && predMaxY > 0 ? predMaxY : cellRawMaxY;
      const rawMinX =
        Number.isFinite(predMinX) && predMinX > 0
          ? predMinX
          : Number.isFinite(cellRawMinX)
          ? cellRawMinX
          : 0;

      const explicitBlockPage = explicitPredPage ?? minExplicitCellPage;
      const cumulativePage =
        explicitBlockPage === undefined && rawMinY > pageH
          ? Math.floor(rawMinY / pageH)
          : undefined;
      const effectiveBlockPage = explicitBlockPage ?? cumulativePage;
      const normMinY =
        effectiveBlockPage !== undefined && rawMinY > pageH
          ? Number(((rawMinY - effectiveBlockPage * pageH) / pageH).toFixed(4))
          : Number(((rawMinY > 1 ? rawMinY / pageH : rawMinY)).toFixed(4));
      const normMinX = Number(((rawMinX > 1 ? rawMinX / pageW : rawMinX)).toFixed(4));

      parsedTableBlocks.push({
        originalOrder: tableOrderCounter++,
        explicitPage: explicitBlockPage,
        cumulativePage,
        tableNum: parseTableLabelOrder(label),
        rawMinY,
        rawMaxY,
        rawMinX,
        normMinY,
        normMinX,
        entries: orderedEntries,
      });
    }
  }

  // Order multiple table blocks deterministically by reading order:
  // 1) Explicit/cumulative page only when page metadata distinguishes pages (ignore flattened placeholder page:0 on all blocks);
  // 2) Numbered table labels (table_1, table_2...);
  // 3) Disjoint tables on the same page sorted top-to-bottom while preserving overlapping cross-page progression.
  const hasExplicitMultiPageBlocks = parsedTableBlocks.some(
    (b) => (b.explicitPage ?? b.cumulativePage ?? 0) > 0
  );
  const trustExplicitBlockPages =
    parsedTableBlocks.length <= 1 || hasExplicitMultiPageBlocks;
  const allHaveExplicitPage =
    trustExplicitBlockPages &&
    parsedTableBlocks.length > 0 &&
    parsedTableBlocks.every((b) => b.explicitPage !== undefined || b.cumulativePage !== undefined);
  const blocksWithNums = parsedTableBlocks.filter((b) => b.tableNum !== null).length;

  let sortedTableBlocks: ParsedTableBlock[];
  if (allHaveExplicitPage) {
    sortedTableBlocks = [...parsedTableBlocks].sort((a, b) => {
      const pa = a.explicitPage ?? a.cumulativePage ?? 0;
      const pb = b.explicitPage ?? b.cumulativePage ?? 0;
      if (pa !== pb) return pa - pb;
      if (Math.abs(a.normMinY - b.normMinY) > 0.008) return a.normMinY - b.normMinY;
      if (Math.abs(a.normMinX - b.normMinX) > 0.008) return a.normMinX - b.normMinX;
      return a.originalOrder - b.originalOrder;
    });
  } else if (blocksWithNums >= 2) {
    sortedTableBlocks = [...parsedTableBlocks].sort((a, b) => {
      const na = a.tableNum ?? Number.MAX_SAFE_INTEGER;
      const nb = b.tableNum ?? Number.MAX_SAFE_INTEGER;
      if (na !== nb) return na - nb;
      if (Math.abs(a.normMinY - b.normMinY) > 0.008) return a.normMinY - b.normMinY;
      return a.originalOrder - b.originalOrder;
    });
  } else {
    // Assign provisional pageGroup for unnumbered blocks without distinct multi-page metadata
    let provisionalPage = 0;
    let groupMaxY = -1;
    let groupMinY = Number.POSITIVE_INFINITY;
    const grouped = parsedTableBlocks.map((block) => {
      const explicitOrCum = trustExplicitBlockPages
        ? block.explicitPage ?? block.cumulativePage
        : block.cumulativePage;
      if (explicitOrCum !== undefined) {
        provisionalPage = explicitOrCum;
        groupMaxY = block.rawMaxY;
        groupMinY = block.rawMinY;
      } else {
        if (groupMaxY > 1500 && block.rawMinY < groupMaxY - 800) {
          const yOverlapsVertically =
            Math.max(groupMinY, block.rawMinY) < Math.min(groupMaxY, block.rawMaxY) - 40;
          if (yOverlapsVertically) {
            provisionalPage += 1;
            groupMaxY = block.rawMaxY;
            groupMinY = block.rawMinY;
          }
        }
        if (block.rawMaxY > 0) {
          groupMaxY = Math.max(groupMaxY, block.rawMaxY);
          groupMinY = Math.min(groupMinY, block.rawMinY);
        }
      }
      return { block, pageGroup: provisionalPage };
    });

    sortedTableBlocks = grouped
      .sort((a, b) => {
        if (a.pageGroup !== b.pageGroup) return a.pageGroup - b.pageGroup;
        if (Math.abs(a.block.normMinY - b.block.normMinY) > 0.008) {
          return a.block.normMinY - b.block.normMinY;
        }
        if (Math.abs(a.block.normMinX - b.block.normMinX) > 0.008) {
          return a.block.normMinX - b.block.normMinX;
        }
        return a.block.originalOrder - b.block.originalOrder;
      })
      .map((g) => g.block);
  }

  const tableRows: Record<string, string>[] = [];
  const tableCoordinates: Array<Record<string, { xmin: number; ymin: number; xmax: number; ymax: number; page?: number }>> = [];
  let runningInferredPage = 0;
  let lastBlockMaxY = -1;

  for (const block of sortedTableBlocks) {
    let blockPage = trustExplicitBlockPages
      ? block.explicitPage ?? block.cumulativePage
      : block.cumulativePage;
    if (blockPage === undefined) {
      if (lastBlockMaxY > 1500 && block.rawMinY < lastBlockMaxY - 800) {
        runningInferredPage += 1;
      }
      if (block.rawMaxY > 0) {
        lastBlockMaxY = block.rawMaxY;
      }
      blockPage = runningInferredPage;
    } else {
      runningInferredPage = blockPage;
    }

    for (const item of block.entries) {
      tableRows.push(item.row);
      const finalizedCoords: Record<string, { xmin: number; ymin: number; xmax: number; ymax: number; page?: number }> = {};
      for (const [colKey, coord] of Object.entries(item.rowCoords)) {
        const finalPage =
          item.bucketPage >= 0
            ? item.bucketPage
            : Number(coord.page ?? 0) > 0
            ? Number(coord.page)
            : blockPage;
        finalizedCoords[colKey] = { ...coord, page: finalPage };
      }
      tableCoordinates.push(finalizedCoords);
    }
  }

  const inferred = inferMultiPageCoordinates(coordinates, tableCoordinates);
  return {
    fields,
    table: tableRows,
    coordinates: inferred.coordinates,
    tableCoordinates: inferred.tableCoordinates,
  };
}
