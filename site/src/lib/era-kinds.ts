/** 활동 아카이브 종류의 화면 이름 (데이터 값은 그대로: 컴백·콘서트·투어). 아카이브·활동 상세·멤버 문서가 같이 쓴다 */
export const ERA_KIND_ORDER = ['컴백', 'NCT 단체', '콘서트·투어', '팬미팅', '드라마', '예능', '시상식', '페스티벌', '팝업', '활동'];
export const ERA_KIND_LABEL: Record<string, string> = { 컴백: '앨범', 'NCT 단체': 'NCT 단체', '콘서트·투어': '콘서트', 팬미팅: '팬미팅', 드라마: '드라마', 예능: '예능', 시상식: '시상식', 페스티벌: '페스티벌', 팝업: '팝업', 활동: '활동' };
export const eraKindLabel = (kind: string) => ERA_KIND_LABEL[kind] ?? kind;
