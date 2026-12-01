/** 물어보기 API 공용: 질문 묶기 열쇠, 카테고리, 개인정보 가리기, KV 형태 */
export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete?(key: string): Promise<void>;
  list?(opts: { prefix: string; limit?: number; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

export async function sha(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

/** 같은 질문 묶기 열쇠: 띄어쓰기·기호·물음표 차이는 같은 질문 */
export const questionKey = (q: string) => sha(q.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''));

/** 질문 카테고리 (화면 표시·이어서 물어볼 질문용). 앞에서부터 먼저 맞는 것 */
export const CATEGORIES = ['사녹·방송', '예매·응모', '앨범·MD', '소식', '오늘·이번주', '기타'] as const;
export type Category = (typeof CATEGORIES)[number];
export function categoryOf(q: string): Category {
  if (/사녹|사전\s*녹화|음중|음악중심|뮤뱅|뮤직뱅크|인가|인기가요|엠카|쇼챔|더쇼|방송|녹화|라디오|예능|드라마|어디서\s*(봐|볼)/.test(q)) return '사녹·방송';
  if (/예매|티켓|응모|팬싸|팬사인|영통|영상\s*통화|당첨|추첨|신청|콘서트|팬미팅|이벤트/.test(q)) return '예매·응모';
  if (/앨범|미공포|포카|포토\s*카드|특전|MD|굿즈|판매|구매|시그|팝업/i.test(q)) return '앨범·MD';
  if (/출국|입국|귀국|공항|광고|화보|앰버서더|소식|근황/.test(q)) return '소식';
  if (/오늘|내일|모레|이번\s*주|다음\s*주|주말|[월화수목금토일]요일|일정/.test(q)) return '오늘·이번주';
  return '기타';
}

/** 질문에 섞인 개인정보 가리기 (전화번호·이메일·카드·계좌 같은 긴 숫자). 날짜·시간은 그대로 */
export const maskPersonal = (t: string) => t
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '(이메일)')
  .replace(/\b01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}\b/g, '(전화번호)')
  .replace(/\d[\d-\s]{9,}\d/g, '(숫자)');

/**
 * 요청 보낸 사람 열쇠 (횟수 제한·중복 막기용, 원래 IP는 남기지 않는다)
 *  - IPv6는 /64(앞 네 묶음)로 묶는다: 집 하나·휴대폰 하나가 보통 /64 하나를 통째로 받아서 주소만 바꿔 제한을 피할 수 있으므로
 *  - IP_HASH_SECRET(Pages 비밀값)이 있으면 HMAC: 솔트 없는 해시는 IPv4 전체를 몇 분이면 다 계산해 되돌릴 수 있다
 *    (비밀값을 넣거나 바꾸면 그 전 기록과 열쇠가 달라져 횟수가 한 번 초기화된다)
 */
export function ipPrefix(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return `${full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
export async function clientKey(request: Request, env: { IP_HASH_SECRET?: string }): Promise<string> {
  const ip = ipPrefix(request.headers.get('cf-connecting-ip') ?? 'unknown');
  if (!env.IP_HASH_SECRET) return sha(ip);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.IP_HASH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(ip)));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

/** 본문 크기를 정해 두고 JSON 읽기 (request.json() 은 크기 제한이 없다). 너무 크거나 형식이 틀리면 null */
export async function readJson<T = unknown>(request: Request, maxBytes: number): Promise<T | null> {
  const len = Number(request.headers.get('content-length') ?? 0);
  if (len > maxBytes) return null;
  const text = await request.text().catch(() => '');
  if (!text || new TextEncoder().encode(text).length > maxBytes) return null;
  try { return JSON.parse(text) as T; } catch { return null; }
}
