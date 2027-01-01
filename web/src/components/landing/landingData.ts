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
  { id: 'f3', title: '人行横道缘石坡道高差过大', address: '南关区人民大街 · 坡道过陡', status: 'reported', thumb: '', color: '#e8dfd0' },
  { id: 'f4', title: '过街天桥楼梯缺少无障碍扶手', address: '宽城区铁北二路 · 台阶没有扶手', status: 'reported', thumb: '', color: '#dfe7dd' },
  { id: 'f5', title: '施工围挡封堵人行盲道入口', address: '绿园区西安大路 · 盲道被占用', status: 'fixed', thumb: '', color: '#e5e7eb' },
];

export const APP_FRAME_ROWS = [
  { abbr: '朝', tone: '1', place: '朝阳区 · 前进大街', subject: '盲道砖大面积碎裂中断', status: '已走通', cls: 'is-done', age: '2天前' },
  { abbr: '朝', tone: '3', place: '朝阳区 · 修正路', subject: '共享单车占压盲道', status: '待反映', cls: '', age: '14分' },
  { abbr: '南', tone: '4', place: '南关区 · 人民大街', subject: '缘石坡道高差过大', status: '已反映', cls: 'is-you', age: '3时' },
  { abbr: '宽', tone: '2', place: '宽城区 · 铁北二路', subject: '过街天桥缺少扶手', status: '已反映', cls: 'is-you', age: '6时' },
  { abbr: '绿', tone: '5', place: '绿园区 · 西安大路', subject: '施工围挡占压盲道', status: '看照片清理', cls: 'is-you', age: '1天前' },
  { abbr: '二', tone: '1', place: '二道区 · 吉林大路', subject: '无障碍坡道出口破损', status: '待反映', cls: '', age: '1天前' },
  { abbr: '南', tone: '3', place: '南关区 · 自由大路', subject: '井盖沉降导致盲道错台', status: '待反映', cls: '', age: '2天前' },
  { abbr: '朝', tone: '4', place: '朝阳区 · 卫星路', subject: '人行通道立柱间距过窄', status: '已反映', cls: 'is-you', age: '3天前' },
  { abbr: '净', tone: '2', place: '净月区 · 生态大街', subject: '地铁口无障碍电梯停运', status: '已走通', cls: 'is-done', age: '4天前' },
  { abbr: '朝', tone: '5', place: '朝阳区 · 硅谷大街', subject: '商业体入口台阶无坡道', status: '待反映', cls: '', age: '5天前' },
];

export const CAPABILITY_GROUPS = [
  [
    {
      title: '出门前先看这一路能不能走',
      desc: '输入目的地自动画步行路线，高亮沿途被占盲道与坏掉的坡道；没有记录的路标灰提示未知，按轮椅、视障与婴儿车人群分别播报提醒。',
      seed: '11',
      hrefPath: '',
      img: '/screenshots/01-map.png',
      alt: '顺路动态无障碍地图与沿途路况排查界面',
    },
    {
      title: '拍一张照，自动识别并遮住人脸车牌',
      desc: '拍照自动识别 9 类无障碍问题、清除照片位置信息并遮住路人人脸与车牌，50 米内已有记录会自动提醒合并支持，避免重复标点。',
      seed: '22',
      hrefPath: '/capture',
      img: '/screenshots/02-ai-blur.png',
      alt: '顺路拍照识别与隐私打码确认界面',
    },
  ],
  [
    {
      title: '12345 反映文书与现场走通确认',
      desc: '按问题类型附带准确法律依据生成反映文书并登记工单回执；修好以后，由轮椅或视障用户到现场走一遍，才算真正能走。',
      seed: '33',
      hrefPath: '/pilot',
      img: '/screenshots/03-detail-12345.png',
      alt: '顺路问题详情页、工单台账与 12345 反映文本界面',
    },
    {
      title: '校园闭环试点与城市无障碍记录汇总',
      desc: '内置吉林大学前卫南区校园闭环试点，并按城市与区县公开展示发现、已反映、已修好与有人走通的真实记录，支持语音听报告与导出。',
      seed: '44',
      hrefPath: '/report',
      img: '/screenshots/04-report.png',
      alt: '顺路城市无障碍记录汇总与整改建议界面',
    },
  ],
] as const;

export const FAQ_ITEMS = [
  {
    q: '不注册账号可以直接体验吗？',
    a: '可以。网页版支持免注册浏览，拍照页内置示例图，15 秒即可试玩识别、自动遮挡人脸车牌、手动补涂与 12345 文书预览，且不会写入公共地图。',
  },
  {
    q: '地图上的路障会不会过期，或者没记录的路被误当成好走？',
    a: '沿途没有记录的路线会标为灰色并提示「这条路还没有人记录过，不代表没有障碍」。动态占道超过 48 小时没人复核会自动降级提示「可能已变化」；确认「能走了」须在现场 300 米内定位提交，坡道、盲道破损等结构性问题会持续保留提醒直到对应人群现场走通。',
  },
  {
    q: '怎么判断一处路障是真的修好了？',
    a: '看照片障碍移走，不等于轮椅能上坡或盲道连贯。复查照片核对通过只标「看照片已清理，还没人走过」；修好以后，由轮椅、视障、婴儿车或助行用户到现场按项走通确认，才会对相应人群标为绿色「有人走过」，仍难走则自动退回继续跟进。',
  },
  {
    q: '生成 12345 反映文书之后，怎么追踪处理进度？',
    a: '反映文书里的法律条文由程序按《中华人民共和国无障碍环境建设法》对应条文固定拼接。提交后可登记受理渠道、工单号与脱敏回执截图，超过时限没回应会自动提醒并支持一键生成催办文案。',
  },
  {
    q: '拍到路人人脸、车牌或从相册选图安全吗？',
    a: '照片里的位置信息会清除，路人人脸和车牌会自动遮住；相册里不含拍摄坐标的照片不会静默读取你的当前位置，须手动选点。举报人姓名和电话只保存在你自己的手机本地，也可随时在「我的」里注销账号或删除记录（删除满 7 天后彻底清除）。',
  },
  {
    q: '为什么安卓安装时系统提示未知来源？',
    a: '顺路是高校纯公益开源项目，暂未上架商业应用商店；安装包使用固定正式签名，允许安装后支持版本检测与直接覆盖升级。技术架构细节可查看顶部「作品介绍」。',
  },
] as const;

export const PIPELINE_DIAGRAM = JSON.stringify({
  layout: 'lanes',
  curve: 'curve',
  ground: 'dots',
  alt: '现场照片经由视觉识别并行完成隐私打码与位置清除、按人群与时效提示的避障路线、附带准确法条的 12345 文书与工单记录，最终由实际使用者现场走通确认。',
  input: { label: '现场照片', icon: 'ui:camera', meta: '防重图' },
  core: { label: '视觉识别', icon: 'ui:cpu' },
  lanes: [
    { label: '遮脸遮车牌', icon: 'ui:shield', meta: '清位置信息' },
    { label: '按人群避障', icon: 'ui:map-pin', meta: '48h 保鲜' },
    { label: '法条与工单', icon: 'ui:file-text', meta: '超时提醒' },
  ],
  output: { label: '有人走通才算好走', icon: 'ui:circle-check-big', done: true },
});
