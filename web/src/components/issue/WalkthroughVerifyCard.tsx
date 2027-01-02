import {
  AlertTriangle,
  BadgeCheck,
  Camera,
  Check,
  CheckCircle2,
  Footprints,
  Loader2,
  MapPin,
  RotateCcw,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  assetUrl,
  getValidVerifiedProfiles,
  hasExpiredWalkthrough,
  isWalkthroughCurrentlyValid,
  ONSITE_VERIFY_RADIUS_M,
  timeAgo,
  VERIFIER_PROFILES,
  verifierProfileLabel,
  walkthroughValidMs,
  type IssueDetail,
  type VerifierProfile,
} from '../../lib/api';
import { compressImage } from '../../lib/image';
import { useApp } from '../../lib/store';

const FAIL_PRESETS = [
  '坡道仍然过陡或接缝过高，轮椅易卡轮',
  '通道有效净宽不足，轮椅/推车难以通过',
  '盲道仍有占压、断头或翘起绊脚',
  '无障碍电梯/设施仍故障或未开放',
];

export type WalkthroughPayload = {
  profile: VerifierProfile;
  passed: boolean;
  checks: string[];
  note: string;
  photo?: Blob;
};

type Props = {
  issue: IssueDetail;
  loggedIn: boolean;
  isGuest: boolean;
  isAdmin?: boolean;
  busy: boolean;
  initialOpen?: boolean;
  onLogin: () => void;
  onRegister: () => void;
  onUpgrade: () => void;
  onSubmitWalkthrough: (payload: WalkthroughPayload) => Promise<boolean>;
  onPreviewPhoto?: (src: string, caption?: string) => void;
};

export default function WalkthroughVerifyCard({
  issue,
  loggedIn,
  isGuest,
  isAdmin = false,
  busy,
  initialOpen = false,
  onLogin,
  onRegister,
  onUpgrade,
  onSubmitWalkthrough,
  onPreviewPhoto,
}: Props) {
  const { toast } = useApp();
  const validProfiles = getValidVerifiedProfiles(issue);
  const walkthroughValid = isWalkthroughCurrentlyValid(issue);
  const expiredWalkthrough = issue.status === 'fixed' && hasExpiredWalkthrough(issue);
  const awaitingVerify = issue.status === 'fixed' && !walkthroughValid;
  const selfResolverLocked = !!(issue.isSelfResolver || issue.isHandler) && !isAdmin;
  const defaultProfile: VerifierProfile =
    walkthroughValid && validProfiles.length > 0
      ? (VERIFIER_PROFILES.find((p) => !validProfiles.some((v) => v.profile === p.id))?.id ?? 'wheelchair')
      : 'wheelchair';
  const [formOpen, setFormOpen] = useState(!selfResolverLocked && (awaitingVerify || (initialOpen && !walkthroughValid)));
  const [profile, setProfile] = useState<VerifierProfile>(defaultProfile);
  const [passed, setPassed] = useState(!selfResolverLocked);
  const [checks, setChecks] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const preparingPhotoRef = useRef(false);
  const mountedRef = useRef(true);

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

  const currentProfileSpec = VERIFIER_PROFILES.find((p) => p.id === profile) || VERIFIER_PROFILES[0];

  function switchProfile(next: VerifierProfile) {
    setProfile(next);
    setChecks([]);
  }

  function toggleCheck(item: string) {
    setChecks((prev) => (prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item]));
  }

  async function pickPhoto(file: File) {
    if (preparingPhotoRef.current || submitting || busy) return;
    preparingPhotoRef.current = true;
    setPreparingPhoto(true);
    try {
      const blob = await compressImage(file);
      if (!mountedRef.current) return;
      const nextUrl = URL.createObjectURL(blob);
      setPhoto(blob);
      setPhotoPreview(nextUrl);
    } catch (err) {
      toast((err as Error).message || '图片处理失败，请重新选择常见格式照片');
    } finally {
      preparingPhotoRef.current = false;
      if (mountedRef.current) setPreparingPhoto(false);
    }
  }

  function clearPhoto() {
    setPhoto(null);
    setPhotoPreview('');
  }

  async function submit() {
    if (submitting || preparingPhotoRef.current || busy || !loggedIn || isGuest) return;
    setSubmitting(true);
    try {
      const ok = await onSubmitWalkthrough({
        profile,
        passed: effectivePassed,
        checks: effectivePassed ? checks : [],
        note: note.trim(),
        photo: photo || undefined,
      });
      if (ok && mountedRef.current) {
        setChecks([]);
        setNote('');
        clearPhoto();
        setFormOpen(false);
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  }

  let lastResetIdx = -1;
  for (let idx = issue.updates.length - 1; idx >= 0; idx--) {
    if (
      issue.updates[idx].type === 'reopened' ||
      issue.updates[idx].type === 'walkthrough_failed' ||
      issue.updates[idx].type === 'reset'
    ) {
      lastResetIdx = idx;
      break;
    }
  }
  const currentCycleUpdates = lastResetIdx >= 0 ? issue.updates.slice(lastResetIdx + 1) : issue.updates;
  const verifiedUpdate = [...currentCycleUpdates].reverse().find((u) => u.type === 'user_verified');
  const canPassSelf = !selfResolverLocked;
  const effectivePassed = passed && canPassSelf;
  const allChecksChecked = checks.length >= currentProfileSpec.checks.length;
  const canSubmit = !busy && !submitting && !preparingPhoto && (effectivePassed ? allChecksChecked : note.trim().length >= 4);

  return (
    <section
      className={`rounded-2xl border bg-white p-4 ${
        walkthroughValid
          ? 'border-emerald-300'
          : awaitingVerify
            ? 'border-slate-300'
            : 'border-slate-200'
      }`}
      aria-label="实际使用者实地走通确认"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-1.5 text-lg font-semibold text-ink">
          <BadgeCheck className={`h-4 w-4 shrink-0 ${walkthroughValid ? 'text-emerald-700' : 'text-slate-600'}`} />
          <span className="truncate">修好了，到底好不好走？</span>
        </h2>
        {walkthroughValid ? (
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-900">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
            已有人走通
          </span>
        ) : expiredWalkthrough ? (
          <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
            实测已过期
          </span>
        ) : (
          <span className="shrink-0 whitespace-nowrap rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
            还没人走过
          </span>
        )}
      </div>

      <p className="mt-2 text-sm leading-relaxed text-slate-600">
        看照片只能确认障碍移走，看不出坡度陡不陡、通道宽不宽；只有轮椅或视障用户到现场走通，才会标为绿色「有人走过」。
      </p>

      {expiredWalkthrough && (
        <p className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-sm leading-relaxed text-amber-950">
          上次走通确认已超过 {Math.round(walkthroughValidMs(issue.category) / 86400_000)} 天有效期，现场设施可能已变化，欢迎路过时重新实地走一遍确认。
        </p>
      )}

      {/* 已通过实测的最高信用验收卡 */}
      {walkthroughValid && (
        <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/75 p-3">
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="font-bold text-emerald-950">
              {(validProfiles.length > 0
                ? validProfiles.map((v) => verifierProfileLabel(v.profile)).join('、')
                : verifierProfileLabel(issue.userVerifiedProfile))}
              实测确认：可安全通行
            </span>
            {issue.userVerifiedNearby && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-white px-2 py-0.5 text-sm font-medium text-emerald-800">
                <MapPin className="h-3 w-3" />
                现场定位核验
              </span>
            )}
          </div>
          <p className="mt-1 text-sm tabular-nums text-emerald-900/90">
            验收人：{issue.userVerifiedBy || '实测志愿者'} · {timeAgo(validProfiles.length > 0 ? Math.max(...validProfiles.map((v) => v.at)) : issue.userVerifiedAt!)}
          </p>
          {issue.userVerifiedChecks && issue.userVerifiedChecks.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {issue.userVerifiedChecks.map((item) => (
                <span
                  key={item}
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-white px-2.5 py-0.5 text-sm font-medium text-emerald-900"
                >
                  <Check className="h-3 w-3 text-emerald-700" />
                  {item}
                </span>
              ))}
            </div>
          )}
          {issue.userVerifiedNote && <p className="mt-2 text-sm leading-relaxed text-emerald-950">「{issue.userVerifiedNote}」</p>}
          {verifiedUpdate?.photo && (
            <button
              type="button"
              onClick={() => onPreviewPhoto?.(assetUrl(verifiedUpdate.photo!), '实测验收现场照')}
              className="mt-2 block"
              aria-label="点击放大查看实测验收现场照"
            >
              <img src={assetUrl(verifiedUpdate.photo)} alt="实测验收现场照" className="h-24 rounded-lg bg-white object-cover" loading="lazy" />
            </button>
          )}
        </div>
      )}

      {/* 处置办结人不能自测通过自己的整改，给出清晰引导邀请他人实测 */}
      {selfResolverLocked && !walkthroughValid && (
        <p className="mt-2.5 rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm leading-relaxed text-slate-700">
          你是该点位的整改处置人，为保证验收客观，不能自测通过自己办结的点位。欢迎点击右上角「分享」邀请轮椅或视障实际使用者现场走通验收！
        </p>
      )}

      {/* 折叠/展开按钮 */}
      {!formOpen ? (
        <button
          type="button"
          onClick={() => setFormOpen(true)}
          className={`mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl text-sm font-semibold transition active:scale-[0.98] ${
            walkthroughValid || selfResolverLocked
              ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              : 'bg-brand text-white active:bg-brand-dark'
          }`}
        >
          <Footprints className="h-4 w-4" />
          {selfResolverLocked
            ? '现场发现仍不便？退回继续整改'
            : walkthroughValid
              ? '我也是实际使用者 · 补充其他视角实测或反馈退化'
              : expiredWalkthrough
                ? '去重新走一遍确认'
                : '我来实地走一遍并提交验收'}
        </button>
      ) : (
        <div className="mt-3.5 space-y-3 border-t border-slate-100 pt-3.5">
          {!loggedIn ? (
            <div className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
              <p className="leading-relaxed">实测验收涉及轮椅与视障出行安全，需要正式账号记录责任留痕。请先登录或注册正式账号。</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onLogin}
                  className="min-h-11 flex-1 rounded-xl bg-brand px-3.5 text-sm font-semibold text-white"
                >
                  登录正式账号
                </button>
                <button
                  type="button"
                  onClick={onRegister}
                  className="min-h-11 flex-1 rounded-xl border border-brand/30 bg-white px-3.5 text-sm font-semibold text-brand"
                >
                  注册新账号
                </button>
              </div>
            </div>
          ) : isGuest ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-950">
              <span>实测验收涉及轮椅与视障出行安全，请升级正式账号后提交。</span>
              <button
                type="button"
                onClick={onUpgrade}
                className="min-h-11 shrink-0 rounded-xl bg-brand px-3.5 text-sm font-semibold text-white"
              >
                去转正
              </button>
            </div>
          ) : (
            <>
              <div>
                <p className="mb-1.5 text-sm font-semibold text-ink">1. 选择你的实测出行方式</p>
                <div className="grid grid-cols-2 gap-2">
                  {VERIFIER_PROFILES.map((item) => {
                    const alreadyDone = validProfiles.some((v) => v.profile === item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={profile === item.id}
                        onClick={() => switchProfile(item.id)}
                        className={`min-h-10 rounded-xl border px-3 text-sm font-semibold transition ${
                          profile === item.id
                            ? 'border-brand bg-brand text-white'
                            : 'border-slate-200 bg-white text-slate-700 active:bg-slate-50'
                        }`}
                      >
                        {item.label}
                        {alreadyDone && effectivePassed ? '（已实测）' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-sm font-semibold text-ink">2. 实地走一遍的真实结论</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!canPassSelf}
                    aria-pressed={effectivePassed}
                    onClick={() => setPassed(true)}
                    className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                      effectivePassed
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    实测可安全通行
                  </button>
                  <button
                    type="button"
                    aria-pressed={!effectivePassed}
                    onClick={() => setPassed(false)}
                    className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition ${
                      !effectivePassed
                        ? 'border-red-600 bg-red-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    仍不便·退回整改
                  </button>
                </div>
              </div>

              {effectivePassed ? (
                <div>
                  <p className="mb-1.5 text-sm font-medium text-ink">
                    3. 逐项确认以下全部 {currentProfileSpec.checks.length} 项现场条件（须全部勾选）
                  </p>
                  <p className="mb-2 text-xs leading-relaxed text-slate-600">
                    确认已走通须在现场 300 米内开启定位提交；本结果按人群生效（如婴儿车走通不会自动对轮椅放行）。
                  </p>
                  <div className="space-y-1.5">
                    {currentProfileSpec.checks.map((item) => {
                      const active = checks.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          role="checkbox"
                          aria-checked={active}
                          onClick={() => toggleCheck(item)}
                          className={`flex min-h-11 w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-sm font-medium transition ${
                            active
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-950'
                              : 'border-slate-200 bg-surface text-slate-700'
                          }`}
                        >
                          <span
                            className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border ${
                              active ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-300 bg-white'
                            }`}
                          >
                            {active && <Check className="h-3.5 w-3.5" />}
                          </span>
                          <span>{item}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div>
                  <p className="mb-1.5 text-sm font-semibold text-ink">3. 说明为何仍不便通行（退回整改必填）</p>
                  <p className="mb-2 text-sm leading-relaxed text-slate-600">
                    若该点位此前已通过照片核对、现场走通或管理员办结，退回整改时建议开启现场定位（{ONSITE_VERIFY_RADIUS_M} 米内）或附一张现场照片作为凭证。
                  </p>
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {FAIL_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setNote(preset)}
                        className="min-h-9 rounded-full border border-rose-200 bg-rose-50/70 px-3 text-sm font-medium text-rose-900 active:bg-rose-100"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <textarea
                  rows={2}
                  maxLength={200}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  aria-label={effectivePassed ? '补充实测通行体验' : '说明仍不便通行的具体阻碍细节'}
                  placeholder={
                    effectivePassed
                      ? '可选：补充实测体验，如「轮椅独自上坡无卡顿，盲道已畅通」'
                      : '请描述实际阻碍细节（至少 4 字），如「杂物清了但坡口落差仍有 5 厘米」'
                  }
                  className="w-full rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-brand focus:bg-white"
                />
              </div>

              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                disabled={busy || submitting || preparingPhoto}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) await pickPhoto(f);
                }}
              />

              {photoPreview ? (
                <div className="relative inline-block">
                  <img src={photoPreview} alt="待上传实测现场照" className="h-20 rounded-xl border border-slate-200 object-cover" />
                  <button
                    type="button"
                    disabled={busy || submitting || preparingPhoto}
                    onClick={clearPhoto}
                    className="absolute -right-3 -top-3 grid h-11 w-11 place-items-center disabled:opacity-50"
                    aria-label="移除实测照片"
                  >
                    <span className="grid h-7 w-7 place-items-center rounded-full bg-ink text-white shadow-xs">
                      <X className="h-4 w-4" />
                    </span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy || submitting || preparingPhoto}
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-surface px-3 text-sm font-medium text-slate-700 active:bg-slate-100 disabled:opacity-50"
                >
                  {preparingPhoto ? <Loader2 className="h-4 w-4 animate-spin text-slate-500" /> : <Camera className="h-4 w-4 text-slate-500" />}
                  {preparingPhoto ? '正在处理照片…' : '附带一张现场实测照片（可选，自动打码）'}
                </button>
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!canSubmit}
                  onClick={submit}
                  className={`inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-sm font-semibold transition ${
                    !canSubmit
                      ? 'bg-slate-200 text-slate-500'
                      : effectivePassed
                        ? 'bg-brand text-white active:bg-brand-dark'
                        : 'bg-red-600 text-white active:bg-red-700'
                  }`}
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  ) : effectivePassed ? (
                    <BadgeCheck className="h-4 w-4 shrink-0" />
                  ) : (
                    <RotateCcw className="h-4 w-4 shrink-0" />
                  )}
                  {effectivePassed ? '确认实地走通' : '退回继续整改'}
                </button>
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="min-h-11 shrink-0 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700"
                >
                  收起
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
