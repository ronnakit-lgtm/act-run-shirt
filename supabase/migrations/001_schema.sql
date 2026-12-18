-- ACT Run for Teacher : ระบบรับเสื้อ & BIB
-- ตารางทั้งหมดขึ้นต้นด้วย rs_ เพื่อแยกจากระบบอื่นในโปรเจกต์เดียวกัน
-- ย้ายฐานข้อมูล: รันไฟล์ใน supabase/migrations ตามลำดับบนโปรเจกต์ใหม่ แล้วนำเข้าข้อมูล

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.rs_settings (
  key   text primary key,
  value text
);

create table if not exists public.rs_events (
  id         serial primary key,
  name       text not null,
  is_active  boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.rs_shirt_types (
  code text primary key,           -- 3K, 5K, 10K, FANCY, VIP
  name text not null,
  sort int not null default 0
);

create table if not exists public.rs_sizes (
  code   text primary key,         -- 110, 120, 2XS ... 5XL
  chest  numeric,
  length numeric,
  sort   int not null default 0
);

create table if not exists public.rs_runners (
  id                bigserial primary key,
  event_id          int not null references public.rs_events(id) on delete cascade,
  bib               text not null,
  first_name        text not null,
  last_name         text not null default '',
  nickname          text,
  student_id        text,
  national_id_last4 text,
  national_id_hash  text,          -- sha256 ของเลขบัตร 13 หลัก (ไม่เก็บเลขเต็ม)
  phone             text,
  account_name      text,          -- ชื่อบัญชีผู้สมัคร (ใช้รวมครอบครัว)
  account_phone     text,
  class_room        text,          -- เช่น ม.2/3
  category          text,          -- รุ่นอายุ / ระดับชั้น
  shirt_type        text not null references public.rs_shirt_types(code),
  size              text not null references public.rs_sizes(code),
  original_size     text,
  picked_up_at      timestamptz,
  pickup_mode       text check (pickup_mode in ('self','proxy')),
  proxy_nickname    text,
  proxy_phone       text,
  proxy_id_copy     boolean,
  pickup_station    text,
  pickup_group      uuid,          -- รับพร้อมกันในรอบเดียวกัน
  updated_at        timestamptz not null default now(),
  unique (event_id, bib)
);
create index if not exists rs_runners_event_updated on public.rs_runners(event_id, updated_at);
create index if not exists rs_runners_event_type_size on public.rs_runners(event_id, shirt_type, size);

create table if not exists public.rs_stock (
  event_id   int  not null references public.rs_events(id) on delete cascade,
  shirt_type text not null references public.rs_shirt_types(code),
  size       text not null references public.rs_sizes(code),
  extra      int  not null default 0,   -- จำนวนเผื่อ
  primary key (event_id, shirt_type, size)
);

create table if not exists public.rs_deliveries (
  id         bigserial primary key,
  event_id   int  not null references public.rs_events(id) on delete cascade,
  shirt_type text not null references public.rs_shirt_types(code),
  size       text not null references public.rs_sizes(code),
  qty        int  not null,
  note       text,
  station    text,
  created_at timestamptz not null default now()
);

create table if not exists public.rs_log (
  id         bigserial primary key,
  event_id   int not null references public.rs_events(id) on delete cascade,
  at         timestamptz not null default now(),
  action     text not null,          -- pickup, undo, size_change, delivery, import
  runner_id  bigint,
  station    text,
  detail     jsonb
);
create index if not exists rs_log_event_at on public.rs_log(event_id, at desc);

-- ปิดการเข้าถึงตารางตรง ๆ ทั้งหมด: ทุกอย่างต้องผ่านฟังก์ชันที่เช็ก PIN
alter table public.rs_settings    enable row level security;
alter table public.rs_events      enable row level security;
alter table public.rs_shirt_types enable row level security;
alter table public.rs_sizes       enable row level security;
alter table public.rs_runners     enable row level security;
alter table public.rs_stock       enable row level security;
alter table public.rs_deliveries  enable row level security;
alter table public.rs_log         enable row level security;

revoke all on public.rs_settings, public.rs_events, public.rs_shirt_types, public.rs_sizes,
  public.rs_runners, public.rs_stock, public.rs_deliveries, public.rs_log from anon, authenticated;

-- ข้อมูลตั้งต้น
insert into public.rs_shirt_types(code, name, sort) values
  ('3K','3 KM เดิน-วิ่งเพื่อสุขภาพ',1),
  ('5K','5 KM ฟันรัน',2),
  ('10K','10 KM มินิมาราธอน',3),
  ('FANCY','FANCY แฟนซี',4),
  ('VIP','VIP โปโล',5)
on conflict (code) do nothing;

insert into public.rs_sizes(code, chest, length, sort) values
  ('110',29,18,1),('120',32,20,2),('2XS',32,24,3),('XS',34,25,4),('S',36,26,5),('M',38,27,6),
  ('L',40,28,7),('XL',42,29,8),('2XL',44,30,9),('3XL',46,31,10),('4XL',48,32,11),('5XL',50,33,12)
on conflict (code) do nothing;
