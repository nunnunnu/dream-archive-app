-- 드림아카이브 수집 상태: Cloudflare D1 (SQLite). Supabase Postgres(db/state.sql·state2.sql)에서 옮김 (2026-11-29)
-- JSON 칸은 TEXT(JSON 문자열), 시각은 ISO 8601 문자열(UTC, 'YYYY-MM-DDTHH:MM:SS.sssZ')이라 문자열 비교로 순서가 맞다.
-- 행마다 updated_at(또는 created_at)을 바꿀 때 같이 고쳐야 수집기 로컬 캐시(collector/lib/dbCache.ts)가 바뀐 행만 읽는다.

create table if not exists notices (
  id          text primary key,
  posted_at   text not null,
  title       text not null,
  url         text not null,
  data        text not null,
  updated_at  text not null
);
create index if not exists notices_updated_idx on notices (updated_at);

create table if not exists articles (
  guid          text primary key,
  published_at  text not null,
  title         text not null,
  status        text,
  data          text not null,
  updated_at    text not null
);
create index if not exists articles_published_idx on articles (published_at);
create index if not exists articles_updated_idx on articles (updated_at);

create table if not exists bodies (
  kind        text not null,
  id          text not null,
  text        text not null,
  updated_at  text not null,
  primary key (kind, id)
);
create index if not exists bodies_updated_idx on bodies (kind, updated_at);

create table if not exists extractions (
  doc_type        text not null,
  doc_id          text not null,
  prompt_version  integer not null,
  content_hash    text not null,
  data            text not null,
  created_at      text not null,
  primary key (doc_type, doc_id)
);
create index if not exists extractions_created_idx on extractions (doc_type, created_at);

create table if not exists videos (
  video_id        text primary key,
  published_at    text not null,
  channel         text not null,
  title           text not null,
  unavailable_at  text,
  data            text not null,
  updated_at      text not null
);
create index if not exists videos_updated_idx on videos (updated_at);

create table if not exists app_state (
  key         text primary key,
  value       text not null,
  updated_at  text not null
);

create table if not exists reports (
  id                text primary key,
  group_id          text not null default 'nctdream',
  type              text not null check (type in ('add', 'fix', 'delete', 'news')),
  event_id          text,
  event_snapshot    text,
  title             text,
  source_url        text,
  proposed_changes  text,
  message           text,
  status            text not null default 'pending' check (status in ('pending', 'auto_approved', 'manual_review', 'approved', 'rejected')),
  review_reason     text,
  created_at        text not null,
  reviewed_at       text,
  decision          text,
  ip_hash           text
);
create index if not exists reports_status_idx on reports (status);
create index if not exists reports_ip_idx on reports (ip_hash, created_at);
create index if not exists reports_created_idx on reports (created_at);

create table if not exists submissions (
  id          text primary key,
  url         text not null,
  note        text,
  status      text,
  added_at    text not null,
  data        text not null
);

create table if not exists llm_usage (
  bucket      text primary key,
  cost_usd    real not null default 0,
  calls       integer not null default 0,
  updated_at  text not null
);

-- 물어보기 (KV에서 옮김, 2026-11-29). 사이트 /api/ask·ask-vote·ask-feedback·ask-log·admin/feedback 이 D1 연결(DB)로 쓴다
-- 질문 한 번 = 한 줄: 최근 질문 목록(공개만), 같은 질문 횟수, 시간당·하루 횟수 제한, 이번 달 비용
create table if not exists ask_logs (
  id        text primary key,
  qk        text not null,
  at        text not null,
  day       text not null,              -- 한국 날짜 YYYY-MM-DD
  month     text not null,              -- 한국 달 YYYY-MM
  ip_hash   text,
  public    integer not null default 1,
  cached    integer not null default 0, -- 같은 질문 답 재사용(AI 안 부름, 횟수 제한에 안 셈)
  cost_usd  real not null default 0,
  data      text                        -- 답 내용 JSON {q, a, category, sources, until, notFound, warn, costKrw} (답 만들기 전·실패면 비어 있음)
);
create index if not exists ask_logs_at_idx on ask_logs (at);
create index if not exists ask_logs_qk_idx on ask_logs (qk);
create index if not exists ask_logs_ip_idx on ask_logs (ip_hash, at);
create index if not exists ask_logs_day_idx on ask_logs (day);
create index if not exists ask_logs_month_idx on ask_logs (month);

-- 👍/👎: voter 는 IP 해시(최근 질문 목록에서 누름) 또는 'fb:'+답 id(답 화면 평가). 같은 사람은 질문 하나에 하루 한 번
create table if not exists ask_votes (
  qk      text not null,
  voter   text not null,
  day     text not null,
  rating  text not null check (rating in ('up', 'down')),
  at      text not null,
  primary key (qk, voter, day)
);
create index if not exists ask_votes_qk_idx on ask_votes (qk, at);

-- 답 평가(👍/👎 이유·의견). mark: 어드민 표시 eval(평가 세트 후보) | seen(확인함)
create table if not exists ask_feedback (
  id       text primary key,
  at       text not null,
  rating   text not null,
  ip_hash  text,
  data     text not null,                -- {reason, note, question, answer, sources}
  mark     text
);
create index if not exists ask_feedback_at_idx on ask_feedback (at);
create index if not exists ask_feedback_ip_idx on ask_feedback (ip_hash, at);

-- 예전 KV 자리 (KV에서 옮김, 2026-11-29): 데이터 고치기 수정 목록(edits), 응원법 채보(chart:<곡ID>, chart-prev:<곡ID>), 공개 곡 목록(fanchant-index)
-- 사이트는 site/src/lib/kv-d1.ts 로 KV 와 같은 모양(get·put·list·delete)으로 쓴다
create table if not exists kv_store (
  key         text primary key,
  value       text not null,
  expires_at  text,
  updated_at  text not null
);

-- 물어보기 의미 검색 조각 (Supabase pgvector 에서 옮김, 2026-11-29). 벡터는 R2 ask/vectors.bin(256차원, 1바이트씩), 여기엔 글만
-- collector/rag-index.ts 가 바뀐 조각만 넣고 없어진 조각은 지운다. 사이트는 가까운 조각 30개의 글만 읽는다
create table if not exists rag_chunks (
  id            text primary key,
  doc_type      text not null,
  doc_url       text not null,
  title         text not null,
  published_at  text,
  content       text not null,
  content_hash  text not null,
  updated_at    text not null
);
