import {
  APK_URL,
  APP_FRAME_ROWS,
  CAPABILITY_GROUPS,
  FAQ_ITEMS,
  GITHUB_URL,
  RELEASE_URL,
} from './landingData';

export type LandingStats = { issues: number; fixed: number; userVerified?: number; confirmations: number; cities: number; users: number };

const ARROW_SVG = (
  <svg className="m-arrow" viewBox="0 0 12 12" aria-hidden="true">
    <path className="m-arrow__stem" d="M1 6h8" />
    <path className="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5" />
  </svg>
);

export function LandingHeader({ appUrl }: { appUrl: (path?: string) => string }) {
  return (
    <header className="nav nav--centre">
      <div className="wrap nav__bar">
        <a className="skip-link" href="#top">
          跳到正文
        </a>
        <a className="nav__logo" href="#top">
          <img src="/logo.svg" width={28} height={28} alt="" style={{ borderRadius: 7 }} />
          顺路
        </a>
        <nav className="nav__links" aria-label="站点">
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
                    12345 工单工作台<span>反映文书、受理回执与超期催办</span>
                  </a>
                  <a href="#capabilities">
                    实机界面<span>沿途查顺路、未记录标灰与现场走通</span>
                  </a>
                  <a href={appUrl('/pilot')}>
                    校园闭环试点<span>吉林大学前卫南区：发现到走通全流程</span>
                  </a>
                </div>
                <div className="menu-col span-3">
                  <p className="t-label">使用与项目档案</p>
                  <a href="#faq">
                    常见问题<span>未记录标灰、隐私保护与大字模式</span>
                  </a>
                  <a href="#download">
                    安装包下载<span>Android 正式签名 APK 与二维码</span>
                  </a>
                  <a href="/intro.html">
                    项目说明书<span>立项背景、技术隐私架构与演进规划</span>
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
            <a className="nav__link" href="#faq">
              常见问题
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
  );
}

export function HeroSection({
  appUrl,
  proofLine,
}: {
  appUrl: (path?: string) => string;
  proofLine: string;
}) {
  return (
    <section className="hero hero--collage tp-hero" data-enter aria-labelledby="hero-h">
      {/* 一条盲道：条形砖一路能走，到手机前变成圆点砖，提示停下 */}
      <div className="tp-road" aria-hidden="true" />
      <div className="wrap">
        <div className="hero-text grid hero__grid">
          <div className="hero__text span-5">
            <h1 id="hero-h">
              出门前，先看看
              <br />
              这条路能不能走
            </h1>
            <p className="hero__lead">
              查一查沿途有没有被占的盲道、坏掉的坡道和停用的电梯。遇到了就拍一张，帮你写好 12345 反映文书；修好以后，要有轮椅或视障用户走通才算数。
            </p>
            <div className="btn-row">
              <a className="btn btn--primary" href={appUrl()}>
                打开无障碍地图
                {ARROW_SVG}
              </a>
              <a className="btn btn--secondary" href="#download">
                下载 Android APK
              </a>
            </div>
            <p className="hero__proof">
              AI 青年行 · 2026 高校好事计划入选潜力支持项目。{proofLine}示例照片为合成图，不含真实路人隐私。
            </p>
          </div>
          <div className="tp-phone start-8 span-4">
            <img
              src="/screenshots/hero-detail.webp"
              width={780}
              height={1690}
              fetchPriority="high"
              alt="顺路新版路障详情界面：盲道黄提示「有路障，请提前绕行」并支持语音播报、免拍照通行确认与五步闭环追踪"
            />
          </div>
        </div>
      </div>
    </section>
  );
}

export function ProductFrameSection({ appUrl }: { appUrl: (path?: string) => string }) {
  const totalCount = APP_FRAME_ROWS.length;
  const verifiedCount = APP_FRAME_ROWS.filter(r => r.status === '已走通').length;
  const openCount = Math.max(0, totalCount - verifiedCount);
  return (
    <section className="section ground-surface" id="product" aria-labelledby="product-h">
      <div className="wrap">
        <div className="grid">
          <div className="span-5">
            <h2 id="product-h">一处路障从拍下到走通</h2>
          </div>
          <div className="span-6 start-7 stack-4">
            <p>
              按城市与区县汇总市民实拍记录，由程序按问题类型固定拼接《中华人民共和国无障碍环境建设法》对应条文生成 12345 / 12315 反映文书，支持登记受理单号与脱敏回执、追踪超时未回应点位，并在修好后由轮椅或视障用户现场走通确认。
            </p>
            <p>
              <a className="link" href={appUrl('/pilot')}>
                进入吉林大学校园闭环试点
              </a>
              {' · '}
              <a className="link" href={appUrl('/report')}>
                查看城市无障碍记录报告
              </a>
            </p>
          </div>
        </div>
        <div className="ui app fill" role="img" aria-label="顺路无障碍路障列表与 12345 反映文书双栏工作台" data-ui-pause-host>
          <div className="app__pane app__pane--list">
            <div className="ui ui-panel ui-win" data-ui="window" data-open="待反映" data-work="核实中" data-done="已走通">
              <div className="ui-win__bar">
                <span className="ui-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="ui-win__crumb">
                  顺路 <i>/</i> <b>长春市点位示例</b>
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
                    全部点位<em>{totalCount}</em>
                  </span>
                  <span className="ui-win__nav">
                    未走通<em>{openCount}</em>
                  </span>
                  <span className="ui-win__nav">
                    已走通<em>{verifiedCount}</em>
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
                  依据《中华人民共和国
                  <mark
                    className="ui-doc__mark"
                    data-kind="法规依据"
                    data-msg="法律条文由程序按问题分类固定拼接，不依赖模型记忆；支持一键拨打 12345 或通过本地政务小程序提交。"
                    data-where="无障碍环境建设法 · 第二十三、二十六、六十二条"
                  >
                    无障碍环境建设法
                  </mark>
                  》第二十三条、第二十六条关于无障碍设施应符合国家标准并由责任人维护管理的规定，以及第六十二条关于投诉举报的规定，恳请转交市政维护部门核实补铺。
                </div>
                <div className="ui-doc__text">
                  现场照片已清除拍摄位置信息，并对路人人脸与机动车车牌完成打码处理，可供养护人员按定位精准排查。
                </div>
                <div className="ui-doc__text">
                  反映人姓名与联系电话由市民在本地资料卡中自行补充，顺路服务器不采集、不上传个人联系方式。
                </div>
              </article>
              <aside className="ui-doc__note ui-panel is-on">
                <div className="ui-doc__kind">
                  <span className="ui-doc__dot" />
                  <span data-doc-kind>隐私保护与本地存储</span>
                </div>
                <div className="ui-doc__msg" data-doc-msg>
                  自动遮挡人脸与车牌，手动补涂由服务端安全叠加，举报人联系方式仅保存在本机。
                </div>
                <div className="ui-doc__where" data-doc-where>
                  自动遮挡人脸车牌 · 联系方式仅存本机
                </div>
              </aside>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function CapabilitiesSection({ appUrl }: { appUrl: (path?: string) => string }) {
  const panelStyle = {
    ['--fit-max' as string]: '290px',
    ['--ax' as string]: 'max(20px, 50% - 145px)',
    ['--ay' as string]: '22px',
    ['--ay-sm' as string]: '14px',
  };

  return (
    <section className="section" id="capabilities" aria-labelledby="cap-h">
      <div className="wrap">
        {CAPABILITY_GROUPS.map((group, gIdx) => (
          <div className={gIdx === 0 ? 'group' : undefined} key={gIdx}>
            {gIdx === 0 && (
              <div className="section-head">
                <h2 id="cap-h">
                  <span style={{ display: 'inline-block' }}>查路、拍下、反映、走通。</span>{' '}
                  <span className="muted">从发现路障到真正好走，全流程透明可查。</span>
                </h2>
              </div>
            )}
            <div className="grid">
              {group.map((card) => (
                <article className="card card--row card--open span-6" key={card.title}>
                  <h3>{card.title}</h3>
                  <p>{card.desc}</p>
                  <div className="panel" data-fx="gradient-mesh" data-fx-seed={card.seed} data-fx-params='{"speed":0,"drift":0}'>
                    <div className="stage stage--fade-b">
                      <div className="at-rise fit" style={panelStyle}>
                        <a className="m-zoom sl-phone" href={appUrl(card.hrefPath)}>
                          <img className="frame__img" src={card.img} width={390} height={844} alt={card.alt} loading="lazy" decoding="async" />
                        </a>
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function FaqSection() {
  return (
    <section className="section ground-surface" id="faq" aria-labelledby="faq-h">
      <div className="wrap">
        <div className="section-head--split section-head">
          <div>
            <h2 id="faq-h">常见问题</h2>
          </div>
          <a className="link" href="/intro.html">
            查看立项背景与技术隐私架构
          </a>
        </div>
        <div className="faq">
          {FAQ_ITEMS.map((item) => (
            <div className="faq__item" key={item.q}>
              <h3>{item.q}</h3>
              <p>{item.a}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function DownloadSection({ versionLabel, qrApk, qrWeb }: { versionLabel: string; qrApk: string; qrWeb: string }) {
  return (
    <section className="section" id="download" aria-labelledby="download-h">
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
  );
}

export function LandingFooter({ appUrl }: { appUrl: (path?: string) => string }) {
  return (
    <footer className="footer closing footer--statement" id="contact" aria-labelledby="close-h">
      <div className="wrap">
        <div className="closing__cta close--type">
          <div className="section-head">
            <h2 id="close-h">打开顺路无障碍地图</h2>
            <p>免费免注册，支持电脑与手机浏览器直接访问，15 秒可试玩示例路障识别。</p>
          </div>
          <a className="btn btn--primary btn--xl btn--wide" href={appUrl()}>
            打开无障碍地图
            {ARROW_SVG}
          </a>
        </div>
        <div className="closing__links">
          <div className="grid">
            <div className="span-4 stack-4">
              <a className="nav__logo" href="#top">
                <img src="/logo.svg" width={28} height={28} alt="" style={{ borderRadius: 7 }} />
                顺路
              </a>
              <p className="footer__lede">城市无障碍路障记录与避障地图 · 由吉林大学在校生发起维护 · AI 青年行 2026 高校好事计划入选潜力支持项目。</p>
            </div>
            <div className="span-2 footer__col">
              <h3>产品</h3>
              <ul>
                <li>
                  <a href={appUrl()}>无障碍地图</a>
                </li>
                <li>
                  <a href={appUrl('/pilot')}>校园闭环试点</a>
                </li>
                <li>
                  <a href={appUrl('/report')}>城市记录报告</a>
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
            <span className="credits">地图与地理编码数据由在线地图服务与 OpenStreetMap 提供</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
