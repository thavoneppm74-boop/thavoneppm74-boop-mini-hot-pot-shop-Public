import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  FileSpreadsheet,
  FileText,
  FolderArchive,
  Loader2,
  Printer,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ReportDocumentType,
  ReportDraft,
  ReportPeriodType,
  SavedReportDocument,
} from '../types/pos';

interface VoiceReportPanelProps {
  draft: ReportDraft | null;
  activeTab: 'draft' | 'archive';
  lastSavedDoc: SavedReportDocument | null;
  onChangeTab: (tab: 'draft' | 'archive') => void;
  onChangeDraft: (draft: ReportDraft | null) => void;
  onDocumentSaved: (doc: SavedReportDocument) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const PERIOD_LABELS: Record<ReportPeriodType, string> = {
  today: 'ມື້ນີ້',
  month: 'ເດືອນນີ້',
  year: 'ປີນີ້',
  all: 'ທັງໝົດ',
};

const REPORT_TYPE_LABELS: Record<ReportDocumentType, string> = {
  sales: 'ລາຍງານຍອດຂາຍ',
  debts: 'ລາຍງານບິນຕິດໜີ້',
  overdue_notice: 'ໃບແຈ້ງເຕືອນຊຳລະໜີ້',
  custom: 'ເອກະສານກຳນົດເອງ',
};

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('lo-LA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function triggerFileDownload(url: string, fileName?: string) {
  const link = document.createElement('a');
  link.href = url;
  if (fileName) link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export const VoiceReportPanel: React.FC<VoiceReportPanelProps> = ({
  draft,
  activeTab,
  lastSavedDoc,
  onChangeTab,
  onChangeDraft,
  onDocumentSaved,
  onNotify,
}) => {
  const [documents, setDocuments] = useState<SavedReportDocument[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [loadingDraft, setLoadingDraft] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'word' | 'pdf' | null>(null);
  const [previewPdfDoc, setPreviewPdfDoc] = useState<SavedReportDocument | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const printIframeRef = useRef<HTMLIFrameElement | null>(null);
  const handledSavedIdRef = useRef<string | null>(null);

  const fetchDocuments = useCallback(async () => {
    setLoadingDocs(true);
    try {
      const res = await fetch('/api/documents');
      if (!res.ok) throw new Error('Failed to load documents');
      const data = (await res.json()) as { documents?: SavedReportDocument[] };
      setDocuments(Array.isArray(data.documents) ? data.documents : []);
    } catch {
      onNotify('ໂຫຼດຄັງເອກະສານບໍ່ສຳເລັດ', 'error');
    } finally {
      setLoadingDocs(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void fetchDocuments();
  }, [fetchDocuments]);

  // Refresh archive & auto-open/download when a document is saved via voice command
  useEffect(() => {
    if (!lastSavedDoc || lastSavedDoc.id === handledSavedIdRef.current) return;
    handledSavedIdRef.current = lastSavedDoc.id;
    void fetchDocuments();
    if (lastSavedDoc.format === 'pdf') {
      setPreviewPdfDoc(lastSavedDoc);
    } else if (lastSavedDoc.format === 'word') {
      triggerFileDownload(
        `/api/documents/${encodeURIComponent(lastSavedDoc.id)}/download`,
        lastSavedDoc.fileName
      );
    }
  }, [fetchDocuments, lastSavedDoc]);

  const handleLoadDraftTemplate = async (params: {
    reportType: ReportDocumentType;
    period?: ReportPeriodType;
    overdueDays?: number;
    title?: string;
    note?: string;
  }) => {
    setLoadingDraft(true);
    try {
      const res = await fetch('/api/documents/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const data = (await res.json()) as { draft?: ReportDraft; error?: string };
      if (!res.ok || !data.draft) {
        throw new Error(data.error || 'Failed to build draft');
      }
      onChangeDraft(data.draft);
      onChangeTab('draft');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'ສ້າງຮ່າງລາຍງານບໍ່ສຳເລັດ',
        'error'
      );
    } finally {
      setLoadingDraft(false);
    }
  };

  const handleRefreshCurrentDraft = async () => {
    if (!draft) return;
    await handleLoadDraftTemplate({
      reportType: draft.reportType,
      period: draft.period,
      overdueDays: draft.overdueDays,
      title: draft.title,
      note: draft.note,
    });
  };

  const handleExport = async (format: 'word' | 'pdf') => {
    if (!draft || exportingFormat) return;
    setExportingFormat(format);
    try {
      const res = await fetch('/api/documents/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft, format }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        document?: SavedReportDocument;
        downloadUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.document) {
        throw new Error(data.error || 'Export failed');
      }
      handledSavedIdRef.current = data.document.id;
      onDocumentSaved(data.document);
      await fetchDocuments();
      if (format === 'word') {
        triggerFileDownload(
          data.downloadUrl || `/api/documents/${encodeURIComponent(data.document.id)}/download`,
          data.document.fileName
        );
        onNotify(`ບັນທຶກໄຟລ໌ Word (${data.document.fileName}) ຮຽບຮ້ອຍແລ້ວ`, 'success');
      } else {
        setPreviewPdfDoc(data.document);
        onNotify(`ບັນທຶກລາຍງານ PDF (${data.document.fileName}) ແລ້ວ — ກົດ “ພິມ / Save as PDF”`, 'success');
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'ບໍ່ສາມາດບັນທຶກໄຟລ໌ເອກະສານໄດ້',
        'error'
      );
    } finally {
      setExportingFormat(null);
    }
  };

  const handleDeleteDocument = async (docId: string) => {
    setDeletingId(docId);
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(docId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Delete failed');
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      setConfirmDeleteId(null);
      if (previewPdfDoc?.id === docId) setPreviewPdfDoc(null);
      onNotify('ລຶບເອກະສານອອກຈາກຄັງແລ້ວ', 'info');
    } catch {
      onNotify('ລຶບເອກະສານບໍ່ສຳເລັດ', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handlePrintIframe = () => {
    const win = printIframeRef.current?.contentWindow;
    if (!win) {
      onNotify('ກະລຸນາລໍຖ້າໜ້າເອກະສານໂຫຼດກ່ອນ', 'info');
      return;
    }
    try {
      win.focus();
      win.print();
    } catch {
      onNotify('ບໍ່ສາມາດເປີດໜ້າພິມ PDF ໄດ້', 'error');
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50/70">
      {/* Sub-navigation Tabs */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 shrink-0">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => onChangeTab('draft')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'draft'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="h-3.5 w-3.5 text-emerald-600" />
            <span>ຮ່າງລາຍງານ</span>
            {draft && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeTab('archive');
              void fetchDocuments();
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'archive'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FolderArchive className="h-3.5 w-3.5 text-slate-600" />
            <span>ຄັງເອກະສານທີ່ບັນທຶກ</span>
            <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
              {documents.length}
            </span>
          </button>
        </div>

        {activeTab === 'archive' && (
          <button
            type="button"
            onClick={() => void fetchDocuments()}
            disabled={loadingDocs}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingDocs ? 'animate-spin' : ''}`} />
            ໂຫຼດໃໝ່
          </button>
        )}
      </div>

      {/* Tab Body */}
      {activeTab === 'draft' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div data-voice-scroll="report" className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Quick Template Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">
                ຮ່າງດ່ວນ:
              </span>
              <button
                type="button"
                disabled={loadingDraft}
                onClick={() =>
                  void handleLoadDraftTemplate({ reportType: 'sales', period: 'today' })
                }
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-900 disabled:opacity-50"
              >
                ຍອດຂາຍມື້ນີ້
              </button>
              <button
                type="button"
                disabled={loadingDraft}
                onClick={() =>
                  void handleLoadDraftTemplate({ reportType: 'sales', period: 'month' })
                }
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-900 disabled:opacity-50"
              >
                ຍອດຂາຍເດືອນນີ້
              </button>
              <button
                type="button"
                disabled={loadingDraft}
                onClick={() =>
                  void handleLoadDraftTemplate({ reportType: 'debts', period: 'all' })
                }
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-900 disabled:opacity-50"
              >
                ບິນຕິດໜີ້
              </button>
              <button
                type="button"
                disabled={loadingDraft}
                onClick={() =>
                  void handleLoadDraftTemplate({
                    reportType: 'overdue_notice',
                    period: 'all',
                    overdueDays: 7,
                  })
                }
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:border-red-300 hover:bg-red-50 hover:text-red-900 disabled:opacity-50"
              >
                ແຈ້ງເຕືອນເກີນ 7 ວັນ
              </button>
            </div>

            {loadingDraft ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-slate-500">
                <Loader2 className="h-6 w-6 animate-spin text-emerald-600 mb-2" />
                <p className="text-xs font-medium">ກຳລັງດຶງຂໍ້ມູນມາຮ່າງລາຍງານ...</p>
              </div>
            ) : !draft ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                  <FileText className="h-6 w-6" />
                </div>
                <h3 className="text-sm font-bold text-slate-900">
                  ຍັງບໍ່ມີຮ່າງລາຍງານ
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                  ກົດປຸ່ມ “ຮ່າງດ່ວນ” ດ້ານເທິງ ຫຼື ສັ່ງດ້ວຍສຽງເຊັ່ນ: “ສ້າງບົດລາຍງານຍອດຂາຍມື້ນີ້” ຫຼື
                  “ສົ່ງແຈ້ງບິນທີ່ຍັງບໍ່ທັນມາຊຳລະ” — ລະບົບຈະບໍ່ບັນທຶກເປັນໄຟລ໌ຈົນກວ່າທ່ານຈະກວດແກ້ ແລະ ຢືນຢັນສ້າງ Word / PDF
                </p>
              </div>
            ) : (
              <>
                {/* Draft-only notice */}
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <strong>ນີ້ແມ່ນຮ່າງເອກະສານ (Draft)</strong> — ຍັງບໍ່ໄດ້ບັນທຶກເປັນໄຟລ໌ຈົນກວ່າທ່ານຈະສັ່ງຫຼືກົດ
                    “ບັນທຶກເປັນ Word” ຫຼື “ບັນທຶກ &amp; ພິມ PDF”. ທ່ານສາມາດສັ່ງດ້ວຍສຽງ “ປັບຈຸດນີ້ຕື່ມ…” ຫຼື ແກ້ໄຂດ້ານລຸ່ມໄດ້ເລີຍ.
                  </div>
                </div>

                {/* Editable Draft Controls */}
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-3.5 sm:grid-cols-12">
                  <div className="sm:col-span-6">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      ຫົວຂໍ້ເອກະສານ
                    </label>
                    <input
                      type="text"
                      value={draft.title}
                      onChange={(e) =>
                        onChangeDraft({ ...draft, title: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      ຊ່ວງເວລາ
                    </label>
                    <select
                      value={draft.period}
                      onChange={(e) =>
                        onChangeDraft({
                          ...draft,
                          period: e.target.value as ReportPeriodType,
                        })
                      }
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    >
                      {(Object.keys(PERIOD_LABELS) as ReportPeriodType[]).map((p) => (
                        <option key={p} value={p}>
                          {PERIOD_LABELS[p]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3 flex items-end gap-1.5">
                    {draft.reportType === 'overdue_notice' || draft.reportType === 'debts' ? (
                      <div className="flex-1">
                        <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                          ເກີນ (ວັນ)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={365}
                          value={draft.overdueDays ?? 0}
                          onChange={(e) =>
                            onChangeDraft({
                              ...draft,
                              overdueDays: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                        />
                      </div>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void handleRefreshCurrentDraft()}
                      disabled={loadingDraft}
                      title="ດຶງຂໍ້ມູນລ້າສຸດຕາມຊ່ວງເວລາ/ວັນທີເລືອກ"
                      className="inline-flex h-[30px] items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 shrink-0"
                    >
                      <RefreshCw className="h-3 w-3" />
                      ດຶງໃໝ່
                    </button>
                  </div>
                  <div className="sm:col-span-12">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      ໝາຍເຫດ / ຂໍ້ຄວາມແຈ້ງເຕືອນເພີ່ມເຕີມ
                    </label>
                    <textarea
                      rows={2}
                      value={draft.note}
                      onChange={(e) =>
                        onChangeDraft({ ...draft, note: e.target.value })
                      }
                      placeholder="ເພີ່ມຂໍ້ຄວາມ, ກຳນົດວັນຊຳລະ, ຫຼື ເລກບັນຊີ..."
                      className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>

                {/* Live A4-Style Preview Sheet */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                  <div className="border-b border-slate-200 pb-3 flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                        {REPORT_TYPE_LABELS[draft.reportType]}
                      </div>
                      <h2 className="mt-0.5 text-base font-bold text-slate-900">
                        {draft.title}
                      </h2>
                      <p className="text-xs text-slate-500">{draft.subtitle}</p>
                    </div>
                    <div className="text-right text-[11px] text-slate-400">
                      ອັບເດດ: {formatDateTime(draft.generatedAt)}
                    </div>
                  </div>

                  {/* Summary Metrics */}
                  {draft.summaryMetrics.length > 0 && (
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      {draft.summaryMetrics.map((m, idx) => (
                        <div
                          key={`${m.label}-${idx}`}
                          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5"
                        >
                          <div className="text-[11px] text-slate-500">{m.label}</div>
                          <div className="mt-0.5 text-sm font-bold text-slate-900 break-words">
                            {m.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Data Table */}
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full min-w-[460px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-100/80 text-slate-700">
                          {draft.headers.map((h, i) => (
                            <th
                              key={i}
                              className={`px-3 py-2 font-semibold ${i === 3 ? 'text-right' : ''}`}
                            >
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {draft.rows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={4}
                              className="px-3 py-8 text-center text-slate-400"
                            >
                              ບໍ່ມີລາຍການໃນຊ່ວງເວລານີ້
                            </td>
                          </tr>
                        ) : (
                          draft.rows.map((r, i) => (
                            <tr key={i} className="hover:bg-slate-50/70">
                              <td className="px-3 py-2 font-medium text-slate-900">
                                {r.col1}
                              </td>
                              <td className="px-3 py-2 text-slate-700">{r.col2}</td>
                              <td className="px-3 py-2 text-slate-600">{r.col3}</td>
                              <td className="px-3 py-2 text-right font-semibold text-slate-900 tabular-nums">
                                {r.col4}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {draft.note && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700 whitespace-pre-wrap">
                      <span className="font-semibold text-slate-900">ໝາຍເຫດ: </span>
                      {draft.note}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Explicit Export Action Footer */}
          {draft && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-4 py-3 shrink-0">
              <div className="text-[11px] text-slate-500">
                ກວດຮ່າງແລ້ວບໍ? ກົດຫຼືສັ່ງສຽງເພື່ອບັນທຶກໄຟລ໌ລົງຄັງເອກະສານ
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(exportingFormat)}
                  onClick={() => void handleExport('word')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600 bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {exportingFormat === 'word' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                  )}
                  ບັນທຶກເປັນ Word (.docx)
                </button>
                <button
                  type="button"
                  disabled={Boolean(exportingFormat)}
                  onClick={() => void handleExport('pdf')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {exportingFormat === 'pdf' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Printer className="h-3.5 w-3.5" />
                  )}
                  ບັນທຶກ &amp; ພິມ PDF
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Archive Tab */
        <div data-voice-scroll="report" className="flex-1 overflow-y-auto p-4">
          {loadingDocs && documents.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-slate-500">
              <Loader2 className="h-6 w-6 animate-spin text-emerald-600 mb-2" />
              <p className="text-xs">ກຳລັງໂຫຼດຄັງເອກະສານ...</p>
            </div>
          ) : documents.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
              <FolderArchive className="h-8 w-8 text-slate-300 mb-2" />
              <h3 className="text-sm font-bold text-slate-800">
                ຍັງບໍ່ມີເອກະສານທີ່ບັນທຶກໄວ້
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                ໄຟລ໌ Word (.docx) ແລະ PDF ທີ່ທ່ານຢືນຢັນສ້າງຈະຖືກຈັດເກັບໄວ້ຢູ່ບ່ອນນີ້ແບບຖາວອນ
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {documents.map((doc) => {
                const isWord = doc.format === 'word';
                return (
                  <div
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm hover:border-slate-300 transition-colors"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                          isWord
                            ? 'bg-blue-50 text-blue-700'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {isWord ? (
                          <FileSpreadsheet className="h-4 w-4" />
                        ) : (
                          <FileText className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-bold text-slate-900">
                            {doc.title}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              isWord
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {isWord ? 'Word .docx' : 'PDF'}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                          <span>{REPORT_TYPE_LABELS[doc.reportType]}</span>
                          <span>·</span>
                          <span>{formatDateTime(doc.createdAt)}</span>
                          <span>·</span>
                          <span>{formatFileSize(doc.fileSizeBytes)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isWord ? (
                        <button
                          type="button"
                          onClick={() =>
                            triggerFileDownload(
                              `/api/documents/${encodeURIComponent(doc.id)}/download`,
                              doc.fileName
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                        >
                          <Download className="h-3.5 w-3.5" />
                          ດາວໂຫຼດ
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPreviewPdfDoc(doc)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          ເປີດພິມ PDF
                        </button>
                      )}

                      {confirmDeleteId === doc.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deletingId === doc.id}
                            onClick={() => void handleDeleteDocument(doc.id)}
                            className="rounded-lg bg-red-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            ຢືນຢັນລຶບ
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                          >
                            ຍົກເລີກ
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          title="ລຶບເອກະສານ"
                          onClick={() => setConfirmDeleteId(doc.id)}
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* In-App A4 Print / Save as PDF Preview Modal (no window.open) */}
      {previewPdfDoc && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-3 sm:p-6">
          <div className="flex h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 shrink-0">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-bold text-slate-900">
                  {previewPdfDoc.title}
                </h3>
                <p className="text-[11px] text-slate-500">
                  ກົດ “ພິມ / Save as PDF” ແລ້ວເລືອກ Save as PDF ເພື່ອບັນທຶກຟອນລາວຄົມຊັດ 100%
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    triggerFileDownload(
                      `/api/documents/${encodeURIComponent(previewPdfDoc.id)}/download`,
                      previewPdfDoc.fileName
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Download className="h-3.5 w-3.5" />
                  ດາວໂຫຼດ
                </button>
                <button
                  type="button"
                  onClick={handlePrintIframe}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Printer className="h-3.5 w-3.5" />
                  ພິມ / Save as PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewPdfDoc(null)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-200/70 p-2 sm:p-4 overflow-hidden">
              <iframe
                ref={printIframeRef}
                src={`/api/documents/${encodeURIComponent(previewPdfDoc.id)}/download?inline=1`}
                title={previewPdfDoc.title}
                className="h-full w-full rounded-lg border border-slate-300 bg-white shadow"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
