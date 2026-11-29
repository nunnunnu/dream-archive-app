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
