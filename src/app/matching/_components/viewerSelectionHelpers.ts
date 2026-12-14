import { STAGE1_DOC_ORDER } from "~/utils/stage1Config";
import type {
  ComparisonFieldModel,
  Stage1AlignedItemRowModel,
  Stage1BlSummaryRowModel,
} from "./detailTypes";

export const TABLE_FULL_PAGE_ZOOM = 100;
export const HEADER_OPTIMAL_ZOOM = 160;

/**
 * Checks whether a field model or field ID belongs to a Table row/item rather
 * than a Header field. Table items never render PDF bounding box overlays and
 * always open in full-page view.
 */
export function isTableViewerField(
  fieldOrId:
    | string
    | Pick<ComparisonFieldModel, "id" | "number" | "fieldName">
    | null
    | undefined
): boolean {
  if (!fieldOrId) return false;
  if (typeof fieldOrId === "string") {
    const lower = fieldOrId.trim().toLowerCase();
    return lower.startsWith("stage1_item_") || lower.startsWith("stage1_bl_summary_");
  }
  const idLower = (fieldOrId.id || "").trim().toLowerCase();
  const fieldNameLower = (fieldOrId.fieldName || "").trim().toLowerCase();
  const numberUpper = (fieldOrId.number || "").trim().toUpperCase();
  return (
    idLower.startsWith("stage1_item_") ||
    idLower.startsWith("stage1_bl_summary_") ||
    fieldNameLower.startsWith("stage1_item_") ||
    fieldNameLower.startsWith("stage1_bl_summary_") ||
    numberUpper.startsWith("T#") ||
    numberUpper.startsWith("BL#")
  );
}

/**
 * Determines whether the currently active selection in DocumentViewer refers to
 * a Table row (`stage1_item_*`, `stage1_bl_summary_*`, or `T#`/`BL#` entry).
 */
export function isActiveTableSelection(
  activeFieldId: string | null | undefined,
  fields: ComparisonFieldModel[]
): boolean {
  if (!activeFieldId) return false;
  if (isTableViewerField(activeFieldId)) return true;
  const trimmed = activeFieldId.trim().toLowerCase();
  return fields.some(
    (f) => f.id.trim().toLowerCase() === trimmed && isTableViewerField(f)
  );
}

/**
 * Builds ComparisonFieldModel entries for Stage 1 table rows and B/L summary rows
 * so the viewer can navigate to each row's PDF page without drawing bounding boxes.
 */
export function buildStage1ViewerItemFields(
  stage1ItemRows: Stage1AlignedItemRowModel[],
  stage1BlSummaryRows: Stage1BlSummaryRowModel[]
): ComparisonFieldModel[] {
  const itemEntries = stage1ItemRows.flatMap((row) =>
    STAGE1_DOC_ORDER.map((docCode) => ({
      docCode,
      side: docCode === "Invoice" ? row.invoice : docCode === "PL" ? row.pl : row.bl,
    }))
      .filter(({ docCode, side }) => side.present && (docCode !== "BL" || row.blApplicable))
      .map(
        ({ docCode, side }): ComparisonFieldModel => ({
          id: row.id,
          number: `T#${row.number}`,
          label: `Baris #${row.number}`,
          fieldName: row.id,
          docCode,
          status: row.status,
          isManualConfirmed: row.isManualConfirmed,
          pibValue: "",
          supportingValue:
            side.values.spesifikasi !== "-" ? side.values.spesifikasi : side.values.namaKomoditi,
          supportingPage: side.page,
          // Table rows omit bounding boxes and open directly at the row's full page.
          supportingBbox: undefined,
          supportingDetailId: side.detailId,
          matchReason: row.matchReason,
        })
      )
  );

  const blSummaryEntries = stage1BlSummaryRows
    .filter((sr) => sr.bl.present)
    .map(
      (sr): ComparisonFieldModel => ({
        id: sr.id,
        number: `BL#${sr.number}`,
        label: `B/L Summary #${sr.number}`,
        fieldName: sr.id,
        docCode: "BL",
        status: sr.status,
        isManualConfirmed: sr.isManualConfirmed,
        pibValue: "",
        supportingValue: sr.bl.values.namaKomoditi,
        supportingPage: sr.bl.page,
        // Table B/L summary rows omit bounding boxes and open directly at the row's full page.
        supportingBbox: undefined,
        supportingDetailId: sr.bl.detailId,
        matchReason: sr.matchReason,
      })
    );

  return [...itemEntries, ...blSummaryEntries];
}

/**
 * Filters ComparisonFieldModel items down to Header fields that have a bounding box
 * for the active document (excluding all Table items even when "Tampilkan grid" is active).
 */
export function filterHeaderHighlightFields(
  fields: ComparisonFieldModel[],
  isPibActive: boolean,
  currentDocCode: string
): ComparisonFieldModel[] {
  const docUpper = currentDocCode.toUpperCase();
  return fields.filter((f) => {
    if (isTableViewerField(f)) return false;
    const docMatches = isPibActive || !f.docCode || f.docCode.toUpperCase() === docUpper;
    if (!docMatches) return false;
    const bbox = isPibActive ? f.pibBbox : f.supportingBbox;
    return Boolean(bbox);
  });
}

/**
 * Resolves the target page number for a field on the active document when no bbox exists
 * (such as Table rows in full-page mode or Header fields lacking coordinates).
 */
export function resolveViewerFieldPage(
  activeFieldId: string | null | undefined,
  fields: ComparisonFieldModel[],
  isPibActive: boolean,
  pibDocId: number,
  currentDocCode: string
): number | undefined {
  if (!activeFieldId) return undefined;
  const docUpper = currentDocCode.toUpperCase();
  const field =
    fields.find(
      (item) =>
        item.id === activeFieldId &&
        (isPibActive || !item.docCode || item.docCode.toUpperCase() === docUpper)
    ) || fields.find((item) => item.id === activeFieldId);
  if (!field) return undefined;
  const page = isPibActive && pibDocId > 0 ? field.pibPage : field.supportingPage;
  return page && typeof page === "number" && !Number.isNaN(page) ? page : undefined;
}

/**
 * Computes the zoom percentage so a document page fills 100% of its available
 * container width (with minimal breathing padding) without horizontal clipping.
 */
export function computeFitContainerZoom(params: {
  containerWidth: number;
  containerHeight?: number;
  pageWidth: number;
  pageHeight: number;
  rotation?: number;
  paddingX?: number;
  minZoom?: number;
  maxZoom?: number;
}): number {
  const {
    containerWidth,
    pageWidth,
    pageHeight,
    rotation = 0,
    paddingX = 28,
    minZoom = 35,
    maxZoom = 200,
  } = params;
  if (!containerWidth || containerWidth <= paddingX || !pageWidth || !pageHeight) {
    return TABLE_FULL_PAGE_ZOOM;
  }
  const rotNorm = ((rotation % 360) + 360) % 360;
  const effectivePageWidth = rotNorm === 90 || rotNorm === 270 ? pageHeight : pageWidth;
  if (!effectivePageWidth) return TABLE_FULL_PAGE_ZOOM;
  const availableWidth = Math.max(120, containerWidth - paddingX);
  const rawPct = Math.floor((availableWidth / effectivePageWidth) * 100);
  return Math.min(Math.max(rawPct, minZoom), maxZoom);
}

/**
 * Computes the next DocumentViewer zoom percentage when a Header field or Table row
 * is selected. Table selections reset to full-page fit zoom (or 100% fallback);
 * explicit Header selections zoom to 160% unless already inside the 140%-180% reading band.
 */
export function resolveZoomForViewerSelection(params: {
  isInitialField: boolean;
  isTableSelection: boolean;
  prevZoom: number;
  fitPageZoom?: number;
}): number {
  if (params.isTableSelection) {
    return params.fitPageZoom ?? TABLE_FULL_PAGE_ZOOM;
  }
  if (params.isInitialField) {
    return params.prevZoom;
  }
  if (params.prevZoom < 140 || params.prevZoom > 180) {
    return HEADER_OPTIMAL_ZOOM;
  }
  return params.prevZoom;
}
