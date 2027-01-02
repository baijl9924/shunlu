import { Camera, CheckCircle2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, formatDateInputCST, HANDLER_ROLES, STATUS_TEXT, type Issue, type IssueStatus } from '../../lib/api';
import { compressImage } from '../../lib/image';
import { useModalDismiss } from '../../lib/useModalDismiss';

const ADMIN_ROLES = ['平台管理员', ...HANDLER_ROLES] as const;

const ADMIN_NOTE_PRESETS = [
  '已转交校园后勤/物业安排现场清理',
  '已联动市政/城管部门到场核实处理中',
  '已将占道车辆清移并复查盲道通畅，现可正常通行',
  '破损坡道/盲道砖已修复验收完毕',
];

type Props = {
  issue: Issue;
  defaultActorName: string;
  onClose: () => void;
  onSaved: () => void;
};

/** 管理后台问题受理与处置弹窗：独立管理表单、自动打码照片预览与 ObjectURL 生命周期 */
export default function AdminHandleModal({ issue, defaultActorName, onClose, onSaved }: Props) {
  const [status, setStatus] = useState<IssueStatus>(
    issue.status === 'pending' || issue.status === 'reported'
      ? 'processing'
      : issue.status === 'processing'
        ? 'fixed'
        : issue.status,
  );
  // 默认使用当前管理员身份，不预填前市民处理人姓名/旧备注，避免直接保存时误冒用市民名义
  const [role, setRole] = useState<string>('平台管理员');
  const [name, setName] = useState(defaultActorName);
  const [handlerOrg, setHandlerOrg] = useState(issue.handlerOrg || '');
  const [expectedFixDate, setExpectedFixDate] = useState(formatDateInputCST(issue.expectedFixAt));
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const busyRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);

  // 提交在途时禁止关闭：请求已发出，关掉弹窗只会让管理员误以为未保存而重复处置
  const requestClose = () => {
    if (!busyRef.current) onClose();
  };

  useModalDismiss(true, requestClose, { containerRef: dialogRef });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setErrMsg('');
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('status', status);
      fd.append('handlerRole', role);
      fd.append('handlerName', name.trim());
      fd.append('handlerOrg', handlerOrg.trim());
      fd.append('expectedFixAt', expectedFixDate.trim());
      fd.append('note', note.trim());
      if (photo) fd.append('photo', photo, 'handle.jpg');
      await api(`/api/admin/issues/${issue.id}/handle`, { method: 'POST', body: fd });
      onSaved();
      onClose();
    } catch (error) {
      if (mountedRef.current) setErrMsg((error as Error).message || '保存失败，请重试');
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="受理与处置问题"
      className="fixed inset-0 z-50 grid place-items-center bg-slate-950/45 p-4 backdrop-blur-xs outline-none"
      onClick={requestClose}
    >
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl"
      >
        {/* 提交中冻结全部字段：FormData 已按点击保存时的值发出，事后改动不会进请求，
            却会随成功关闭被误认为已保存 */}
        <fieldset disabled={busy} className="m-0 min-w-0 space-y-3.5 border-0 p-0">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900">受理与处置问题</h2>
            <p className="mt-0.5 text-sm text-slate-500">
              {issue.title} · {issue.address}
            </p>
            {(issue.handlerName || issue.handlerNote) && (
              <p className="mt-1 rounded-lg bg-slate-50 px-2.5 py-1 text-sm text-slate-600">
                此前跟进：{issue.handlerRole ? `${issue.handlerRole} · ` : ''}
                {issue.handlerName || '未指定'}
                {issue.handlerNote ? `（${issue.handlerNote}）` : ''}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label="关闭受理与处置弹窗"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-slate-700">流转至状态</span>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as IssueStatus)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand"
            >
              {Object.entries(STATUS_TEXT).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-slate-700">处置单位 / 角色</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand"
            >
              {ADMIN_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-slate-700">经办人 / 展示名称</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={24}
            placeholder="如：后勤维修班-张师傅 / 顺路管理员"
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-brand"
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-slate-700">具体责任单位（可选）</span>
            <input
              value={handlerOrg}
              onChange={(e) => setHandlerOrg(e.target.value)}
              maxLength={48}
              placeholder="如：吉大后勤保障处"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-brand"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-slate-700">预计完成日期（可选）</span>
            <input
              type="date"
              value={expectedFixDate}
              onChange={(e) => setExpectedFixDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-brand"
            />
          </label>
        </div>

        <div>
          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="admin-handle-note">
            处理措施说明（将公开展示在时间线中）
          </label>
          <textarea
            id="admin-handle-note"
            rows={3}
            maxLength={200}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="填写已采取的整改措施、联系部门进展或验收结果…"
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-brand"
          />
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {ADMIN_NOTE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setNote(preset)}
                className="rounded-full bg-slate-100 px-2.5 py-0.5 text-sm text-slate-600 hover:bg-brand-soft hover:text-brand"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">处理 / 整改现场凭证照（可选，服务端自动打码）</span>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const compressed = await compressImage(f);
                if (!mountedRef.current) return;
                const nextUrl = URL.createObjectURL(compressed);
                setPhoto(compressed);
                setPhotoPreview(nextUrl);
              } catch (err) {
                if (mountedRef.current) setErrMsg((err as Error).message || '图片处理失败，请重新选择常见格式照片');
              }
            }}
          />
          {errMsg && (
            <p role="alert" className="mb-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
              {errMsg}
            </p>
          )}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              <Camera className="h-4 w-4 text-brand" />
              {photo ? '更换凭证照' : '上传处理照片'}
            </button>
            {photoPreview && (
              <img src={photoPreview} alt="待上传处理凭证" className="h-14 w-14 rounded-lg border border-slate-200 object-cover" />
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button type="button" onClick={requestClose} className="min-h-10 rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600">
            取消
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-5 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {busy ? '保存中…' : '保存处理记录'}
          </button>
        </div>
        </fieldset>
      </form>
    </div>
  );
}
