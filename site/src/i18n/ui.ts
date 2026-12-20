// 화면 글자 (메뉴·버튼·안내 문구). 한국어가 기준이고, 다른 언어에 없는 말은 한국어로 보인다.
// 쓰는 법: const t = ui(Astro.locals.lang); t('nav.schedule')
import type { Lang } from '../lib/i18n';

const ko = {
  'nav.schedule': '일정', 'nav.news': '소식', 'nav.archive': '아카이브', 'nav.series': '시리즈', 'nav.game': '응원법', 'nav.ask': '물어보기', 'nav.report': '제보',
  'nav.menu': '주요 메뉴', 'lang.pick': '언어',
  'brand.sub': '드림로그',
  'foot': '드림로그는 팬이 만든 {group} 비공식 아카이브예요. 일정과 소식은 공식 공지와 기사를 바탕으로 정리했어요. 중요한 내용은 원문에서 한 번 더 확인해 주세요.',
};
export type UiKey = keyof typeof ko;
type Dict = Partial<Record<UiKey, string>>;

const en: Dict = {
  'nav.schedule': 'Schedule', 'nav.news': 'News', 'nav.archive': 'Archive', 'nav.series': 'Series', 'nav.game': 'Fanchant', 'nav.ask': 'Ask', 'nav.report': 'Report',
  'nav.menu': 'Main menu', 'lang.pick': 'Language', 'brand.sub': 'Dream Log',
  'foot': 'Dream Log is an unofficial fan-made {group} archive. Schedules and news are compiled from official notices and articles. Please double-check important details with the original source.',
};
const ja: Dict = {
  'nav.schedule': 'スケジュール', 'nav.news': 'ニュース', 'nav.archive': 'アーカイブ', 'nav.series': 'シリーズ', 'nav.game': '掛け声', 'nav.ask': '質問', 'nav.report': '情報提供',
  'nav.menu': 'メインメニュー', 'lang.pick': '言語', 'brand.sub': 'ドリームログ',
  'foot': 'ドリームログはファンが作った{group}の非公式アーカイブです。スケジュールとニュースは公式のお知らせと記事をもとにまとめています。大事な内容は原文でもう一度ご確認ください。',
};
const zhHans: Dict = {
  'nav.schedule': '行程', 'nav.news': '资讯', 'nav.archive': '档案', 'nav.series': '系列', 'nav.game': '应援口号', 'nav.ask': '提问', 'nav.report': '投稿',
  'nav.menu': '主菜单', 'lang.pick': '语言', 'brand.sub': 'Dream Log',
  'foot': 'Dream Log 是粉丝制作的 {group} 非官方档案。行程和资讯根据官方公告和报道整理。重要内容请以原文为准。',
};
const zhHant: Dict = {
  'nav.schedule': '行程', 'nav.news': '消息', 'nav.archive': '檔案', 'nav.series': '系列', 'nav.game': '應援口號', 'nav.ask': '提問', 'nav.report': '投稿',
  'nav.menu': '主選單', 'lang.pick': '語言', 'brand.sub': 'Dream Log',
  'foot': 'Dream Log 是粉絲製作的 {group} 非官方檔案。行程與消息依據官方公告和報導整理。重要內容請以原文為準。',
};
const id: Dict = {
  'nav.schedule': 'Jadwal', 'nav.news': 'Berita', 'nav.archive': 'Arsip', 'nav.series': 'Seri', 'nav.game': 'Fanchant', 'nav.ask': 'Tanya', 'nav.report': 'Lapor',
  'nav.menu': 'Menu utama', 'lang.pick': 'Bahasa', 'brand.sub': 'Dream Log',
  'foot': 'Dream Log adalah arsip {group} tidak resmi buatan penggemar. Jadwal dan berita disusun dari pengumuman resmi dan artikel. Harap periksa kembali info penting di sumber aslinya.',
};
const DICTS: Record<Lang, Dict> = { ko, en, ja, 'zh-Hans': zhHans, 'zh-Hant': zhHant, id };

export function ui(lang: Lang | undefined) {
  const d = DICTS[lang ?? 'ko'] ?? ko;
  return (key: UiKey, vars?: Record<string, string | number>) => {
    let s = d[key] ?? ko[key];
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
}
