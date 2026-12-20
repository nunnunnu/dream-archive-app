// 화면 글자 한국어 (기준). 다른 언어 파일에 없는 말은 이 글이 보인다.
// 키 앞부분: nav 메뉴 · c 여러 곳 · m 멤버 이름 · kind 일정 종류 · s 일정 페이지 · tz 시간대
export const ko = {
  'nav.schedule': '일정', 'nav.news': '소식', 'nav.archive': '아카이브', 'nav.series': '시리즈', 'nav.game': '응원법', 'nav.ask': '물어보기', 'nav.report': '제보',
  'nav.menu': '주요 메뉴', 'lang.pick': '언어',
  'brand.sub': '드림로그',
  'foot': '드림로그는 팬이 만든 {group} 비공식 아카이브예요. 일정과 소식은 공식 공지와 기사를 바탕으로 정리했어요. 중요한 내용은 원문에서 한 번 더 확인해 주세요.',

  'c.all': '전체', 'c.group': '단체', 'c.today': '오늘', 'c.more': '+{n}개',
  'c.src.weverse': '위버스', 'c.src.weverseNotice': '위버스 공지', 'c.src.youtube': '유튜브', 'c.src.news': '기사', 'c.src.other': '출처', 'c.src.count': '출처 {n}',
  'c.report.fix': '정보 보완', 'c.report.delete': '삭제 요청',

  'm.런쥔': '런쥔', 'm.제노': '제노', 'm.해찬': '해찬', 'm.재민': '재민', 'm.천러': '천러', 'm.지성': '지성',

  'kind.방송': '방송', 'kind.발매': '공개', 'kind.행사': '공연·행사', 'kind.녹화': '녹화', 'kind.신청': '신청', 'kind.당첨 발표': '당첨 발표',
  'kind.본인 확인': '본인 확인', 'kind.판매': '판매', 'kind.투표': '투표', 'kind.모임': '모임', 'kind.기념일': '기념일', 'kind.기타': '기타',

  's.title': '일정', 's.members': '멤버', 's.kinds': '유형', 's.upcoming': '다가오는 일정', 's.monthly': '월간 일정',
  's.calPick': '캘린더 선택', 's.cal.official': '공식 일정', 's.cal.officialSub': '드림이 나오는 일정', 's.cal.part': '참여 일정', 's.cal.partSub': '예약·티켓팅·인증·신청',
  's.sub': '캘린더 구독', 's.sub.desc': '휴대폰·구글 캘린더에 추가하면 새 일정이 자동으로 들어와요.', 's.sub.all': '전체 일정',
  's.calendar': '월간 달력', 's.prev': '이전 달', 's.next': '다음 달', 's.winners': '당첨자 안내도 보기',
  's.fromToday': '오늘부터', 's.closes': '{t} 마감', 's.starts': '{x} 시작', 's.ends': '{x} 마감', 's.noUpcoming': '다가오는 일정이 없어요.',
  's.dayAria': '{d} 일정 {n}개', 's.period': '기간', 's.allDay': '종일', 's.tbd': '시간 미정',
  's.badge.rec': '사전녹화 · 당첨자 입장', 's.badge.winners': '당첨자', 's.badge.local': '현지 {tz} · 한국 {kst}', 's.badge.localOnly': '현지 시간 {tz}', 's.badge.check': '확인 중',
  's.badge.kst': '한국 {t}',
  's.noEvents': '이날은 일정이 없어요.', 's.addMissing': '+ 빠진 일정 알려주기', 's.later': '이후 일정',
  'n.title': '소식', 'n.h1a': '요즘 ', 'n.h1b': '드림 소식', 'n.lead': 'SNS와 제보는 글로 읽고 영상은 목록 안에서 바로 볼 수 있어요.',
  'n.yesterday': '어제', 'n.stat.sns': 'SNS·제보', 'n.stat.photo': '화보·광고', 'n.range': '최근 60일 {n}건', 'n.upcomingN': '예정 {n}건', 'n.upcoming': '예정', 'n.count': '{n}건',
  'n.latest': '최신순', 'n.none': '조건에 맞는 소식이 없어요.', 'n.more': '이전 소식 더 보기',
  'n.info.title': '내려야 할 소식이 있나요?', 'n.info.body': '본문은 옮기지 않고 제목과 링크만 모아요. 내려야 할 항목이 있으면 <a href="/report/">제보</a>로 알려 주세요. 빠진 소식은 <a href="/report/?type=news">소식 알려주기</a>로 보내 주세요.',
  'n.k.ai': 'AI 제보', 'n.k.report': '제보', 'n.k.sns': 'SNS', 'n.k.video': '영상', 'n.k.notice': '공지', 'n.k.chart': '차트', 'n.k.photo': '화보', 'n.k.ad': '광고', 'n.k.airport': '공항',
  'tz.note': '시간은 {tz} 기준이에요 (한국 시간은 옆에 함께 적었어요)',
};
export type UiKey = keyof typeof ko;
export type Dict = Partial<Record<UiKey, string>>;
