export const APK_URL = '/shunlu.apk';
export const GITHUB_URL = 'https://github.com/baijl9924/shunlu';
export const RELEASE_URL = 'https://github.com/baijl9924/shunlu/releases/tag/apk-latest';

export type HeroRow = {
  id: string;
  title: string;
  address: string;
  status: 'pending' | 'reported' | 'processing' | 'fixed';
  thumb: string;
  color: string;
};

export const FALLBACK_HERO_ROWS: HeroRow[] = [
  { id: 'f1', title: '盲道砖大面积碎裂中断', address: '朝阳区前进大街 · 盲道断头或损坏', status: 'fixed', thumb: '/screenshots/thumb-barrier.webp', color: '' },
  { id: 'f2', title: '共享单车与私家车占压盲道', address: '朝阳区修正路 · 盲道被占用', status: 'pending', thumb: '', color: '#dce6f5' },
  { id: 'f3', title: '人行横道缘石坡道高差过大', address: '南关区人民大街 · 坡道过陡或破损', status: 'reported', thumb: '', color: '#e8dfd0' },
  { id: 'f4', title: '过街天桥楼梯缺少无障碍扶手', address: '宽城区铁北二路 · 缺少无障碍扶手', status: 'reported', thumb: '', color: '#dfe7dd' },
  { id: 'f5', title: '施工围挡封堵人行盲道入口', address: '绿园区西安大路 · 施工未设通道', status: 'fixed', thumb: '', color: '#e5e7eb' },
];

export const APP_FRAME_ROWS = [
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

export const CAPABILITY_GROUPS = [
  [
    {
      title: '出门前查「这一路顺不顺」与数据时效',
      desc: '输入目的地自动画步行路线，高亮沿途未整改路障并标注 48 小时新鲜度，按轮椅、视障与婴儿车需求语音播报绕行提醒。',
      seed: '11',
      hrefPath: '',
      img: '/screenshots/01-map.png',
      alt: '顺路动态无障碍地图与沿途路况排查界面',
    },
    {
      title: '识别路障、防重拍并自动打码',
      desc: 'qwen3-vl-plus 识别 9 类问题并自动马赛克人脸车牌，50 米内自动提醒同位置「我也遇到」避免重复标点。',
      seed: '22',
      hrefPath: '/capture',
      img: '/screenshots/02-ai-blur.png',
      alt: '顺路 AI 视觉识别与自动打码确认界面',
    },
  ],
  [
    {
      title: '可追踪 12345 工单与实测双层验收',
      desc: '生成反映文书并登记工单回执（上传凭证自动脱敏，超期提醒催办）；照片仅作 AI 初审，由轮椅或视障者现场走通才签收「实测可通行」。',
      seed: '33',
      hrefPath: '/pilot',
      img: '/screenshots/03-detail-12345.png',
      alt: '顺路问题详情页、工单台账与 12345 反映文本界面',
    },
    {
      title: '校园闭环试点与城市体检报告',
      desc: '内置吉林大学前卫南区校园闭环试点台账，并按城市与区县统计实测闭环率与健康度评分，支持语音听报告、存长图与导出 PDF。',
      seed: '44',
      hrefPath: '/report',
      img: '/screenshots/04-report.png',
      alt: '顺路城市无障碍体检报告与整改建议界面',
    },
  ],
] as const;

export const FAQ_ITEMS = [
  {
    q: '不注册账号可以直接体验吗？',
    a: '可以。网页版自动开启游客浏览，拍照页内置示例图，15 秒可试玩视觉识别、自动打码、手动补涂与 12345 文本预览，且不会写入公共地图。',
  },
  {
    q: '地图上的路障会不会过期，旧信息误导出行怎么办？',
    a: '每条点位都会展示发现时间与最近一次路人确认时间：24 小时内标「近期确认」，24 至 48 小时提示「待复核」，超过 48 小时自动标注「信息可能已过期」并引导路过市民 1 秒确认现况。',
  },
  {
    q: '如何确认一处路障是真的修好了？',
    a: '照片里障碍消失不等于轮椅或视障者就能通过。复查照通过 AI 对比仅标「AI 照片初审通过（待实测）」，随后邀请轮椅、视障、婴儿车或助行长者现场走一遍，确认坡度、宽度和平整度都达标后才盖章「实测可通行」；若仍难走则自动退回继续整改。',
  },
  {
    q: '生成 12345 反映文本之后，谁来跟进处理？',
    a: '提交反映后可在详情页登记受理渠道、单位、单号与回执截图（AI 自动对回执里的姓名手机号打码），系统自动跟踪超 3 天无进展或超 7 天未办结的工单并一键生成二次催办文案，同时可在「校园闭环试点」按片区集中跟进。',
  },
  {
    q: '拍到路人人脸、车牌或从相册上传历史照片安全吗？',
    a: '相册照片仅在本机读取拍摄坐标方便准确落点，上传与服务端处理全程抹除 EXIF 并自动打码人脸车牌；手动补涂仅回传坐标由服务端叠加在审核原图上，举报人姓名与电话也只存于本机。',
  },
  {
    q: '为什么安卓安装时系统提示未知来源？',
    a: '项目为高校纯公益开源作品，暂未上架商业商店；安装包采用固定正式签名，允许安装后支持版本检测与直接覆盖升级。',
  },
] as const;

export const PIPELINE_DIAGRAM = JSON.stringify({
  layout: 'lanes',
  curve: 'curve',
  ground: 'dots',
  alt: '现场照片经由 qwen3-vl-plus 并行完成 EXIF 清除与打码、48 小时时效动态地图与 50 米防重复、12345 文书与回执台账，最终经由 AI 照片初审与实际使用者实测走通完成闭环。',
  input: { label: '现场照片', icon: 'ui:camera', meta: '1000px' },
  core: { label: 'qwen3-vl-plus', icon: 'ui:cpu' },
  lanes: [
    { label: '隐私打码', icon: 'ui:shield', meta: 'sharp' },
    { label: '时效与路线', icon: 'ui:map-pin', meta: '48h 保鲜' },
    { label: '文书与工单', icon: 'ui:file-text', meta: '回执追踪' },
  ],
  output: { label: '初审 + 实测闭环', icon: 'ui:circle-check-big', done: true },
});
