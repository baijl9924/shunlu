import { useEffect, useRef, useState } from 'react';
import { APK_URL, FAQ_ITEMS, GITHUB_URL, RELEASE_URL, SITE_PHOTOS, STEPS, type SitePhoto } from './landingData';

type AppUrl = (path?: string) => string;

export function SiteHeader({ appUrl }: { appUrl: AppUrl }) {
  return (
    <header className="lp-head">
      <a className="lp-skip" href="#top">跳到正文</a>
      <div className="lp-wrap lp-head__in">
        <a className="lp-brand" href="#top">
          <img src="/logo.svg" width={30} height={30} alt="" />
          顺路
        </a>
        <nav aria-label="主导航">
          <a href="#how">怎么用</a>
          <a href="#faq">常见问题</a>
          <a href="/intro.html">作品介绍</a>
        </nav>
        <a className="lp-btn lp-btn--line" href={appUrl()}>打开地图</a>
      </div>
    </header>
  );
}

export function Hero({ appUrl }: { appUrl: AppUrl }) {
  return (
    <section className="lp-hero" aria-labelledby="hero-h">
      {/* 一条盲道：条形砖一路能走，到手机前变成圆点砖，提示停下 */}
      <div className="lp-path" aria-hidden="true"><i className="go" /><i className="stop" /></div>
      <div className="lp-wrap lp-hero__in">
        <div className="lp-hero__text">
          <h1 id="hero-h">出门前，先看看<br />这条路能不能走</h1>
          <p>沿途哪里有人报过路障，出门前查一下。遇到新的，拍一张，告诉后面的人。</p>
          <div className="lp-acts">
            <a className="lp-btn" href={appUrl()}>打开地图</a>
            <a className="lp-link" href="#get">下载安卓版</a>
          </div>
        </div>
        <div className="lp-phone lp-hero__phone">
          <img src="/site/screen-stop.webp" width={780} height={1350} alt="手机画面：黄色提示「有路障，请提前绕行」，下面是共享单车压住盲道的照片" />
        </div>
      </div>
    </section>
  );
}

/** 没有实拍时：正式网站不渲染；本地开发显示占位和拍摄要求 */
function Photo({ photo, hint, className = '' }: { photo: SitePhoto | null; hint: string; className?: string }) {
  if (!photo) return import.meta.env.DEV ? <div className={`lp-photo lp-photo--todo ${className}`}><span>{hint}</span></div> : null;
  return (
    <figure className={`lp-photo ${className}`}>
      <img src={photo.src} alt={photo.alt} loading="lazy" />
      {photo.note && <figcaption>{photo.note}</figcaption>}
    </figure>
  );
}

export function StreetSection() {
  return (
    <section className="lp-street" aria-labelledby="street-h">
      <Photo photo={SITE_PHOTOS.street} hint="盲道被占的实拍，横图，至少 2400×1350" />
      <div className="lp-wrap">
        <h2 id="street-h">盲道被占住一小段，<br />整条路就断了。</h2>
      </div>
    </section>
  );
}

export function StepsSection() {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i));
      },
      { rootMargin: '-45% 0px -45% 0px' },
    );
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <section className="lp-how" id="how" aria-labelledby="how-h">
      <div className="lp-wrap">
        <h2 id="how-h" className="lp-sr">怎么用</h2>
        <div className="lp-how__in">
          <ol className="lp-steps">
            {STEPS.map((s, i) => (
              <li key={s.title} data-i={i} ref={(el) => { refs.current[i] = el; }} className={i === active ? 'is-on' : ''}>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
                <div className="lp-phone lp-steps__phone"><img src={s.img} alt={s.alt} /></div>
              </li>
            ))}
          </ol>
          <div className="lp-stage" aria-hidden="true">
            <div className="lp-phone">
              {STEPS.map((s, i) => <img key={s.img} src={s.img} alt="" className={i === active ? 'is-on' : ''} />)}
            </div>
          </div>
        </div>
        <p className="lp-note">手机画面为示意。</p>
      </div>
      <Photo photo={SITE_PHOTOS.wheelchair} hint="轮椅经过修好的坡道，横图，至少 2400×1350（拍人要先征得同意）" className="lp-photo--wide" />
      {(SITE_PHOTOS.before || SITE_PHOTOS.after || import.meta.env.DEV) && (
        <div className="lp-wrap lp-pair">
          <Photo photo={SITE_PHOTOS.before} hint="整改前，竖图或方图，和整改后同一角度" />
          <Photo photo={SITE_PHOTOS.after} hint="整改后，同一位置、同一角度" />
        </div>
      )}
    </section>
  );
}

export function PromiseSection() {
  return (
    <section className="lp-promise" aria-labelledby="promise-h">
      <div className="lp-wrap">
        <h2 id="promise-h" className="lp-sr">我们怎么对待照片、个人信息和没把握的路</h2>
        <ul>
          {/* 按逗号分段，窄屏换行时不拆开词 */}
          {['公开之前，先遮住人脸和车牌。', '姓名和电话，只留在你自己的手机里。', '没人记录过的路，标成灰色，不猜。'].map((line) => (
            <li key={line}>{line.split(/(?<=，)/).map((part) => <span key={part}>{part}</span>)}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function FaqSection() {
  return (
    <section className="lp-faq" id="faq" aria-labelledby="faq-h">
      <div className="lp-wrap lp-faq__in">
        <h2 id="faq-h">常见问题</h2>
        <div>
          {FAQ_ITEMS.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function SiteFooter({ appUrl, version, qrApk, qrWeb }: { appUrl: AppUrl; version: string; qrApk: string; qrWeb: string }) {
  return (
    <footer className="lp-foot" id="get" aria-labelledby="get-h">
      <div className="lp-wrap">
        <div className="lp-foot__cta">
          <div>
            <h2 id="get-h">下一条路，先看一眼。</h2>
            <a className="lp-btn lp-btn--go" href={appUrl()}>打开地图</a>
          </div>
          <ul className="lp-qr">
            <li>
              {qrWeb ? <img src={qrWeb} width={132} height={132} alt="网页版二维码" /> : <span />}
              <p>网页版<small>苹果、微信都能用</small></p>
            </li>
            <li>
              {qrApk ? <img src={qrApk} width={132} height={132} alt="安卓安装包二维码" /> : <span />}
              <p><a href={APK_URL} download="顺路.apk">安卓版 {version}</a><small><a href={RELEASE_URL} target="_blank" rel="noreferrer">备用下载</a></small></p>
            </li>
          </ul>
        </div>
        <div className="lp-foot__end">
          <p>吉林大学团队的公益开源项目，入选 AI 青年行 2026 高校好事计划潜力支持。</p>
          <nav aria-label="页脚">
            <a href={appUrl('/pilot')}>校园试点</a>
            <a href={appUrl('/report')}>记录报告</a>
            <a href="/intro.html">作品介绍</a>
            <a href="/privacy.html">隐私说明</a>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">GitHub</a>
            <a href={`${GITHUB_URL}/blob/main/THIRD_PARTY_NOTICES.md`} target="_blank" rel="noreferrer">第三方声明</a>
          </nav>
          <p>© 2026 顺路，MIT 协议。地图数据由腾讯位置服务与 OpenStreetMap 提供。</p>
        </div>
      </div>
    </footer>
  );
}
