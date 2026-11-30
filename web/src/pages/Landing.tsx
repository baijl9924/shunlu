import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { api, type Issue } from '../lib/api';

type Stats = { issues: number; fixed: number; confirmations: number; cities: number; users: number };

const APK_URL = '/shunlu.apk';
const GITHUB_URL = 'https://github.com/baijl9924/shunlu';
const RELEASE_URL = 'https://github.com/baijl9924/shunlu/releases/tag/apk-latest';

const FALLBACK_HERO_ROWS = [
  { id: 'f1', title: '盲道砖大面积碎裂中断', address: '朝阳区前进大街 · 盲道断头或损坏', status: 'fixed' as const, thumb: '/screenshots/thumb-barrier.webp', color: '' },
  { id: 'f2', title: '共享单车与私家车占压盲道', address: '朝阳区修正路 · 盲道被占用', status: 'pending' as const, thumb: '', color: '#dce6f5' },
  { id: 'f3', title: '人行横道缘石坡道高差过大', address: '南关区人民大街 · 坡道过陡或破损', status: 'reported' as const, thumb: '', color: '#e8dfd0' },
  { id: 'f4', title: '过街天桥楼梯缺少无障碍扶手', address: '宽城区铁北二路 · 缺少无障碍扶手', status: 'reported' as const, thumb: '', color: '#dfe7dd' },
  { id: 'f5', title: '施工围挡封堵人行盲道入口', address: '绿园区西安大路 · 施工未设通道', status: 'fixed' as const, thumb: '', color: '#e5e7eb' },
];

const APP_FRAME_ROWS = [
  { abbr: '朝', tone: '1', place: '朝阳区 · 前进大街', subject: '盲道砖大面积碎裂中断', status: '已整改', cls: 'is-done', age: '2天前' },
  { abbr: '朝', tone: '3', place: '朝阳区 · 修正路', subject: '共享单车占压盲道', status: '待反映', cls: '', age: '14分' },
  { abbr: '南', tone: '4', place: '南关区 · 人民大街', subject: '缘石坡道高差过大', status: '已反映', cls: 'is-you', age: '3时' },
  { abbr: '宽', tone: '2', place: '宽城区 · 铁北二路', subject: '过街天桥缺少扶手', status: '已反映', cls: 'is-you', age: '6时' },
  { abbr: '绿', tone: '5', place: '绿园区 · 西安大路', subject: '施工围挡占压盲道', status: '已整改', cls: 'is-done', age: '1天前' },
  { abbr: '二', tone: '1', place: '二道区 · 吉林大路', subject: '无障碍坡道出口破损', status: '待反映', cls: '', age: '1天前' },
  { abbr: '南', tone: '3', place: '南关区 · 自由大路', subject: '井盖沉降导致盲道错台', status: '待反映', cls: '', age: '2天前' },
  { abbr: '朝', tone: '4', place: '朝阳区 · 卫星路', subject: '人行通道立柱间距过窄', status: '已反映', cls: 'is-you', age: '3天前' },
  { abbr: '净', tone: '2', place: '净月区 · 生态大街', subject: '地铁口无障碍电梯停运', status: '已整改', cls: 'is-done', age: '4天前' },
  { abbr: '朝', tone: '5', place: '朝阳区 · 硅谷大街', subject: '商业体入口台阶无坡道', status: '待反映', cls: '', age: '5天前' },
];

const PIPELINE_DIAGRAM = JSON.stringify({
  layout: 'lanes',
  curve: 'curve',
  ground: 'dots',
  alt: '现场照片经由 qwen3-vl-plus 并行完成 EXIF 清除与打码、9 类分级标上地图、生成 12345 规范反映文书，最终汇入复查与体检报告。',
  input: { label: '现场照片', icon: 'ui:camera', meta: '1000px' },
  core: { label: 'qwen3-vl-plus', icon: 'ui:cpu' },
  lanes: [
    { label: '隐私打码', icon: 'ui:shield', meta: 'sharp' },
    { label: '地图标注', icon: 'ui:map-pin', meta: '9 类分级' },
    { label: '12345 文书', icon: 'ui:file-text', meta: 'qwen-plus' },
  ],
  output: { label: '复查与报告', icon: 'ui:circle-check-big', done: true },
});

const LANDING_PAGE_CSS = `
.hero__art > .ly-piece--note { left: var(--s-6); bottom: var(--s-6); width: 304px; z-index: 2; }
.hero__proof { font-size: var(--t-small); color: var(--muted); }
.sl-win { background: #fff; color: #111318; border-radius: 12px; overflow: hidden; font: 400 13px/1.4 var(--font-text);
          box-shadow: 0 0 0 1px rgb(0 0 0 / .07), 0 24px 60px -28px rgb(0 0 0 / .42); text-align: left; }
.sl-win__bar { display: flex; align-items: center; gap: 10px; height: 40px; padding: 0 14px; border-bottom: 1px solid rgb(0 0 0 / .07); font-size: 13px; color: #4d5257; }
.sl-win__dots { display: flex; gap: 6px; }
.sl-win__dots i { width: 9px; height: 9px; border-radius: 50%; background: #dcdfe2; }
.sl-win__body { display: grid; grid-template-columns: 136px 1fr; min-height: 416px; }
.sl-side { padding: 14px 10px; border-right: 1px solid rgb(0 0 0 / .07); display: grid; align-content: start; gap: 2px; font-size: 13px; color: #4d5257; }
.sl-side > span { display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 8px; border-radius: 7px; }
.sl-side > span.is-on { background: rgb(0 0 0 / .05); color: #111318; font-weight: 500; }
.sl-side > span i { width: 12px; height: 12px; border-radius: 3px; background: currentColor; opacity: .3; flex: none; }
.sl-side__label { font-size: 12px; color: #5d6268; height: 24px; margin-top: 8px; }
.sl-main { padding: 16px 18px; padding-right: var(--ly-cut-room); display: grid; align-content: start; gap: 12px; min-width: 0; }
.sl-main__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.sl-main__head h4 { font: 600 15px/1.2 var(--font-text); margin: 0; color: #111318; }
.sl-btn { display: inline-flex; align-items: center; height: 26px; padding: 0 10px; border-radius: 7px; background: #111318; color: #fff; font-size: 12px; font-weight: 500; }
.sl-tabs { display: flex; gap: 4px; font-size: 12px; }
.sl-tabs span { padding: 4px 10px; border-radius: 99px; color: #4d5257; }
.sl-tabs span.is-on { background: rgb(0 0 0 / .06); color: #111318; font-weight: 500; }
.sl-rows { display: grid; border-top: 1px solid rgb(0 0 0 / .07); }
.sl-row { display: grid; grid-template-columns: 36px minmax(0, 1fr) 78px; align-items: center; gap: 10px; padding: 9px 2px; border-bottom: 1px solid rgb(0 0 0 / .07); font-size: 13px; }
.sl-row img, .sl-row .sl-thumb { width: 36px; height: 36px; border-radius: 8px; object-fit: cover; background: #e8ecf1; }
.sl-row b { display: block; font-weight: 500; color: #111318; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sl-row small { display: block; color: #4d5257; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sl-chip { justify-self: end; display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; border-radius: 99px; font-size: 12px; font-weight: 500; background: #e7f4ec; color: #17673f; white-space: nowrap; }
.sl-chip::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.sl-chip--warn { background: #fdf0dc; color: #8a5300; }
.sl-chip--open { background: #fbe6e3; color: #a3271b; }
.sl-card { background: #fff; color: #111318; border-radius: 12px; padding: 14px 16px; font: 400 13px/1.4 var(--font-text); text-align: left;
           box-shadow: 0 0 0 1px rgb(0 0 0 / .07), 0 18px 44px -20px rgb(0 0 0 / .42); }
.sl-card__row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
.sl-card__row h5 { margin: 0; font: 600 14px/1.3 var(--font-text); color: #111318; }
.sl-note__line { display: flex; align-items: center; gap: 10px; padding: 7px 0; font-size: 13px; color: #3d4247; border-top: 1px solid rgb(0 0 0 / .06); }
.sl-note__line:first-of-type { border-top: 0; }
.sl-note__line i { width: 18px; height: 18px; border-radius: 50%; flex: none; display: grid; place-items: center; background: #e7f4ec; color: #17673f; font-style: normal; font-size: 12px; font-weight: 700; }
.sl-note__line i.warn { background: #fdf0dc; color: #8a5300; }
.sl-note__line b { font-weight: 500; color: #111318; }
@media (max-width: 1023px) { .hero__art > .ly-piece--note { left: var(--s-4); bottom: var(--s-4); width: 272px; } }
@media (max-width: 639px) {
  .sl-win__body { grid-template-columns: 1fr; min-height: 0; }
  .sl-side { display: none; }
  .sl-main { padding: 12px 14px; padding-right: var(--ly-cut-room); gap: 8px; }
  .sl-row { padding: 7px 2px; }
  .sl-row:nth-of-type(n+3) { display: none; }
}

/* App-frame recipe from sections-library.md */
.app.ui { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); margin-top: var(--s-7); background: var(--u-bg); border: 1px solid var(--u-border); border-radius: var(--u-r); box-shadow: var(--u-shadow); }
.app > .app__pane { position: relative; min-width: 0; min-height: 0; overflow: hidden; }
.app > .app__pane + .app__pane { border-left: 1px solid var(--u-line); }
.app > .app__pane > .ui-panel { width: 100%; border: 0; border-radius: 0; box-shadow: none; }
.app > .app__pane::after { content: ""; position: absolute; inset: auto 0 0 0; height: 64px; background: linear-gradient(transparent, var(--u-bg)); pointer-events: none; }
.app > .app__pane--open { padding: var(--s-6); background: var(--u-bg); display: flex; justify-content: center; }
#product .app__pane--open .ui-doc { width: 100%; max-width: 620px; padding-right: 184px; }
#product .app__pane--open .ui-doc__note { z-index: 2; width: 204px; background: var(--u-bg); }
@media (min-width: 1024px) and (max-width: 1279px) { .app.ui { grid-template-columns: minmax(0, 4fr) minmax(0, 8fr); } }
@media (max-width: 1023px) {
  .app.ui { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
  .app > .app__pane--list { max-height: 252px; }
  .app > .app__pane--list::after { display: none; }
  .app .ui-win__side { display: none; }
  .app .ui-win__body { grid-template-columns: minmax(0, 1fr); }
  .app > .app__pane + .app__pane { border-left: 0; border-top: 1px solid var(--u-line); }
}
@media (max-width: 639px) {
  .app.ui { grid-template-rows: minmax(0, 1fr); }
  .app > .app__pane--list { display: none; }
  .app > .app__pane + .app__pane { border-top: 0; }
  .app > .app__pane--open { padding: var(--s-4); }
  #product .app__pane--open .ui-doc { padding-right: 0; }
  #product .app__pane--open .ui-doc__note { position: static; width: 100%; margin-top: 12px; opacity: 1; transform: none; }
}

/* Feature screenshot panels: phone sits flush to bottom edge of panel */
#capabilities .panel { --p-h: 320px; }
#capabilities .at-rise.fit { bottom: 0; }
.sl-phone { display: block; width: 100%; height: 100%; border-radius: 22px 22px 0 0; overflow: hidden; background: #fff; border: 6px solid #15181e; border-bottom: 0;
            box-shadow: 0 18px 42px -18px rgb(0 0 0 / .35); }
.sl-phone img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top center; }
@media (max-width: 639px) { #capabilities .panel { --p-h: 204px; } #capabilities .stage { --fade-h: 32px; } }

/* Pulsing diagram frame */
#workflow .dg-frame { min-height: 660px; height: 100%; border-radius: var(--r-lg); border: 1px solid var(--line); background: var(--surface); overflow: hidden; }
#workflow .dg-frame > .dg { width: 100%; height: 100%; min-height: 660px; }
@media (max-width: 1023px) { #workflow .dg-frame, #workflow .dg-frame > .dg { min-height: 440px; } }
@media (max-width: 639px) { #workflow .dg-frame, #workflow .dg-frame > .dg { min-height: 360px; } }

/* Download visual frame with dual side-by-side QR panels on lit ground */
.frame.dl-frame { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-4); align-items: stretch; padding: var(--s-5); min-height: 440px;
                  background: radial-gradient(70% 60% at 18% 12%, color-mix(in oklab, var(--ground-surface) 80%, white), transparent 70%), var(--ground-bg); }
.frame.dl-frame::before { display: none; }
.dl-card { background: #fff; color: #111318; border-radius: var(--r-md); padding: var(--s-5); border: 1px solid rgb(0 0 0 / .08); min-width: 0;
           display: flex; flex-direction: column; justify-content: space-between; align-items: flex-start; gap: var(--s-4); }
.dl-card__title { margin: 0; font: 500 var(--t-card)/1.3 var(--font-display); color: #111318; }
.dl-card__desc { margin: var(--s-2) 0 0; font-size: var(--t-body); line-height: 1.5; color: #3d4247; }
.dl-qr { width: 168px; height: 168px; max-width: 100%; aspect-ratio: 1 / 1; border-radius: var(--r-sm); border: 1px solid rgb(0 0 0 / .08); background: #fff; padding: 6px; }
@media (max-width: 1023px) { .frame.dl-frame { min-height: 0; } }
@media (max-width: 639px) {
  .frame.dl-frame { grid-template-columns: 1fr; padding: var(--s-3); gap: var(--s-3); }
  .dl-card { flex-direction: row; align-items: center; padding: var(--s-3); gap: var(--s-3); }
  .dl-card__title { font-size: 16px; }
  .dl-card__desc { font-size: 14px; line-height: 1.4; }
  .dl-qr { width: 96px; height: 96px; flex: none; padding: 4px; }
}
`;

export default function Landing() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [ver, setVer] = useState<{ version: string; notes: string } | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [qrApk, setQrApk] = useState('');
  const [qrWeb, setQrWeb] = useState('');

  const isProdSite = typeof window !== 'undefined' && location.hostname.endsWith('shunlu.cc.cd');
  const appUrl = (path = '') => (isProdSite ? `https://app.shunlu.cc.cd${path || '/'}` : path || '/app');

  useEffect(() => {
    api<Stats>('/api/stats').then(setStats).catch(() => {});
    api<{ version: string; notes: string }>('/api/version').then(setVer).catch(() => {});
    api<Issue[]>('/api/issues')
      .then((list) => setIssues(list.slice(0, 5)))
      .catch(() => {});

    const origin = location.origin;
    const h5Url = location.hostname.endsWith('shunlu.cc.cd') ? 'https://app.shunlu.cc.cd/' : `${origin}/app`;
    QRCode.toDataURL(`${origin}${APK_URL}`, { margin: 1, width: 180, color: { dark: '#111318', light: '#ffffff' } })
      .then(setQrApk)
      .catch(() => {});
    QRCode.toDataURL(h5Url, { margin: 1, width: 180, color: { dark: '#0e5fd8', light: '#ffffff' } })
      .then(setQrWeb)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if ((window as unknown as { __TASTE_MOUNTED__?: boolean }).__TASTE_MOUNTED__) return;
    (window as unknown as { __TASTE_MOUNTED__?: boolean }).__TASTE_MOUNTED__ = true;
    const scripts = [
      '/assets/system.js',
      '/assets/motion/motion.js',
      '/assets/layout/layout.js',
      '/assets/diagrams/mount.js',
    ];
    for (const src of scripts) {
      const s = document.createElement('script');
      s.type = 'module';
      s.src = src;
      document.body.appendChild(s);
    }
  }, []);

  const heroRows =
    issues.length >= 3
      ? issues.slice(0, 5).map((item, idx) => ({
          id: item.id,
          title: item.title,
          address: `${item.address} · ${item.category}`,
          status: item.status,
          thumb: idx === 0 ? '/screenshots/thumb-barrier.webp' : '',
          color: ['#dce6f5', '#e8dfd0', '#dfe7dd', '#e5e7eb'][idx % 4],
        }))
      : FALLBACK_HERO_ROWS;

  const proofLine = stats
    ? `线上已标记 ${stats.issues} 处路障，核实整改 ${stats.fixed} 处，累计 ${stats.confirmations} 次市民确认，覆盖 ${stats.cities} 座城市。`
    : '线上已标记 12 处路障，核实整改 3 处，累计 20 次市民确认，覆盖 3 座城市。';

  const versionLabel = ver ? `v${ver.version}` : 'v1.2.1';

  return (
    <>
      <style>{LANDING_PAGE_CSS}</style>

      <header className="nav nav--centre">
        <div className="wrap nav__bar">
          <a className="skip-link" href="#top">
            跳到正文
          </a>
          <a className="nav__logo" href="#top">
            <img src="/logo.svg" width={28} height={28} alt="" style={{ borderRadius: 7 }} />
            顺路
          </a>
          <nav className="nav__links" aria-label="主导航">
            <div className="nav__item">
              <a className="nav__link" href="#product">
                功能{' '}
                <svg className="chev" viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </a>
              <div className="nav__menu">
                <div className="wrap grid">
                  <div className="menu-col span-3">
                    <p className="t-label">核心功能</p>
                    <a href="#product">
                      12345 反映工作台<span>查看记录列表与规范反映文书</span>
                    </a>
                    <a href="#capabilities">
                      实机界面<span>地图搜索、自动打码与体检报告</span>
                    </a>
                  </div>
                  <div className="menu-col span-3">
                    <p className="t-label">架构与获取</p>
                    <a href="#workflow">
                      四道处理链路<span>qwen3-vl-plus 识别与隐私保护</span>
                    </a>
                    <a href="#faq">
                      常见问题<span>免注册体验、打码与复查规则</span>
                    </a>
                    <a href="#download">
                      安装包下载<span>Android 正式签名 APK 与二维码</span>
                    </a>
                  </div>
                </div>
              </div>
            </div>
            <div className="nav__item">
              <a className="nav__link" href="#capabilities">
                实机界面
              </a>
            </div>
            <div className="nav__item">
              <a className="nav__link" href="#workflow">
                处理链路
              </a>
            </div>
            <div className="nav__item">
              <a className="nav__link" href="#download">
                下载安装
              </a>
            </div>
            <div className="nav__item">
              <a className="nav__link" href="/intro.html">
                作品介绍
              </a>
            </div>
          </nav>
          <div className="nav__actions">
            <a className="btn btn--primary" href={appUrl()}>
              打开无障碍地图
            </a>
          </div>
          <button className="nav__toggle" type="button" aria-expanded="false" aria-label="菜单">
            <svg width={18} height={18} viewBox="0 0 18 18" aria-hidden="true">
              <path d="M2 5h14M2 13h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </header>

      <main id="top">
        {/* Screen 1: Hero (collage) */}
        <section className="hero hero--collage" data-enter aria-labelledby="hero-h">
          <div className="wrap">
            <div className="hero-text grid hero__grid">
              <div className="hero__text span-5">
                <h1 id="hero-h">
                  城市无障碍
                  <br />
                  路障记录与地图
                </h1>
                <p className="hero__lead">
                  拍下被占盲道或破损坡道，顺路用 qwen3-vl-plus 识别 9 类问题、自动打码人脸与车牌，并生成 12345 反映文本。免费免注册，网页版与 Android APK 可用。
                </p>
                <div className="btn-row">
                  <a className="btn btn--primary" href={appUrl()}>
                    打开无障碍地图
                    <svg className="m-arrow" viewBox="0 0 12 12" aria-hidden="true">
                      <path className="m-arrow__stem" d="M1 6h8" />
                      <path className="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5" />
                    </svg>
                  </a>
                  <a className="btn btn--secondary" href="#download">
                    下载 Android APK
                  </a>
                </div>
                <p className="hero__proof">{proofLine}</p>
              </div>
              <div
                className="hero__art span-6 start-7"
                role="img"
                aria-label="顺路无障碍路障记录列表与 AI 视觉识别结果"
                data-fx="painterly-landscape"
                data-fx-seed="17"
                data-fx-palette='{"bg":"#c9d4c5","surface":"#dce3d8","ink":"#1f2920","accent":"#5f8463"}'
                data-fx-params='{"blur":1,"brush":0.35,"slope":0,"hillY":0.3,"horizon":0.62,"drift":0.05}'
              >
                <div className="ly-piece ly-piece--main sl-win" aria-hidden="true">
                  <div className="sl-win__bar">
                    <span className="sl-win__dots">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span>顺路 · 长春市无障碍地图</span>
                  </div>
                  <div className="sl-win__body">
                    <div className="sl-side">
                      <span className="is-on">
                        <i />
                        地图列表
                      </span>
                      <span>
                        <i />
                        随手拍
                      </span>
                      <span>
                        <i />
                        体检报告
                      </span>
                      <span>
                        <i />
                        排行榜
                      </span>
                      <span className="sl-side__label">筛选项</span>
                      <span>
                        <i />
                        盲道被占
                      </span>
                      <span>
                        <i />
                        坡道破损
                      </span>
                    </div>
                    <div className="sl-main">
                      <div className="sl-main__head">
                        <h4>市民实拍记录</h4>
                        <span className="sl-btn">示例图试玩</span>
                      </div>
                      <div className="sl-tabs">
                        <span className="is-on">全部 {stats ? stats.issues : 12}</span>
                        <span>待反映</span>
                        <span>已整改 {stats ? stats.fixed : 3}</span>
                      </div>
                      <div className="sl-rows">
                        {heroRows.map((row) => (
                          <div className="sl-row" key={row.id}>
                            {row.thumb ? (
                              <img src={row.thumb} width={96} height={96} alt="" />
                            ) : (
                              <span className="sl-thumb" style={{ background: row.color || '#dce6f5' }} />
                            )}
                            <div>
                              <b>{row.title}</b>
                              <small>{row.address}</small>
                            </div>
                            <span
                              className={`sl-chip ${
                                row.status === 'fixed' ? '' : row.status === 'reported' ? 'sl-chip--warn' : 'sl-chip--open'
                              }`}
                            >
                              {row.status === 'fixed' ? '已整改' : row.status === 'reported' ? '已反映' : '待反映'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="ly-piece ly-piece--note sl-card" aria-hidden="true">
                  <div className="sl-card__row">
                    <h5>qwen3-vl-plus 识别完成</h5>
                    <span className="sl-chip">已脱敏</span>
                  </div>
                  <div className="sl-note__line">
                    <i className="warn">!</i>
                    <span>
                      <b>盲道被占用</b> · 隐患等级 高
                    </span>
                  </div>
                  <div className="sl-note__line">
                    <i>✓</i>
                    <span>
                      已清除 EXIF 并打码 <b>2 处</b>人脸车牌
                    </span>
                  </div>
                  <div className="sl-note__line">
                    <i>✓</i>
                    <span>
                      已生成 <b>12345</b> 规范反映文本
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Screen 2: App-frame (list beside open 12345 document) */}
        <section className="section ground-surface" id="product" aria-labelledby="product-h">
          <div className="wrap">
            <div className="grid">
              <div className="span-5">
                <h2 id="product-h">一处路障从拍下到整改</h2>
              </div>
              <div className="span-6 start-7 stack-4">
                <p>
                  左侧按城市与区县汇总市民上传的无障碍点位，右侧直接生成援引《中华人民共和国无障碍环境建设法》的 12345 反映文本，复制后即可拨号或在线提交。
                </p>
                <p>
                  <a className="link" href={appUrl('/report')}>
                    查看城市无障碍体检报告
                  </a>
                </p>
              </div>
            </div>
            <div className="ui app fill" role="img" aria-label="顺路无障碍路障列表与 12345 反映文书双栏工作台" data-ui-pause-host>
              <div className="app__pane app__pane--list">
                <div className="ui ui-panel ui-win" data-ui="window" data-open="待反映" data-work="核实中" data-done="已整改">
                  <div className="ui-win__bar">
                    <span className="ui-dots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span className="ui-win__crumb">
                      顺路 <i>/</i> <b>长春市点位</b>
                    </span>
                    <span className="ui-spacer" />
                    <span className="ui-win__search" aria-hidden="true">
                      <svg className="ui-icon" viewBox="0 0 16 16">
                        <circle cx="7" cy="7" r="4.5" />
                        <path d="m10.5 10.5 3 3" />
                      </svg>
                      <span className="ui-win__ph">搜索</span>
                      <span className="ui-kbd">/</span>
                    </span>
                  </div>
                  <div className="ui-win__body">
                    <nav className="ui-win__side" aria-hidden="true">
                      <span className="ui-win__nav is-on">
                        全部点位<em>12</em>
                      </span>
                      <span className="ui-win__nav">
                        待反映<em>5</em>
                      </span>
                      <span className="ui-win__nav">
                        已反映<em>4</em>
                      </span>
                      <span className="ui-win__nav">
                        已整改<em>3</em>
                      </span>
                      <span className="ui-win__label">分类</span>
                      <span className="ui-win__nav">
                        <span className="ui-win__hash">#</span>盲道受阻
                      </span>
                      <span className="ui-win__nav">
                        <span className="ui-win__hash">#</span>坡道破损
                      </span>
                    </nav>
                    <div className="ui-win__main">
                      <div className="ui-win__cols" aria-hidden="true">
                        <span>路段</span>
                        <span>问题</span>
                        <span>状态</span>
                        <span>时间</span>
                      </div>
                      <ul className="ui-win__rows">
                        {APP_FRAME_ROWS.map((r, i) => (
                          <li className="ui-win__row" data-row key={i}>
                            <span className="ui-avatar" data-tone={r.tone}>
                              {r.abbr}
                            </span>
                            <span className="ui-win__who">{r.place}</span>
                            <span className="ui-win__sub">{r.subject}</span>
                            <span className={`ui-win__st ${r.cls}`} data-st>
                              {r.status}
                            </span>
                            <span className="ui-win__age">{r.age}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
              <div className="app__pane app__pane--open" data-ui-loop>
                <div className="ui ui-doc" data-ui="doc">
                  <article className="ui-doc__page">
                    <div className="ui-doc__label">12345 政务热线反映文本 · 自动生成</div>
                    <div className="ui-doc__title">关于朝阳区前进大街盲道砖碎裂中断的反映</div>
                    <div className="ui-doc__text">
                      反映地点位于长春市
                      <mark className="ui-doc__mark is-on">朝阳区前进大街</mark>
                      近吉林大学南门人行道，多处盲道砖碎裂缺失，导致视障行人通行中断，存在明显磕绊风险。
                    </div>
                    <div className="ui-doc__text">
                      依据中华人民共和国
                      <mark
                        className="ui-doc__mark"
                        data-kind="法规依据"
                        data-msg="已匹配市政道路养护责任部门，建议拨打 12345 或通过本地政务小程序提交。"
                        data-where="无障碍环境建设法 · 第二十条"
                      >
                        无障碍环境建设法
                      </mark>
                      关于无障碍设施日常维护与及时修复的规定，恳请转交市政维护部门核实补铺。
                    </div>
                    <div className="ui-doc__text">
                      现场照片已完成 EXIF 清除及路人人脸与机动车车牌马赛克脱敏处理，可供养护人员按定位精准排查。
                    </div>
                    <div className="ui-doc__text">
                      反映人姓名与联系电话由市民在本地资料卡中自行补充，顺路服务器不采集、不上传个人联系方式。
                    </div>
                  </article>
                  <aside className="ui-doc__note ui-panel is-on" aria-live="polite">
                    <div className="ui-doc__kind">
                      <span className="ui-doc__dot" />
                      <span data-doc-kind>隐私脱敏</span>
                    </div>
                    <div className="ui-doc__msg" data-doc-msg>
                      已自动打码 2 处人脸与车牌，举报人联系方式仅存本机。
                    </div>
                    <div className="ui-doc__where" data-doc-where>
                      sharp 服务端处理 · localStorage 本地存储
                    </div>
                  </aside>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Screen 3 & 4: Features 2x2 with real phone screenshots */}
        <section className="section g2" id="capabilities" aria-labelledby="cap-h">
          <div className="wrap">
            <div className="group">
              <div className="section-head">
                <h2 id="cap-h">
                  拍下、打码、反映、复查。 <span className="muted">四件事在手机上直接完成。</span>
                </h2>
              </div>
              <div className="grid">
                <article className="card card--row card--open span-6">
                  <h3>搜索周边受阻路段</h3>
                  <p>按城市、地点或路障关键词检索动态点位，出门前通过语音播报避开高危路段。</p>
                  <div className="panel" data-fx="gradient-mesh" data-fx-seed="11" data-fx-params='{"speed":0,"drift":0}'>
                    <div className="stage stage--fade-b">
                      <div className="at-rise fit" style={{ ['--fit-max' as string]: '268px', ['--ax' as string]: 'max(24px, 50% - 134px)', ['--ay' as string]: '24px', ['--ay-sm' as string]: '16px' }}>
                        <a className="m-zoom sl-phone" href={appUrl()}>
                          <img className="frame__img" src="/screenshots/01-map.png" width={370} height={640} alt="顺路动态无障碍地图与地点搜索界面" loading="lazy" />
                        </a>
                      </div>
                    </div>
                  </div>
                </article>
                <article className="card card--row card--open span-6">
                  <h3>识别路障并打码人脸车牌</h3>
                  <p>上传即抹除 EXIF 元数据，qwen3-vl-plus 识别 9 类问题并自动马赛克，支持示例图 15 秒试玩。</p>
                  <div className="panel" data-fx="gradient-mesh" data-fx-seed="22" data-fx-params='{"speed":0,"drift":0}'>
                    <div className="stage stage--fade-b">
                      <div className="at-rise fit" style={{ ['--fit-max' as string]: '268px', ['--ax' as string]: 'max(24px, 50% - 134px)', ['--ay' as string]: '24px', ['--ay-sm' as string]: '16px' }}>
                        <a className="m-zoom sl-phone" href={appUrl('/capture')}>
                          <img className="frame__img" src="/screenshots/02-ai-blur.png" width={370} height={640} alt="顺路 AI 视觉识别与自动打码确认界面" loading="lazy" />
                        </a>
                      </div>
                    </div>
                  </div>
                </article>
              </div>
            </div>
            <div className="grid">
              <article className="card card--row card--open span-6">
                <h3>生成 12345 与 12315 反映文本</h3>
                <p>自动援引《无障碍环境建设法》并匹配热线渠道，路人可点「我也遇到」或拍复查照核实整改。</p>
                <div className="panel" data-fx="gradient-mesh" data-fx-seed="33" data-fx-params='{"speed":0,"drift":0}'>
                  <div className="stage stage--fade-b">
                    <div className="at-rise fit" style={{ ['--fit-max' as string]: '268px', ['--ax' as string]: 'max(24px, 50% - 134px)', ['--ay' as string]: '24px', ['--ay-sm' as string]: '16px' }}>
                      <a className="m-zoom sl-phone" href={appUrl()}>
                        <img className="frame__img" src="/screenshots/03-detail-12345.png" width={370} height={640} alt="顺路问题详情页、语音播报与 12345 反映文本界面" loading="lazy" />
                      </a>
                    </div>
                  </div>
                </div>
              </article>
              <article className="card card--row card--open span-6">
                <h3>导出城市无障碍体检报告</h3>
                <p>按城市与区县计算健康度评分并生成 3 条 AI 整改建议，支持语音听报告、存长图与导出 PDF。</p>
                <div className="panel" data-fx="gradient-mesh" data-fx-seed="44" data-fx-params='{"speed":0,"drift":0}'>
                  <div className="stage stage--fade-b">
                    <div className="at-rise fit" style={{ ['--fit-max' as string]: '268px', ['--ax' as string]: 'max(24px, 50% - 134px)', ['--ay' as string]: '24px', ['--ay-sm' as string]: '16px' }}>
                      <a className="m-zoom sl-phone" href={appUrl('/report')}>
                        <img className="frame__img" src="/screenshots/04-report.png" width={370} height={640} alt="顺路城市无障碍体检报告与整改建议界面" loading="lazy" />
                      </a>
                    </div>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Screen 5: Dark-band + dealt iris-opens moment + pulsing lanes diagram */}
        <section
          className="section ground-inverse"
          id="workflow"
          data-moment="iris-opens"
          data-moment-opts='{"from":"base"}'
          aria-labelledby="workflow-h"
        >
          <div className="wrap">
            <div className="grid">
              <div className="span-5 stack-5">
                <h2 id="workflow-h">一张照片经过四道处理</h2>
                <p>
                  照片上传后缩放至 1000×1000 进入通义千问视觉模型，单次调用完成审核、9 类分级与隐私定位，服务端用 sharp 立即擦除 EXIF 并打码。
                </p>
                <ul className="rows">
                  <li>
                    <span className="rows__name">举报资料不上传</span>
                    <p>姓名与电话仅存于本机 localStorage，草稿图禁止公网直访。</p>
                  </li>
                  <li>
                    <span className="rows__name">游客分级防刷</span>
                    <p>游客限每小时 5 次识别与每日 3 条标记，示例图禁止写入公共地图。</p>
                  </li>
                  <li>
                    <span className="rows__name">两人共识结案</span>
                    <p>满 2 位正式账号市民或原发布者复查确认后自动转为已整改。</p>
                  </li>
                </ul>
                <p>
                  <a className="link" href="/intro.html">
                    阅读完整作品图文介绍
                  </a>
                </p>
              </div>
              <div className="span-6 start-7">
                <div className="dg-frame" data-visual>
                  <div className="dg" data-diagram={PIPELINE_DIAGRAM} data-icon-base="/assets/icons/" />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Screen 6: Calm open FAQ before the download close-band */}
        <section className="section" id="faq" aria-labelledby="faq-h">
          <div className="wrap">
            <div className="section-head">
              <h2 id="faq-h">常见问题</h2>
            </div>
            <div className="faq">
              <div className="faq__item">
                <h3>不注册账号可以直接体验吗？</h3>
                <p>可以。网页版自动开启游客浏览，拍照页内置示例图，15 秒可试玩识别、打码与 12345 预览且不写入地图。</p>
              </div>
              <div className="faq__item">
                <h3>拍到路人人脸或车辆车牌怎么处理？</h3>
                <p>上传后服务端立即抹除 EXIF 并自动打码人脸车牌，姓名电话仅存本机。</p>
              </div>
              <div className="faq__item">
                <h3>如何确认一处路障已经整改完成？</h3>
                <p>路人拍摄复查照，满 2 位正式市民或原发布者确认后自动标为已整改。</p>
              </div>
              <div className="faq__item">
                <h3>为什么安卓安装时系统提示未知来源？</h3>
                <p>项目暂未上架商业商店，安装包采用固定正式签名，允许安装后支持覆盖升级。</p>
              </div>
              <div className="faq__item">
                <h3>城市无障碍体检报告能用来做什么？</h3>
                <p>按城市与区县汇总健康度评分、高发路障与 3 条 AI 整改建议，支持语音听报告、存长图与导 PDF，便于志愿队递交相关部门。</p>
              </div>
            </div>
          </div>
        </section>

        {/* Screen 7: Download APK & H5 QR visual frame */}
        <section className="section ground-surface" id="download" aria-labelledby="download-h">
          <div className="wrap">
            <div className="grid">
              <div className="span-5 stack-5">
                <h2 id="download-h">安装安卓客户端或直接用网页版</h2>
                <p>
                  Android 正式签名安装包（{versionLabel}）支持覆盖升级、版本检测与海报直存相册；iOS 与电脑浏览器打开 H5 网页版功能一致。
                </p>
                <ul className="rows">
                  <li>
                    <span className="rows__name">Android 客户端</span>
                    <p>正式签名封装，支持后续版本直接覆盖升级。</p>
                    <span className="rows__value">{versionLabel}</span>
                  </li>
                  <li>
                    <span className="rows__name">H5 网页版</span>
                    <p>iOS、微信与桌面浏览器扫码直达，免安装注册。</p>
                    <span className="rows__value">免安装</span>
                  </li>
                </ul>
                <div className="btn-row">
                  <a className="btn btn--secondary" href={APK_URL} download="顺路.apk">
                    直接下载顺路.apk（{versionLabel}）
                  </a>
                </div>
                <p>
                  <a className="link" href={RELEASE_URL} target="_blank" rel="noreferrer">
                    前往 GitHub Release 备用下载
                  </a>
                </p>
              </div>
              <div className="frame dl-frame span-6 start-7" data-visual>
                <div className="dl-card">
                  <div>
                    <p className="dl-card__title">Android APK</p>
                    <p className="dl-card__desc">安卓手机扫码直接下载安装。</p>
                  </div>
                  {qrApk ? (
                    <img src={qrApk} width={168} height={168} alt="扫码下载顺路安卓 APK 安装包" className="dl-qr" loading="lazy" />
                  ) : (
                    <div className="dl-qr" aria-hidden="true" />
                  )}
                </div>
                <div className="dl-card">
                  <div>
                    <p className="dl-card__title">H5 网页版</p>
                    <p className="dl-card__desc">iOS 与微信浏览器扫码直达。</p>
                  </div>
                  {qrWeb ? (
                    <img src={qrWeb} width={168} height={168} alt="扫码打开顺路 H5 网页版" className="dl-qr" loading="lazy" />
                  ) : (
                    <div className="dl-qr" aria-hidden="true" />
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer closing footer--statement" id="contact" aria-labelledby="close-h">
        <div className="wrap">
          <div className="closing__cta close--type">
            <div className="section-head">
              <h2 id="close-h">打开顺路无障碍地图</h2>
              <p>免费免注册，支持电脑与手机浏览器直接访问，15 秒可试玩示例路障识别。</p>
            </div>
            <a className="btn btn--primary btn--xl btn--wide" href={appUrl()}>
              打开无障碍地图
              <svg className="m-arrow" viewBox="0 0 12 12" aria-hidden="true">
                <path className="m-arrow__stem" d="M1 6h8" />
                <path className="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5" />
              </svg>
            </a>
          </div>
          <div className="closing__links">
            <div className="grid">
              <div className="span-4 stack-4">
                <a className="nav__logo" href="#top">
                  <img src="/logo.svg" width={28} height={28} alt="" style={{ borderRadius: 7 }} />
                  顺路
                </a>
                <p className="footer__lede">城市无障碍路障记录与地图，吉林大学高校公益开发团队维护。</p>
              </div>
              <div className="span-2 footer__col">
                <h3>产品</h3>
                <ul>
                  <li>
                    <a href={appUrl()}>无障碍地图</a>
                  </li>
                  <li>
                    <a href={appUrl('/report')}>城市体检报告</a>
                  </li>
                  <li>
                    <a href="#download">安卓安装包</a>
                  </li>
                </ul>
              </div>
              <div className="span-3 footer__col">
                <h3>文档</h3>
                <ul>
                  <li>
                    <a href="/intro.html">作品图文介绍</a>
                  </li>
                  <li>
                    <a href="/privacy.html">隐私说明</a>
                  </li>
                  <li>
                    <a href="#faq">常见问题</a>
                  </li>
                </ul>
              </div>
              <div className="span-3 footer__col">
                <h3>开源项目</h3>
                <ul>
                  <li>
                    <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                      GitHub 仓库
                    </a>
                  </li>
                  <li>
                    <a href={RELEASE_URL} target="_blank" rel="noreferrer">
                      APK 发布记录
                    </a>
                  </li>
                  <li>
                    <a href={`${GITHUB_URL}/blob/main/THIRD_PARTY_NOTICES.md`} target="_blank" rel="noreferrer">
                      第三方声明
                    </a>
                  </li>
                </ul>
              </div>
            </div>
            <div className="footer__legal">
              <span>
                &copy; 2026 顺路 &nbsp; <a href="/privacy.html">隐私说明</a> &nbsp;{' '}
                <a href={`${GITHUB_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
                  MIT 协议
                </a>
              </span>
              <div className="socials" />
              <span className="credits">地图数据由腾讯位置服务与 OpenStreetMap 提供</span>
            </div>
          </div>
        </div>
      </footer>
    </>
  );
}
