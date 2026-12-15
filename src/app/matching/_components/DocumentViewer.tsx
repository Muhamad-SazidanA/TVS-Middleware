"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import {
  DocumentPageSkeleton,
  ThumbnailStripSkeleton,
} from "./MatchingSkeletons";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import {
  RotateCw,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  Grid,
  FileText,
  AlertCircle,
  RefreshCw,
  ArrowLeft,
  Flag,
  X,
} from "lucide-react";
import { normalizeDocCode } from "~/lib/vendorReportConstants";
import {
  formatReportShortDate,
  type VendorReportRecord,
} from "~/lib/vendorReportUiHelpers";
import type { BatchDocumentModel, ComparisonFieldModel, NormalizedBbox } from "./detailTypes";
import {
  filterHeaderHighlightFields,
  isActiveTableSelection,
  resolveViewerFieldPage,
  resolveZoomForViewerSelection,
  computeFitContainerZoom,
} from "./viewerSelectionHelpers";

export interface ViewerHighlightItem {
  id: string;
  fieldId: string;
  number?: string;
  rowNumber?: number;
  label: string;
  bbox: NormalizedBbox;
  page: number;
  status?: string;
  isTableItem?: boolean;
  rowIndex?: number;
}

// Configure PDF.js worker locally from /public (0ms network latency, no unpkg CDN delay)
if (typeof window !== "undefined") {
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
}

const PDF_OPTIONS = {
  cMapUrl: "/cmaps/",
  standardFontDataUrl: "/standard_fonts/",
};

// Resilient Page Error Boundary to prevent "Invalid page request" from crashing the view
class PageErrorBoundary extends React.Component<
  { children: React.ReactNode; fallback: React.ReactNode; resetKey: unknown },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; fallback: React.ReactNode; resetKey: unknown }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidUpdate(prevProps: { resetKey: unknown }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }
  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

export interface DocumentViewerProps {
  // Document selection
  pibDoc: BatchDocumentModel;
  supportingDocs: BatchDocumentModel[];
  currentDocCode: string; // "PIB" or supporting doc code
  onSelectDocCode: (code: string) => void;

  // Comparison fields & active field
  fields: ComparisonFieldModel[];
  activeFieldId: string | null;
  onSelectField: (fieldId: string | null) => void;

  // Explicit page navigation request (e.g. from line items card click)
  targetPage?: { page: number; timestamp: number } | null;

  // Optional back callback (returns to files / batch list)
  onBack?: () => void;

  // Report to Vendor triggers & status badges
  latestReportByDetailId?: Record<number, VendorReportRecord>;
  onFlagDocument?: (detailId: number, docCode: string) => void;

  className?: string;
}

export default function DocumentViewer({
  pibDoc,
  supportingDocs,
  currentDocCode,
  onSelectDocCode: _onSelectDocCode,
  fields,
  activeFieldId,
  onSelectField,
  targetPage,
  onBack,
  latestReportByDetailId,
  onFlagDocument,
  className = "",
}: DocumentViewerProps) {
  // Identify currently active document (fall back to first supporting doc when PIB is absent in Stage 1)
  const isPibActive = currentDocCode.toUpperCase() === "PIB";
  const activeDoc: BatchDocumentModel = isPibActive
    ? pibDoc.id > 0
      ? pibDoc
      : supportingDocs[0] || pibDoc
    : supportingDocs.find(
        (d) => d.code.toLowerCase() === currentDocCode.toLowerCase()
      ) || (pibDoc.id > 0 ? pibDoc : supportingDocs[0] || pibDoc);

  // PDF Viewport state
  const [numPages, setNumPages] = useState<number | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(1); // Target requested page
  const [pageInput, setPageInput] = useState<string>("1");
  const [zoomMode, setZoomMode] = useState<"fit" | "manual">("fit");
  const [zoom, setZoom] = useState<number>(100);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [rotation, setRotation] = useState<number>(0);
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isNotFound, setIsNotFound] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Double-buffering slots for seamless, flicker-free page transitions:
  // Slot 0 and Slot 1 hold page numbers. activeSlot is the currently visible one.
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0);
  const [slot0Page, setSlot0Page] = useState<number>(1);
  const [slot1Page, setSlot1Page] = useState<number | null>(null);
  const renderedSlot0Ref = useRef<number | null>(null);
  const renderedSlot1Ref = useRef<number | null>(null);

  // Safe clamped target page number
  const safeTargetPage =
    numPages && numPages > 0
      ? Math.min(Math.max(1, currentPage || 1), numPages)
      : 1;

  // Currently visible rendered page number on the active slot
  const visiblePage = activeSlot === 0 ? slot0Page : (slot1Page ?? slot0Page);
  const safeVisiblePage =
    numPages && numPages > 0
      ? Math.min(Math.max(1, visiblePage || 1), numPages)
      : 1;

  const isRenderingTarget = safeTargetPage !== safeVisiblePage;
  const targetPageRef = useRef<number>(safeTargetPage);
  targetPageRef.current = safeTargetPage;

  // Detect landscape documents (e.g. WL, MS, or width > height)
  const isLandscapeDoc =
    activeDoc.code?.toUpperCase() === "WL" ||
    activeDoc.code?.toUpperCase() === "MS";

  // Dynamic page dimensions for virtualization placeholders (portrait: 795 x 1123, landscape: 1123 x 795)
  const [pageSize, setPageSize] = useState<{ width: number; height: number }>({
    width: isLandscapeDoc ? 1123 : 795,
    height: isLandscapeDoc ? 795 : 1123,
  });

  // Suppress harmless pdfjs cancellation / abort errors when navigating rapidly
  useEffect(() => {
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg = reason?.message || String(reason || "");
      const name = reason?.name || "";
      if (
        name === "AbortError" ||
        name === "RenderingCancelledException" ||
        msg.includes("signal is aborted") ||
        msg.includes("RenderingCancelledException") ||
        msg.includes("Worker was destroyed") ||
        msg.includes("cancelled")
      ) {
        event.preventDefault();
      }
    };

    window.addEventListener("unhandledrejection", handleUnhandledRejection);
    return () => {
      window.removeEventListener("unhandledrejection", handleUnhandledRejection);
    };
  }, []);

  const handlePageLoadSuccess = useCallback(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (page: any) => {
      const w = page.originalWidth || page.width;
      const h = page.originalHeight || page.height;
      if (w && h) {
        setPageSize((prev) => {
          if (Math.round(prev.width) === Math.round(w) && Math.round(prev.height) === Math.round(h)) {
            return prev;
          }
          return { width: Math.round(w), height: Math.round(h) };
        });
      }
    },
    []
  );

  const isLandscape =
    isLandscapeDoc ||
    pageSize.width > pageSize.height;

  const baseWidth = pageSize.width || (isLandscape ? 1123 : 795);
  const baseHeight = pageSize.height || (isLandscape ? 795 : 1123);

  const fitZoom = useMemo(
    () =>
      computeFitContainerZoom({
        containerWidth: containerSize.width,
        containerHeight: containerSize.height,
        pageWidth: baseWidth,
        pageHeight: baseHeight,
        rotation,
      }),
    [containerSize.width, containerSize.height, baseWidth, baseHeight, rotation]
  );

  const scaledWidth = Math.round(baseWidth * (zoom / 100));
  const scaledHeight = Math.round(baseHeight * (zoom / 100));

  // Sync pageInput with safeTargetPage
  useEffect(() => {
    setPageInput(String(safeTargetPage));
  }, [safeTargetPage]);

  const containerRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const activeHighlightRef = useRef<HTMLButtonElement | null>(null);
  const lastCenteredFieldRef = useRef<string | null>(null);
  const lastTargetTimestampRef = useRef<number | null>(null);
  const isProgrammaticScrollRef = useRef<boolean>(false);
  const scrollTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Measure available PDF viewport container dynamically so initial load fits 100% of container width
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const nextW = Math.round(el.clientWidth);
      const nextH = Math.round(el.clientHeight);
      setContainerSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
      );
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => measure());
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // Keep PDF scaled to 100% of available container size while in automatic "fit" mode
  useEffect(() => {
    if (zoomMode === "fit" && containerSize.width > 0) {
      setZoom(fitZoom);
    }
  }, [zoomMode, fitZoom, containerSize.width]);

  // Mouse drag-to-pan & wheel zoom support
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number }>({
    x: 0,
    y: 0,
    scrollLeft: 0,
    scrollTop: 0,
  });
  const [isPanning, setIsPanning] = useState(false);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const container = containerRef.current;
    if (!container) return;

    const target = e.target as HTMLElement;
    if (target.closest("button") || target.closest("input") || target.closest("select")) {
      return;
    }

    isDraggingRef.current = true;
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      scrollLeft: container.scrollLeft,
      scrollTop: container.scrollTop,
    };
    setIsPanning(true);
  }, []);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    const container = containerRef.current;
    if (!container) return;

    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;

    container.scrollLeft = dragStartRef.current.scrollLeft - dx;
    container.scrollTop = dragStartRef.current.scrollTop - dy;
  }, []);

  const handleMouseUp = useCallback(() => {
    isDraggingRef.current = false;
    setIsPanning(false);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 15 : -15;
        setZoomMode("manual");
        setZoom((z) => Math.min(Math.max(35, z + delta), 200));
      }
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      container.removeEventListener("wheel", handleWheel);
    };
  }, []);

  const currentDocKey = `${activeDoc.code}-${activeDoc.id}-${activeDoc.fileUrl}`;
  const lastDocKeyRef = useRef<string>("");
  const loadedDocKeyRef = useRef<string | null>(null);
  const pendingTargetPageRef = useRef<number | null>(null);
  const pendingTableScrollPageRef = useRef<number | null>(null);
  const zoomRef = useRef<number>(100);
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  // Helper to change page seamlessly
  const changeToPage = useCallback(
    (pageNum: number, shouldScroll: boolean = false) => {
      if (!numPages || loadedDocKeyRef.current !== currentDocKey) {
        pendingTargetPageRef.current = pageNum;
        return;
      }
      pendingTargetPageRef.current = null;
      const clamped = Math.min(Math.max(1, pageNum), numPages);
      setCurrentPage(clamped);
      setPageInput(String(clamped));

      if (shouldScroll) {
        isProgrammaticScrollRef.current = true;
        if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            pageRefs.current[clamped]?.scrollIntoView({ behavior: "smooth", block: "start" });
          });
        });
        scrollTimeoutRef.current = setTimeout(() => {
          isProgrammaticScrollRef.current = false;
        }, 800);
      }

      setSlot0Page(clamped);
      renderedSlot0Ref.current = clamped;
    },
    [numPages, currentDocKey]
  );

  // Navigate to a table row's target page in container-fit full-page zoom without bounding boxes
  const navigateToTableFullPage = useCallback(
    (pageNum: number) => {
      setZoomMode("fit");
      setZoom(fitZoom);
      if (zoomRef.current !== fitZoom || loadedDocKeyRef.current !== currentDocKey) {
        pendingTableScrollPageRef.current = pageNum;
        changeToPage(pageNum, false);
      } else {
        pendingTableScrollPageRef.current = null;
        changeToPage(pageNum, true);
      }
    },
    [changeToPage, currentDocKey, fitZoom]
  );

  // Slot render handlers
  const handleSlotRenderSuccess = useCallback(
    (slotIndex: 0 | 1, renderedPage: number) => {
      if (slotIndex === 0) {
        renderedSlot0Ref.current = renderedPage;
      } else {
        renderedSlot1Ref.current = renderedPage;
      }
      if (renderedPage === targetPageRef.current) {
        setActiveSlot(slotIndex);
      }
    },
    []
  );

  const handleSlotRenderError = useCallback(
    (slotIndex: 0 | 1, renderedPage: number, err: unknown) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const anyErr = err as any;
      if (anyErr?.message?.includes("cancelled") || anyErr?.name === "RenderingCancelledException") {
        return;
      }
      if (slotIndex === 0) {
        if (renderedSlot0Ref.current === renderedPage) renderedSlot0Ref.current = null;
      } else {
        if (renderedSlot1Ref.current === renderedPage) renderedSlot1Ref.current = null;
      }
      console.warn(`[DocumentViewer] Slot ${slotIndex} page ${renderedPage} render error:`, err);
      // Fallback: if render fails for target page, still swap so UI doesn't hang indefinitely
      if (renderedPage === targetPageRef.current) {
        setActiveSlot(slotIndex);
      }
    },
    []
  );

  // Fallback safety timer: if target page rendering does not complete within 3s, swap slot
  useEffect(() => {
    if (isRenderingTarget) {
      const timer = setTimeout(() => {
        const inactiveSlot = activeSlot === 0 ? 1 : 0;
        const targetOnInactive = inactiveSlot === 0 ? slot0Page : slot1Page;
        if (targetOnInactive === safeTargetPage) {
          setActiveSlot(inactiveSlot);
        }
      }, 3000);
      return () => clearTimeout(timer);
    }
  }, [isRenderingTarget, activeSlot, slot0Page, slot1Page, safeTargetPage]);

  // Reset viewer state ONLY when active document identity actually changes
  useEffect(() => {
    if (lastDocKeyRef.current !== currentDocKey) {
      lastDocKeyRef.current = currentDocKey;
      loadedDocKeyRef.current = null;
      lastCenteredFieldRef.current = null;
      containerRef.current?.scrollTo({ top: 0, left: 0 });
      setIsLoading(true);
      setIsNotFound(false);
      setLoadError(null);
      setNumPages(null);
      setCurrentPage(1);
      setPageInput("1");
      setSlot0Page(1);
      setSlot1Page(null);
      setActiveSlot(0);
      renderedSlot0Ref.current = null;
      renderedSlot1Ref.current = null;
      const isLandscapeNext =
        activeDoc.code?.toUpperCase() === "WL" ||
        activeDoc.code?.toUpperCase() === "MS";
      setPageSize({
        width: isLandscapeNext ? 1123 : 795,
        height: isLandscapeNext ? 795 : 1123,
      });
      if (!activeFieldId) {
        setZoomMode("fit");
      }
    }
  }, [currentDocKey, activeDoc.code, activeFieldId]);

  const handleDocumentLoadSuccess = ({ numPages: loadedPages }: { numPages: number }) => {
    loadedDocKeyRef.current = currentDocKey;
    setNumPages(loadedPages);
    setIsLoading(false);
    setLoadError(null);
    setIsNotFound(false);
    const activeHlPage = activeFieldId
      ? allHighlights.find((h) => isHighlightActive(h))?.page
      : undefined;
    const activeFieldPage = resolveViewerFieldPage(
      activeFieldId,
      fields,
      isPibActive,
      pibDoc.id,
      currentDocCode
    );
    const requestedP =
      pendingTargetPageRef.current || activeHlPage || activeFieldPage || targetPage?.page || 1;
    pendingTargetPageRef.current = null;
    const initialP = Math.min(Math.max(1, requestedP), loadedPages);
    setCurrentPage(initialP);
    setPageInput(String(initialP));
    setSlot0Page(initialP);
    setSlot1Page(null);
    setActiveSlot(0);
    renderedSlot0Ref.current = null;
    renderedSlot1Ref.current = null;

    if (pendingTableScrollPageRef.current !== null) {
      pendingTableScrollPageRef.current = initialP;
    } else if (initialP > 1) {
      isProgrammaticScrollRef.current = true;
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
      scrollTimeoutRef.current = setTimeout(() => {
        isProgrammaticScrollRef.current = false;
      }, 1200);
      setTimeout(() => {
        pageRefs.current[initialP]?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 80);
    }
  };

  // If a pending page request was buffered while PDF was loading, execute it once numPages arrives
  useEffect(() => {
    if (numPages && pendingTargetPageRef.current) {
      const p = pendingTargetPageRef.current;
      pendingTargetPageRef.current = null;
      changeToPage(p);
    }
  }, [numPages, changeToPage]);

  const handleDocumentLoadError = (err: Error) => {
    const msg = err?.message || "";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const name = (err as any)?.name || "";
    const isMissing =
      msg.includes("404") ||
      msg.includes("Unexpected server response (404)") ||
      msg.includes("Missing PDF") ||
      msg.includes("not found") ||
      name === "MissingPDFException" ||
      name === "UnexpectedResponseException";

    if (isMissing) {
      setIsNotFound(true);
      setIsLoading(false);
      setLoadError(null);
      return;
    }
    console.warn(`[DocumentViewer] Load error for ${activeDoc.fileName}:`, msg);
    setIsLoading(false);
    setLoadError(msg || "Dokumen fisik tidak tersedia");
  };

  // Zoom handlers
  const handleZoomIn = () => {
    setZoomMode("manual");
    setZoom((z) => Math.min(z + 15, 200));
  };
  const handleZoomOut = () => {
    setZoomMode("manual");
    setZoom((z) => Math.max(z - 15, 35));
  };
  const handleZoomReset = () => {
    setZoomMode("fit");
    setZoom(fitZoom);
    containerRef.current?.scrollTo({ left: 0, behavior: "smooth" });
  };

  const handleClearFocus = useCallback(
    (e?: React.SyntheticEvent) => {
      e?.stopPropagation();
      lastCenteredFieldRef.current = null;
      setZoomMode("fit");
      setZoom(fitZoom);
      onSelectField(null);
      containerRef.current?.scrollTo({ left: 0, behavior: "smooth" });
    },
    [fitZoom, onSelectField]
  );

  // Rotate handler
  const handleRotate = () => {
    setRotation((prev) => (prev + 90) % 360);
  };

  // Page navigation handlers
  const handlePrevPage = () => {
    if (safeTargetPage > 1) {
      changeToPage(safeTargetPage - 1, true);
    }
  };
  const handleNextPage = () => {
    if (numPages && safeTargetPage < numPages) {
      changeToPage(safeTargetPage + 1, true);
    }
  };

  // 1. Header field highlights (Table items are excluded even in grid mode)
  const headerHighlights = useMemo<ViewerHighlightItem[]>(() => {
    return filterHeaderHighlightFields(fields, isPibActive, currentDocCode).map((f) => {
      const bbox = isPibActive ? f.pibBbox : f.supportingBbox;
      const page = isPibActive ? f.pibPage : f.supportingPage;
      return {
        id: `hdr-${f.id}`,
        fieldId: f.id,
        number: f.number,
        label: f.label,
        bbox: bbox!,
        page: bbox?.page ?? page ?? 1,
        status: f.status,
        isTableItem: false,
      };
    });
  }, [fields, isPibActive, currentDocCode]);

  // In matching section, only header fields are matched and highlighted
  const allHighlights = useMemo<ViewerHighlightItem[]>(() => {
    return headerHighlights;
  }, [headerHighlights]);

  // Helper to check if a highlight is active
  const isHighlightActive = useCallback(
    (hl: ViewerHighlightItem): boolean => {
      if (!activeFieldId) return false;
      return activeFieldId.toLowerCase().trim() === hl.fieldId.toLowerCase().trim();
    },
    [activeFieldId]
  );

  // Label for the active Header focus pill in the toolbar
  const activeHeaderFieldLabel = useMemo(() => {
    if (!activeFieldId || isActiveTableSelection(activeFieldId, fields)) return null;
    const matchHl = allHighlights.find((h) => isHighlightActive(h));
    if (matchHl) {
      return matchHl.number ? `${matchHl.number}. ${matchHl.label}` : matchHl.label;
    }
    const matchField = fields.find(
      (f) => f.id.toLowerCase().trim() === activeFieldId.toLowerCase().trim()
    );
    if (!matchField) return null;
    return matchField.number ? `${matchField.number}. ${matchField.label}` : matchField.label;
  }, [activeFieldId, fields, allHighlights, isHighlightActive]);

  // Clear activeHighlightRef whenever activeFieldId or visible page changes
  useEffect(() => {
    activeHighlightRef.current = null;
  }, [activeFieldId, safeTargetPage]);

  // Centering on active highlight
  const scrollToHighlight = useCallback(
    (_fieldId: string) => {
      const container = containerRef.current;
      if (!container || container.clientWidth === 0) return;

      const hl = allHighlights.find((h) => isHighlightActive(h) && Number(h.page || 1) === safeTargetPage);
      if (!hl?.bbox) return;

      const pageEl = pageRefs.current[safeTargetPage];

      isProgrammaticScrollRef.current = true;
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
      scrollTimeoutRef.current = setTimeout(() => {
        isProgrammaticScrollRef.current = false;
      }, 800);

      if (activeHighlightRef.current) {
        const boxRect = activeHighlightRef.current.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const deltaX = boxRect.left + boxRect.width / 2 - (containerRect.left + containerRect.width / 2);
        const deltaY = boxRect.top + boxRect.height / 2 - (containerRect.top + containerRect.height / 2);
        container.scrollTo({
          left: Math.max(0, container.scrollLeft + deltaX),
          top: Math.max(0, container.scrollTop + deltaY),
          behavior: "smooth",
        });
      } else if (pageEl) {
        const pageRect = pageEl.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const boxCenterX = pageRect.left + ((hl.bbox.x + hl.bbox.width / 2) / 100) * pageRect.width;
        const boxCenterY = pageRect.top + ((hl.bbox.y + hl.bbox.height / 2) / 100) * pageRect.height;
        const deltaX = boxCenterX - (containerRect.left + containerRect.width / 2);
        const deltaY = boxCenterY - (containerRect.top + containerRect.height / 2);
        container.scrollTo({
          left: Math.max(0, container.scrollLeft + deltaX),
          top: Math.max(0, container.scrollTop + deltaY),
          behavior: "smooth",
        });
      }
    },
    [allHighlights, isHighlightActive, safeTargetPage]
  );

  // Navigate page and adjust zoom when activeFieldId or active document changes
  useEffect(() => {
    if (!activeFieldId || isNotFound) {
      lastCenteredFieldRef.current = null;
      return;
    }
    const targetFieldKey = `${currentDocKey}::${activeFieldId}`;
    if (targetFieldKey === lastCenteredFieldRef.current) return;
    lastCenteredFieldRef.current = targetFieldKey;

    const isTableTarget = isActiveTableSelection(activeFieldId, fields);
    if (isTableTarget) {
      setZoomMode("fit");
    } else {
      setZoomMode("manual");
    }

    setZoom((prevZoom) =>
      resolveZoomForViewerSelection({
        isInitialField: false,
        isTableSelection: isTableTarget,
        prevZoom,
        fitPageZoom: fitZoom,
      })
    );

    if (!isTableTarget) {
      pendingTableScrollPageRef.current = null;
      const hl = allHighlights.find((h) => isHighlightActive(h));
      if (hl && hl.page && typeof hl.page === "number" && !isNaN(hl.page)) {
        changeToPage(hl.page, true);
        return;
      }
    }

    const pageFallback = resolveViewerFieldPage(
      activeFieldId,
      fields,
      isPibActive,
      pibDoc.id,
      currentDocCode
    );
    if (pageFallback) {
      if (isTableTarget) {
        navigateToTableFullPage(pageFallback);
      } else {
        changeToPage(pageFallback, true);
      }
    }
  }, [activeFieldId, currentDocKey, isNotFound, isPibActive, pibDoc.id, currentDocCode, fields, allHighlights, isHighlightActive, changeToPage, navigateToTableFullPage, fitZoom]);

  // Center on Header highlight or scroll to Table page top once zoom/layout settles
  useEffect(() => {
    if (activeFieldId && safeTargetPage) {
      const hl = allHighlights.find((h) => isHighlightActive(h) && Number(h.page || 1) === safeTargetPage);
      if (hl) {
        const timer = setTimeout(() => {
          requestAnimationFrame(() => {
            scrollToHighlight(activeFieldId);
          });
        }, 120);
        return () => clearTimeout(timer);
      }
    }

    if (
      pendingTableScrollPageRef.current !== null &&
      loadedDocKeyRef.current === currentDocKey &&
      numPages &&
      zoomMode === "fit"
    ) {
      const targetP = Math.min(Math.max(1, pendingTableScrollPageRef.current), numPages);
      isProgrammaticScrollRef.current = true;
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
      scrollTimeoutRef.current = setTimeout(() => {
        isProgrammaticScrollRef.current = false;
      }, 800);
      const timer = setTimeout(() => {
        pendingTableScrollPageRef.current = null;
        requestAnimationFrame(() => {
          pageRefs.current[targetP]?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [activeFieldId, safeTargetPage, zoom, zoomMode, numPages, currentDocKey, allHighlights, isHighlightActive, scrollToHighlight]);

  // Handle explicit target page navigation (e.g. from header/table row click)
  useEffect(() => {
    if (targetPage && targetPage.page && targetPage.timestamp !== lastTargetTimestampRef.current) {
      lastTargetTimestampRef.current = targetPage.timestamp;

      if (isActiveTableSelection(activeFieldId, fields)) {
        navigateToTableFullPage(targetPage.page);
        return;
      }

      pendingTableScrollPageRef.current = null;
      changeToPage(targetPage.page, true);

      // User explicit click: ensure optimal auto-zoom
      if (activeFieldId) {
        setZoomMode("manual");
        setZoom((prevZoom) =>
          resolveZoomForViewerSelection({
            isInitialField: false,
            isTableSelection: false,
            prevZoom,
            fitPageZoom: fitZoom,
          })
        );
      }
    }
  }, [targetPage, changeToPage, navigateToTableFullPage, activeFieldId, fields, fitZoom]);

  // Render bounding box highlights overlay for a given page number
  const renderHighlightsOverlay = (pageNumber: number) => {
    const pageHighlights = allHighlights.filter((h) => Number(h.page) === pageNumber);

    const visibleHighlights = pageHighlights.filter((hl) => {
      const isActive = isHighlightActive(hl);
      return showGrid || isActive;
    });

    if (visibleHighlights.length === 0) return null;

    return (
      <div className="absolute inset-0 pointer-events-none" style={{ width: "100%", height: "100%" }}>
        {visibleHighlights.map((hl) => {
          const isActive = isHighlightActive(hl);
          const { x, y, width, height } = hl.bbox;
          const isTable = Boolean(hl.isTableItem);
          const displayLabel = isTable
            ? `Baris #${hl.rowNumber}`
            : hl.number
            ? `${hl.number}. ${hl.label}`
            : hl.label;
          const showBadge =
            !isTable ||
            hl.label.toLowerCase().includes("pos tarif") ||
            hl.label.toLowerCase().includes("hs") ||
            x < 25;
          const badgeVerticalClass = y < 4 ? "-bottom-5" : "-top-5";

          return (
            <div
              key={hl.id}
              className={`absolute pointer-events-none group ${isActive ? "z-30" : "z-10"}`}
              style={{
                left: `${x}%`,
                top: `${y}%`,
                width: `${width}%`,
                height: `${height}%`,
              }}
            >
              <button
                ref={isActive ? (el) => { if (el) activeHighlightRef.current = el; } : null}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setZoomMode("manual");
                  setZoom((prevZoom) =>
                    resolveZoomForViewerSelection({
                      isInitialField: false,
                      isTableSelection: false,
                      prevZoom,
                      fitPageZoom: fitZoom,
                    })
                  );
                  onSelectField(hl.fieldId);
                }}
                className={`w-full h-full pointer-events-auto transition-all cursor-pointer text-left block ${
                  isActive
                    ? "border-2 border-blue-600 bg-blue-500/15 ring-2 ring-blue-400/40 ring-offset-1 rounded-xs"
                    : "border border-emerald-500/40 bg-emerald-500/5 hover:border-emerald-600 hover:bg-emerald-500/20 rounded-xs"
                }`}
                title={
                  isTable
                    ? `Baris #${hl.rowNumber}: ${hl.label} (Klik untuk pilih)`
                    : `${hl.number ? `${hl.number}. ` : ""}${hl.label} (Klik untuk pilih)`
                }
              />

              {/* Badge: Active box also displays an inline Close (×) button to exit focus & Fit page */}
              {showBadge && (
                <div
                  className={`absolute ${badgeVerticalClass} left-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-bold shadow-xs select-none whitespace-nowrap z-40 ${
                    isActive
                      ? "bg-blue-600 text-white ring-1 ring-blue-700 pointer-events-auto"
                      : "bg-emerald-700/85 text-white pointer-events-none"
                  }`}
                >
                  <span>{displayLabel}</span>
                  {isActive && (
                    <button
                      type="button"
                      onClick={handleClearFocus}
                      className="inline-flex items-center justify-center rounded-full bg-blue-700/70 hover:bg-blue-800 text-white p-0.5 transition-colors cursor-pointer"
                      title="Tutup fokus bounding box & Fit halaman"
                      aria-label="Tutup fokus bounding box"
                    >
                      <X className="w-2.5 h-2.5 stroke-[2.75]" />
                    </button>
                  )}
                </div>
              )}

              {/* Hover Tooltip (non-active boxes) */}
              {!isActive && (
                <span className="absolute -bottom-6 left-0 px-1.5 py-0.5 rounded-md bg-slate-900 text-white text-[10px] font-medium whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none shadow-md z-40">
                  {isTable ? `Baris #${hl.rowNumber}: ${hl.label}` : `${hl.number ? `${hl.number}. ` : ""}${hl.label}`}
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  // Viewport-aware tracking of visible page synchronized with reading focus line (40% viewport height)
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !numPages || numPages <= 1) return;

    let rafId: number | null = null;

    const handleScroll = () => {
      if (isProgrammaticScrollRef.current) return;

      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (!container) return;

        const containerRect = container.getBoundingClientRect();
        // Focus line at 40% of container viewport height (where user reading focus sits)
        const focusY = containerRect.top + containerRect.height * 0.4;

        // Extreme bounds check: lock to page 1 at top, and numPages at bottom
        if (container.scrollTop <= 30) {
          if (safeTargetPage !== 1) {
            changeToPage(1, false);
          }
          return;
        }

        if (container.scrollHeight - (container.scrollTop + container.clientHeight) <= 30) {
          if (safeTargetPage !== numPages) {
            changeToPage(numPages, false);
          }
          return;
        }

        // 1. Primary check: which page covers the focus line
        let targetPage: number | null = null;
        for (let p = 1; p <= numPages; p++) {
          const el = pageRefs.current[p];
          if (!el) continue;
          const rect = el.getBoundingClientRect();
          if (rect.top <= focusY && rect.bottom > focusY) {
            targetPage = p;
            break;
          }
        }

        // 2. Fallback check: if in inter-page margins, pick the page with maximum visible height
        if (!targetPage) {
          let maxVisible = 0;
          for (let p = 1; p <= numPages; p++) {
            const el = pageRefs.current[p];
            if (!el) continue;
            const rect = el.getBoundingClientRect();
            const visibleTop = Math.max(containerRect.top, rect.top);
            const visibleBottom = Math.min(containerRect.bottom, rect.bottom);
            const visibleHeight = Math.max(0, visibleBottom - visibleTop);
            if (visibleHeight > maxVisible) {
              maxVisible = visibleHeight;
              targetPage = p;
            }
          }
        }

        if (targetPage && targetPage !== safeTargetPage) {
          changeToPage(targetPage, false);
        }
      });
    };

    container.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      container.removeEventListener("scroll", handleScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [numPages, safeTargetPage, changeToPage]);

  const documentSkeletonContent = (
    <div className="flex flex-col items-center py-4 w-fit min-w-full min-h-full space-y-4">
      <DocumentPageSkeleton width={scaledWidth} height={scaledHeight} />
    </div>
  );

  return (
    <div className={`flex flex-col h-full bg-slate-50/70 rounded-2xl border border-slate-200/90 overflow-hidden shadow-xs ${className}`}>
      {/* Top Viewer Controls Bar (Unified, Seamless & Clean) */}
      <div className="bg-white border-b border-slate-200/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        {/* Left: Back Button + Active Doc Label */}
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200/70 active:bg-slate-200 text-slate-700 hover:text-slate-900 rounded-lg text-xs font-medium transition-colors cursor-pointer select-none shrink-0"
              title="Kembali ke daftar file"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span>Kembali</span>
            </button>
          )}
          {activeDoc && (
            <span
              className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100/80 text-slate-800 border border-slate-200/80 whitespace-nowrap shrink-0"
              title={activeDoc.fileName}
            >
              {activeDoc.name || activeDoc.code}
            </span>
          )}
          {activeDoc &&
            activeDoc.id > 0 &&
            normalizeDocCode(activeDoc.code) &&
            (() => {
              const sentReport = latestReportByDetailId?.[activeDoc.id];
              const reportedDate =
                sentReport?.status === "SENT"
                  ? formatReportShortDate(sentReport.sentAt || sentReport.createdAt)
                  : "";
              return (
                <>
                  {reportedDate && (
                    <span
                      className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap shrink-0"
                      title={`Terakhir dikirim ke ${sentReport?.recipientEmail}`}
                    >
                      Reported &bull; {reportedDate}
                    </span>
                  )}
                  {onFlagDocument && (
                    <button
                      type="button"
                      onClick={() => onFlagDocument(activeDoc.id, activeDoc.code)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 hover:text-rose-700 transition-colors cursor-pointer shrink-0"
                      title="Laporkan kesalahan / mismatch dokumen ini ke Vendor"
                      aria-label={`Report ${activeDoc.code} ke Vendor`}
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Report</span>
                    </button>
                  )}
                </>
              );
            })()}
          {activeHeaderFieldLabel && (
            <button
              type="button"
              onClick={handleClearFocus}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 transition-colors cursor-pointer min-w-0 max-w-[190px] shrink"
              title={`Fokus aktif: ${activeHeaderFieldLabel} — klik untuk tutup bounding box & Fit halaman`}
            >
              <span className="truncate">{activeHeaderFieldLabel}</span>
              <X className="w-3 h-3 shrink-0" />
            </button>
          )}
        </div>

        {/* Right: Streamlined Toolbar Controls */}
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
          {/* Tampilkan grid toggle */}
          <button
            type="button"
            onClick={() => setShowGrid((prev) => !prev)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors cursor-pointer select-none ${
              showGrid
                ? "bg-blue-50 text-blue-700 border-blue-200 font-semibold"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900"
            }`}
            title="Tampilkan seluruh bounding box field pada halaman ini"
          >
            <Grid className="w-3.5 h-3.5 text-slate-500" />
            <span>Tampilkan grid</span>
          </button>

          {/* Rotate Button */}
          <button
            type="button"
            onClick={handleRotate}
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 transition-colors cursor-pointer"
            title="Putar halaman 90°"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          {/* Page Navigation */}
          <div className="flex items-center bg-white border border-slate-200 rounded-lg px-1 py-0.5">
            <button
              type="button"
              onClick={handlePrevPage}
              disabled={isNotFound || safeTargetPage <= 1 || isLoading}
              className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              title="Halaman sebelumnya"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <div className="flex items-center gap-1 px-1">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={pageInput}
                onChange={(e) => {
                  const clean = e.target.value.replace(/[^0-9]/g, "");
                  setPageInput(clean);
                }}
                onBlur={(e) => {
                  const val = parseInt(e.target.value, 10);
                  const maxPages = numPages || safeTargetPage;
                  const clamped =
                    isNaN(val) || val < 1
                      ? safeTargetPage
                      : Math.min(Math.max(1, val), maxPages);
                  e.target.value = String(clamped);
                  setPageInput(String(clamped));
                  changeToPage(clamped, true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const inputEl = e.target as HTMLInputElement;
                    const val = parseInt(inputEl.value, 10);
                    const maxPages = numPages || safeTargetPage;
                    const clamped =
                      isNaN(val) || val < 1
                        ? safeTargetPage
                        : Math.min(Math.max(1, val), maxPages);
                    inputEl.value = String(clamped);
                    setPageInput(String(clamped));
                    changeToPage(clamped, true);
                    inputEl.blur();
                  }
                }}
                className="w-10 text-center text-xs font-mono font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded py-0.5 focus:outline-none focus:border-blue-600 focus:bg-white"
              />
              <span className="text-xs font-mono text-slate-500">
                / {numPages || "-"}
              </span>
              {isRenderingTarget && (
                <span title="Memuat halaman...">
                  <RefreshCw className="w-3 h-3 text-blue-600 animate-spin shrink-0 ml-0.5" />
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleNextPage}
              disabled={isNotFound || !numPages || safeTargetPage >= numPages || isLoading}
              className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              title="Halaman berikutnya"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Zoom Controls */}
          <div className="flex items-center bg-white border border-slate-200 rounded-lg px-1 py-0.5">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={isNotFound || zoom <= 35}
              className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              title="Perkecil zoom"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleZoomReset}
              disabled={isNotFound}
              className="px-1.5 text-[11px] font-mono text-slate-700 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer select-none"
              title="Sesuaikan 100% ukuran panel (Fit)"
            >
              {zoomMode === "fit" ? `Fit ${zoom}%` : `${zoom}%`}
            </button>
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={isNotFound || zoom >= 200}
              className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              title="Perbesar zoom"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 3. Main Body: Split between Vertical Thumbnail Strip & Central Canvas Viewport */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Far-Left Vertical Thumbnail Strip (OUTSIDE <Document>, permanently stable layout) */}
        <div className="w-16 sm:w-20 bg-white border-r border-slate-200/80 shrink-0 overflow-y-auto no-scrollbar p-1.5 space-y-1.5 flex flex-col items-center">
          <div className="text-[9px] font-semibold text-slate-400 tracking-wider mb-0.5 w-full text-center select-none">
            Hal.
          </div>
          {numPages && numPages > 0 ? (
            Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => {
              const isSelectedPage = safeTargetPage === pageNum;
              const isRenderingThis = isSelectedPage && isRenderingTarget;
              return (
                <button
                  key={pageNum}
                  type="button"
                  onClick={() => changeToPage(pageNum, true)}
                  className={`group w-full flex flex-col items-center rounded-lg p-1.5 transition-all cursor-pointer select-none ${
                    isSelectedPage
                      ? "bg-white text-blue-700 border-2 border-blue-600 shadow-xs ring-2 ring-blue-500/20"
                      : "bg-white hover:bg-slate-100 text-slate-600 border border-slate-200/80 shadow-2xs"
                  }`}
                  title={`Pindah ke Halaman ${pageNum}`}
                >
                  <div
                    className={`w-8 h-10 rounded border flex flex-col justify-between p-1 mb-1 transition-colors ${
                      isSelectedPage
                        ? "bg-blue-50/60 border-blue-300"
                        : "bg-slate-50 border-slate-200 group-hover:border-slate-300"
                    }`}
                  >
                    <div className="space-y-0.5">
                      <div
                        className={`h-0.5 rounded-full w-full ${
                          isSelectedPage ? "bg-blue-500" : "bg-slate-200"
                        }`}
                      />
                      <div
                        className={`h-0.5 rounded-full w-4/5 ${
                          isSelectedPage ? "bg-blue-400" : "bg-slate-200"
                        }`}
                      />
                      <div
                        className={`h-0.5 rounded-full w-3/5 ${
                          isSelectedPage ? "bg-blue-400" : "bg-slate-200"
                        }`}
                      />
                    </div>
                    <div className="flex items-center justify-between w-full">
                      {isRenderingThis && (
                        <RefreshCw className="w-2 h-2 animate-spin text-amber-500" />
                      )}
                      <span
                        className={`text-[7px] font-mono font-bold ml-auto ${
                          isSelectedPage ? "text-blue-600" : "text-slate-400"
                        }`}
                      >
                        {pageNum}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-bold tracking-tight ${
                      isSelectedPage ? "text-blue-700" : "text-slate-600"
                    }`}
                  >
                    Hal. {pageNum}
                  </span>
                </button>
              );
            })
          ) : (
            <div className="py-0.5 w-full">
              <ThumbnailStripSkeleton count={3} />
            </div>
          )}
        </div>

        {/* Central PDF Canvas Viewport Area */}
        <div
          ref={containerRef}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          className={`flex-1 overflow-auto p-3 bg-slate-200/50 relative ${
            isPanning ? "cursor-grabbing select-none" : zoom > fitZoom ? "cursor-grab" : ""
          }`}
        >
          {isNotFound || loadError ? (
            <div className="m-auto p-6 max-w-sm w-full bg-white rounded-2xl border border-slate-200 text-center shadow-xs">
              <div className="w-12 h-12 mx-auto mb-3 rounded-full bg-amber-50 flex items-center justify-center text-amber-600">
                <AlertCircle className="w-6 h-6" />
              </div>
              <h4 className="font-bold text-slate-800 text-sm">Dokumen fisik tidak tersedia</h4>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                File PDF {activeDoc.fileName} belum diunggah untuk batch ini. Data perbandingan tetap dapat ditinjau melalui panel sebelah kanan.
              </p>
              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-center gap-2">
                <span className="text-[11px] font-medium bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md border border-slate-200">
                  {activeDoc.code}
                </span>
              </div>
            </div>
          ) : (
            <Document
              file={activeDoc.fileUrl}
              options={PDF_OPTIONS}
              suspense={false}
              onLoadSuccess={handleDocumentLoadSuccess}
              onLoadError={handleDocumentLoadError}
              loading={documentSkeletonContent}
              error={
                <div className="m-auto p-6 max-w-sm w-full bg-white rounded-2xl border border-slate-200 text-center shadow-xs">
                  <div className="w-12 h-12 mx-auto mb-3 rounded-full bg-amber-50 flex items-center justify-center text-amber-600">
                    <AlertCircle className="w-6 h-6" />
                  </div>
                  <h4 className="font-bold text-slate-800 text-sm">Dokumen fisik tidak tersedia</h4>
                  <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                    File PDF {activeDoc.fileName} belum diunggah untuk batch ini. Data perbandingan tetap dapat ditinjau melalui panel sebelah kanan.
                  </p>
                  <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-center gap-2">
                    <span className="text-[11px] font-medium bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md border border-slate-200">
                      {activeDoc.code}
                    </span>
                  </div>
                </div>
              }
              className="w-fit min-w-full mx-auto flex flex-col items-center min-h-full"
            >
              {numPages && numPages > 0 ? (
                <div className="flex flex-col items-center py-4 w-fit min-w-full min-h-full space-y-4">
                  {Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => {
                    const isWithinBufferWindow = Math.abs(pageNum - safeTargetPage) <= 1;

                    // Pages outside the buffer window render as lightweight placeholder divs with same dimensions
                    if (!isWithinBufferWindow) {
                      return (
                        <div
                          key={`page-placeholder-${pageNum}`}
                          ref={(el) => {
                            pageRefs.current[pageNum] = el;
                          }}
                          data-page-number={pageNum}
                          className="rounded-xl border border-dashed border-slate-300/80 bg-white/60 flex flex-col items-center justify-center text-slate-400 shrink-0 select-none shadow-2xs"
                          style={{
                            width: `${scaledWidth}px`,
                            height: `${scaledHeight}px`,
                            minWidth: `${scaledWidth}px`,
                            minHeight: `${scaledHeight}px`,
                            transform: rotation ? `rotate(${rotation}deg)` : undefined,
                          }}
                        >
                          <div className="flex flex-col items-center gap-1.5 p-4 rounded-xl bg-slate-50/80 border border-slate-200/60">
                            <FileText className="w-7 h-7 text-slate-300" />
                            <span className="text-xs font-bold text-slate-500">Halaman {pageNum}</span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              {isLandscape ? "Landscape (~1123×795)" : "Portrait (~795×1123)"}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    // Buffer / Visible pages: mount PDF <Page> and highlights overlay
                    return (
                      <div
                        key={`page-${pageNum}`}
                        ref={(el) => {
                          pageRefs.current[pageNum] = el;
                        }}
                        data-page-number={pageNum}
                        className="rounded-xl border border-slate-300 bg-white transition-shadow shrink-0 shadow-md relative overflow-hidden"
                        style={{
                          width: `${scaledWidth}px`,
                          minWidth: `${scaledWidth}px`,
                          height: `${scaledHeight}px`,
                          minHeight: `${scaledHeight}px`,
                          transform: rotation ? `rotate(${rotation}deg)` : undefined,
                          transition: "transform 0.2s ease",
                        }}
                      >
                        <PageErrorBoundary
                          resetKey={`page-${activeDoc.fileUrl}-${pageNum}-${zoom}-${rotation}`}
                          fallback={
                            <div
                              className="p-8 text-center text-slate-500 text-xs"
                              style={{ width: `${scaledWidth}px`, height: `${scaledHeight}px` }}
                            >
                              Halaman {pageNum} tidak dapat ditampilkan.
                            </div>
                          }
                        >
                          <Page
                            pageNumber={pageNum}
                            scale={zoom / 100}
                            suspense={false}
                            renderTextLayer={false}
                            renderAnnotationLayer={false}
                            className="overflow-hidden rounded-xl"
                            onLoadSuccess={handlePageLoadSuccess}
                            onRenderSuccess={() => {
                              if (pageNum === safeTargetPage) {
                                handleSlotRenderSuccess(0, pageNum);
                              }
                            }}
                            onRenderError={(err) => {
                              if (pageNum === safeTargetPage) {
                                handleSlotRenderError(0, pageNum, err);
                              }
                            }}
                            loading={
                              <DocumentPageSkeleton
                                width={scaledWidth}
                                height={scaledHeight}
                                embedded
                              />
                            }
                          />
                        </PageErrorBoundary>

                        {/* Bounding Box Highlights */}
                        {renderHighlightsOverlay(pageNum)}
                      </div>
                    );
                  })}
                </div>
              ) : (
                documentSkeletonContent
              )}
            </Document>
          )}
        </div>
      </div>
    </div>
  );
}
