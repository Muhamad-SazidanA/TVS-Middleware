// Pure Nanonets payload extraction, filtering, and coordinate normalization (no server env coupling)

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

/**
 * Infers missing 0-based PDF page indices for normalized OCR `tableCoordinates` when
 * Nanonets omits per-page markers (e.g. flat webhook payloads with all pages collapsed to `page: 0`):
 * 1. Detects page breaks between consecutive table rows when vertical `ymin` resets upward
 *    from the bottom half (`prevY > 0.50`) back toward the top (`currY < prevY - 0.25`).
 * 2. Shifts the starting page to Page 2 (`page: 1`) when Page-1 header field boxes collide
 *    in 2D (`>= 3` distinct header fields) with the initial table slice, proving the table
 *    begins on a subsequent page rather than on Cover/Page 1.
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

  return {
    coordinates,
    tableCoordinates: nextTableCoordinates,
    inferred: true,
  };
}

/**
 * Extracts prediction array from Nanonets webhook/API response body.
 * Handles multi-page `result[]`, single object `result`, `prediction[]`, and root arrays.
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
    const collected: any[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    webhookBody.result.forEach((entry: any, entryIdx: number) => {
      if (!Array.isArray(entry?.prediction)) return;
      const explicitEntryPage = parsePageIndex(entry);
      const entryPage =
        explicitEntryPage !== undefined
          ? explicitEntryPage
          : webhookBody.result.length > 1
          ? entryIdx
          : undefined;
      for (const pred of entry.prediction) {
        if (!pred) continue;
        collected.push(
          entryPage !== undefined && parsePageIndex(pred) === undefined
            ? { ...pred, page: entryPage }
            : pred
        );
      }
    });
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

  const fields: Record<string, string> = {};
  const coordinates: Record<string, { xmin: number; ymin: number; xmax: number; ymax: number; page?: number }> = {};
  const tableRows: Record<string, string>[] = [];
  const tableCoordinates: Array<Record<string, { xmin: number; ymin: number; xmax: number; ymax: number; page?: number }>> = [];

  let lastTableMaxY = -1;
  let inferredTablePage = 0;

  for (const pred of predictions) {
    if (!pred) continue;
    const label = (pred.label ?? pred.name ?? "").toString();
    const type: string = pred.type ?? (Array.isArray(pred.cells) ? "table" : "field");

    if (type === "field") {
      if (!label.trim()) continue;
      const textVal = (pred.ocr_text ?? pred.text ?? "").toString();
      const existing = fields[label];
      if (!existing) {
        fields[label] = textVal;
      } else if (textVal.trim() !== "" && existing !== textVal && !existing.split("\n").includes(textVal)) {
        fields[label] = `${existing}\n${textVal}`;
      }
      if (
        !coordinates[label] &&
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
          coordinates[label] = coord;
        }
      }
    } else if (type === "table" && Array.isArray(pred.cells)) {
      const explicitPredPage = parsePageIndex(pred);
      const hasExplicitPredPage = explicitPredPage !== undefined;
      if (!hasExplicitPredPage) {
        const predMinY = pred.ymin !== undefined ? Number(pred.ymin) : 0;
        const predMaxY = pred.ymax !== undefined ? Number(pred.ymax) : 0;
        if (lastTableMaxY > 1500 && predMinY < lastTableMaxY - 800) {
          inferredTablePage += 1;
        }
        if (predMaxY > 0) {
          lastTableMaxY = predMaxY;
        }
      } else {
        inferredTablePage = explicitPredPage;
      }

      const rowMap: Record<number, Record<string, string>> = {};
      const rowCoordsMap: Record<number, Record<string, { xmin: number; ymin: number; xmax: number; ymax: number; page?: number }>> = {};
      for (const cell of pred.cells) {
        if (!cell) continue;
        const cellLabel = (cell.label ?? cell.name ?? "").toString();
        if (!cellLabel.trim()) continue;
        const rowIdx: number = cell.row ?? 0;
        if (!rowMap[rowIdx]) rowMap[rowIdx] = {};
        if (!rowCoordsMap[rowIdx]) rowCoordsMap[rowIdx] = {};
        rowMap[rowIdx]![cellLabel] = (cell.text ?? cell.ocr_text ?? "").toString();
        if (cell.xmin !== undefined && cell.ymin !== undefined && cell.xmax !== undefined && cell.ymax !== undefined) {
          const explicitCellPage = parsePageIndex(cell);
          const cellPage =
            explicitCellPage !== undefined
              ? explicitCellPage
              : explicitPredPage !== undefined
              ? explicitPredPage
              : inferredTablePage;
          const coord = normalizeCoord({
            xmin: Number(cell.xmin),
            ymin: Number(cell.ymin),
            xmax: Number(cell.xmax),
            ymax: Number(cell.ymax),
            page: cellPage,
          });
          if (!(coord.xmin === 0 && coord.ymin === 0 && coord.xmax === 0 && coord.ymax === 0)) {
            rowCoordsMap[rowIdx]![cellLabel] = coord;
          }
        }
      }
      const sortedRowIndices = Object.keys(rowMap)
        .map((k) => Number(k))
        .sort((a, b) => a - b);
      for (const rIdx of sortedRowIndices) {
        const row = rowMap[rIdx];
        if (row && Object.values(row).some((v) => String(v).trim() !== "")) {
          tableRows.push(row);
          tableCoordinates.push(rowCoordsMap[rIdx] || {});
        }
      }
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
