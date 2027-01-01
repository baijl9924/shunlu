export const APK_URL = '/shunlu.apk';
export const GITHUB_URL = 'https://github.com/baijl9924/shunlu';
export const RELEASE_URL = 'https://github.com/baijl9924/shunlu/releases/tag/apk-latest';

export type SitePhoto = { src: string; alt: string; note?: string };

/**
 * 官网照片位。把实拍图放进 web/public/site/，再在这里填上路径即可。
 * 值为 null 的位置在正式网站上不显示，只有本地开发（npm run dev）会看到占位框和拍摄要求。
 */
export const SITE_PHOTOS: { street: SitePhoto | null; wheelchair: SitePhoto | null; before: SitePhoto | null; after: SitePhoto | null } = {
  street: {
    src: '/screenshots/demo-barrier-blurred.jpg',
    alt: '人行道上共享单车和一辆轿车压住了黄色盲道，行人只能绕开',
    note: '示意图，合成图片',
  },
  wheelchair: null,
  before: null,
  after: null,
};

export const STEPS = [
  {
    title: '出门前，查一遍',
    body: '输入目的地，沿途哪里有人报过路障、最近有没有人去看过，都标在路线上。没人记录过的路会标灰，不会当成好走。',
    img: '/screenshots/01-map.png',
    alt: '手机地图，标着长春市各处路障的数量',
  },
  {
    title: '遇到路障，拍一张',
    body: '自动认出是哪一类问题，公开之前先遮住人脸和车牌。附近已经有人报过，会提醒你直接支持那一条。',
    img: '/site/screen-photo.webp',
    alt: '拍照识别页面，照片里的人脸和车牌已经打码',
  },
  {
    title: '12345 文书，帮你写好',
    body: '问题、地点和对应的法律条文都写好了，你确认后自己提交。工单号可以记回来，超时没回应会提醒你。',
    img: '/site/screen-letter.webp',
    alt: '12345 反映文本页面，正文里带有法律条文',
  },
  {
    title: '有人走通，才算修好',
    body: '照片看着清理了还不够。轮椅或视障用户到现场走过一遍，这里才会变绿。',
    img: '/site/screen-go.webp',
    alt: '绿色的路障详情页，显示轮椅用户走通确认',
  },
] as const;

export const FAQ_ITEMS = [
  {
    q: '要注册吗？',
    a: '不用。网页版打开就能看，拍照页还有一张示例图，可以先试一遍识别、打码和文书预览，试玩内容不会进公共地图。',
  },
  {
    q: '地图上没有标记的路，就是好走吗？',
    a: '不是。没有记录只代表还没人报过，所以会标成灰色。占道这类会变的问题，超过 48 小时没人再看过，也会提示「可能已变化」。',
  },
  {
    q: '文书会自动发给 12345 吗？',
    a: '不会。顺路只负责写好，由你确认后自己拨打或在小程序里提交。条文按问题类型固定对应《无障碍环境建设法》。',
  },
  {
    q: '照片和个人信息会公开吗？',
    a: '照片公开前会遮住人脸和车牌，并清除拍摄位置信息。姓名和电话只保存在你自己的手机里。删除的记录满 7 天后彻底清除，账号也可以随时注销。',
  },
  {
    q: '为什么安卓提示未知来源？',
    a: '因为还没有上架应用商店。安装包用的是固定的正式签名，以后的新版本可以直接覆盖安装。',
  },
] as const;
