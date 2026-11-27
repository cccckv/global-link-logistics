import { Download, FileUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { oceanImportErrorMessage, oceanTrackingApi } from '../../../lib/ocean-tracking-api';
import type { OceanImportPreviewRow } from '../../../lib/ocean-tracking-api';
import { CarrierDirectoryNotice } from './CarrierPicker';
import type { CarrierDirectory } from './CarrierPicker';
import { ImportPreview } from './ImportPreview';
import { ImportResults } from './ImportResults';
import { evaluateImportRow } from './import-preview';
import { importBatchSize } from './import-session';
import { buttonClass, fieldClass, primaryClass } from './tracking-ui';
import { useImportSubmission } from './use-import-submission';

export function BatchTrackingImport({ directory, storageKey, onClose, onSuccess }: {
  readonly directory: CarrierDirectory;
  readonly storageKey: string | null;
  readonly onClose: () => void;
  readonly onSuccess: () => void;
}) {
  const [file, setFile] = useState<File>();
  const [rows, setRows] = useState<readonly OceanImportPreviewRow[]>([]);
  const [preparingWorkbook, setPreparingWorkbook] = useState(false);
  const [skippedRows, setSkippedRows] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState<'preview' | 'template' | null>(null);
  const [error, setError] = useState<string>();
  const request = useRef<AbortController>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const stageHeading = useRef<HTMLHeadingElement>(null);
  const job = useImportSubmission(storageKey, onSuccess);
  const carriers = directory.pending || directory.error ? [] : directory.data ?? [];
  const byCode = new Map(carriers.map(carrier => [carrier.code, carrier]));
  const checked = rows.map(row => evaluateImportRow(row, byCode, job.isPending));
  const valid = checked.flatMap(row => row.input ? [row.input] : []);
  const blocked = rows.length - valid.length;
  const stage = job.entries && !preparingWorkbook ? 'results' : confirming ? 'confirm' : rows.length ? 'preview' : 'upload';

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => (stageHeading.current ?? heading.current)?.focus(), [stage]);

  function runRead(kind: 'preview' | 'template', action: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(kind);
    setError(undefined);
    void action(controller.signal).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(`${kind === 'preview' ? '预览失败' : '模板下载失败'}：${oceanImportErrorMessage(failure)}`);
    }).finally(() => {
      if (!controller.signal.aborted) {
        request.current = null;
        setLoading(null);
      }
    });
  }

  function preview() {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name) || !file.size || file.size > 5 * 1024 * 1024) {
      setError('请选择不超过 5 MiB 的非空 .xlsx 文件。');
      return;
    }
    runRead('preview', async signal => {
      const parsed = await oceanTrackingApi.importPreview(file, signal);
      if (signal.aborted) return;
      if (parsed.length) setRows(parsed);
      else setError('首个工作表没有可预览的数据行。');
    });
  }

  function download() {
    runRead('template', async signal => {
      const template = await oceanTrackingApi.importTemplate(signal);
      if (signal.aborted) return;
      const url = URL.createObjectURL(template);
      const link = document.createElement('a');
      link.href = url;
      link.download = '海运跟踪导入模板.xlsx';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  function prepareWorkbook() {
    if (!job.canStart) return;
    setFile(undefined);
    setRows([]);
    setConfirming(false);
    setError(undefined);
    job.clearMessage();
    setPreparingWorkbook(true);
  }

  function returnToResults() {
    request.current?.abort();
    request.current = null;
    setLoading(null);
    setPreparingWorkbook(false);
  }

  function start() {
    if (!job.start(valid)) return;
    setSkippedRows(blocked);
    setPreparingWorkbook(false);
  }

  return (
    <section aria-labelledby="batch-ocean-tracking" className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-bold" id="batch-ocean-tracking" ref={heading} tabIndex={-1}>批量新增运单</h2>
        {preparingWorkbook && job.entries ? (
          <button type="button" className={`${buttonClass} min-h-11`} onClick={returnToResults}>返回导入结果</button>
        ) : (
          <button type="button" className={`${buttonClass} min-h-11`} disabled={job.busy !== null} onClick={onClose}>返回运单列表</button>
        )}
      </header>
      {job.error ? <p role="alert" className="text-sm text-red-700">{job.error}</p> : stage === 'results' && job.entries ? (
        <>
          <h3 ref={stageHeading} tabIndex={-1} className="text-sm font-semibold">导入结果</h3>
          {skippedRows > 0 && <p className="text-sm text-slate-600">预览中的 {skippedRows} 行待修正数据未提交。</p>}
          <ImportResults entries={job.entries} busy={job.busy} message={job.message} canStart={job.canStart}
            onCheck={job.checkResults} onContinue={job.continueImport} onNewWorkbook={prepareWorkbook} />
        </>
      ) : (
        <>
          <CarrierDirectoryNotice directory={directory} />
          {stage === 'upload' && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="block min-w-0 basis-72 space-y-1 text-sm font-medium">
                <span>Excel 文件</span>
                <input type="file" className={`${fieldClass} file:mr-2 file:rounded file:border-0 file:bg-indigo-50 file:px-2 file:py-1 file:text-indigo-700`}
                  accept=".xlsx" disabled={loading !== null} aria-describedby="ocean-import-limits"
                  onChange={event => { setFile(event.target.files?.[0]); setError(undefined); }} />
                <span className="block font-normal text-slate-600" id="ocean-import-limits">.xlsx · 最大 5 MiB · 最多 150 条数据行</span>
              </label>
              <button type="button" className={`${primaryClass} min-h-11`} onClick={preview} disabled={!file || loading !== null}>
                <FileUp className="size-4" aria-hidden="true" /> 上传并预览
              </button>
              <button type="button" className={`${buttonClass} min-h-11`} disabled={loading !== null} onClick={download}>
                <Download className="size-4" aria-hidden="true" /> 下载模板
              </button>
            </div>
          )}
          {stage === 'preview' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 ref={stageHeading} tabIndex={-1} className="font-semibold">工作簿预览</h3>
                  <p className="text-sm text-slate-600 [overflow-wrap:anywhere]">{file?.name} · <span aria-live="polite">共 {rows.length} 行 · 可提交 {valid.length} · 待修正 {blocked}</span></p>
                </div>
                <button type="button" className={`${buttonClass} min-h-11`} onClick={() => { setFile(undefined); setRows([]); }}>更换文件</button>
              </div>
              <ImportPreview rows={rows} checked={checked} carriers={carriers} onChange={setRows} />
              <button type="button" className={`${primaryClass} min-h-11`} disabled={!valid.length} onClick={() => setConfirming(true)}>核对提交（{valid.length} 行）</button>
            </>
          )}
          {stage === 'confirm' && (
            <div className="space-y-3 text-sm">
              <h3 ref={stageHeading} tabIndex={-1} className="font-semibold">确认批量提交</h3>
              <p>将提交 {valid.length} 行，共 {Math.ceil(valid.length / importBatchSize)} 批，每批最多 {importBatchSize} 行。</p>
              {blocked > 0 && <p className="text-amber-900">{blocked} 行待修正数据不会发送。</p>}
              {job.message && <p role="alert" className="text-red-700">{job.message}</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={`${primaryClass} min-h-11`} onClick={start} disabled={!valid.length || !job.canStart}>确认提交</button>
                <button type="button" className={`${buttonClass} min-h-11`} onClick={() => setConfirming(false)}>返回预览</button>
              </div>
            </div>
          )}
          {loading && <p role="status" className="text-sm text-slate-600">{loading === 'preview' ? '正在读取工作簿…' : '正在下载模板…'}</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </>
      )}
    </section>
  );
}
