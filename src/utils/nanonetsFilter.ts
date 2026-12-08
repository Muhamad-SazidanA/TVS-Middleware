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

/**
 * Extracts prediction array from Nanonets webhook/API response body.
 * Handles multi-page `result[]`, single object `result`, `prediction[]`, and root arrays.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractPredictions(webhookBody: any): any[] {
  if (webhookBody?.result && !Array.isArray(webhookBody.result) && Array.isArray(webhookBody.result.prediction)) {
    return webhookBody.result.prediction;
  }
  if (Array.isArray(webhookBody?.result)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const collected: any[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    webhookBody.result.forEach((entry: any, entryIdx: number) => {
      if (!Array.isArray(entry?.prediction)) return;
      const entryPage =
        entry.page !== undefined
          ? Number(entry.page)
          : webhookBody.result.length > 1
          ? entryIdx
          : undefined;
      for (const pred of entry.prediction) {
        if (!pred) continue;
        collected.push(
          entryPage !== undefined && pred.page === undefined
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
        const coord = normalizeCoord({
          xmin: Number(pred.xmin),
          ymin: Number(pred.ymin),
          xmax: Number(pred.xmax),
          ymax: Number(pred.ymax),
          page: Number(pred.page ?? 0),
        });
        if (!(coord.xmin === 0 && coord.ymin === 0 && coord.xmax === 0 && coord.ymax === 0)) {
          coordinates[label] = coord;
        }
      }
    } else if (type === "table" && Array.isArray(pred.cells)) {
      const hasExplicitPredPage = pred.page !== undefined;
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
        inferredTablePage = Number(pred.page);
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
          const cellPage =
            cell.page !== undefined
              ? Number(cell.page)
              : pred.page !== undefined
              ? Number(pred.page)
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

  return { fields, table: tableRows, coordinates, tableCoordinates };
}
