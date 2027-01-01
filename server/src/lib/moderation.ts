/**
 * 轻量公开文本安全审核工具（覆盖标题、描述、处理备注、昵称、单位名等用户输入）：
 * 拦截明显广告导流（微信号/二维码引流/外链）、色情赌博诈骗与人身辱骂，防止公开信息墙被灌水或滥用。
 */

const AD_OR_SPAM_RE = /(加微信|加v|加V|vx[:：\s]*[a-z0-9_-]{4,}|微信[:：\s]*[a-z0-9_-]{4,}|刷单|兼职日结|代开发票|办假证|博彩|赌博|六合彩|色情|约炮|裸聊|枪支|迷药|催情|高利贷|套现)/i;
const EXTERNAL_URL_RE = /(https?:\/\/[^\s]+|www\.[a-z0-9-]+\.[a-z]{2,})/i;
const ABUSE_RE = /(操你妈|草泥马|妈的逼|滚蛋傻逼|死全家|去死吧|弱智废物|残废滚|瞎子滚)/i;

export function moderatePublicText(raw: string, opts: { fieldLabel?: string; allowUrl?: boolean } = {}): { ok: true } | { ok: false; error: string } {
  const text = String(raw || '').trim();
  if (!text) return { ok: true };
  const label = opts.fieldLabel || '内容';
  if (AD_OR_SPAM_RE.test(text)) {
    return { ok: false, error: `${label}疑似包含广告引流或违规词，请修改后再提交` };
  }
  if (!opts.allowUrl && EXTERNAL_URL_RE.test(text)) {
    return { ok: false, error: `${label}不支持附带外部网址，请填写客观现场情况` };
  }
  if (ABUSE_RE.test(text)) {
    return { ok: false, error: `${label}请保持客观友善，勿包含辱骂或不当表述` };
  }
  return { ok: true };
}
