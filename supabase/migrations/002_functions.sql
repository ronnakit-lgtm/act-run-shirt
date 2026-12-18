-- ฟังก์ชันทั้งหมดที่หน้าเว็บเรียกใช้ (ผ่าน /rest/v1/rpc/...)
-- ทุกฟังก์ชันรับ p_pin และเช็กสิทธิ์ก่อนเสมอ

-- ---------- สิทธิ์ ----------
create or replace function public.rs_role(p_pin text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare a text; s text;
begin
  select value into a from rs_settings where key = 'admin_pin';
  select value into s from rs_settings where key = 'staff_pin';
  if a is null then return 'setup'; end if;             -- ยังไม่ตั้ง PIN = โหมดตั้งค่าครั้งแรก
  if p_pin is null or p_pin = '' then return null; end if;
  if crypt(p_pin, a) = a then return 'admin'; end if;
  if s is not null and crypt(p_pin, s) = s then return 'staff'; end if;
  perform pg_sleep(0.8);                                  -- ชะลอการเดา PIN
  return null;
end $$;

create or replace function public.rs_require(p_pin text, p_admin boolean default false)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare r text := rs_role(p_pin);
begin
  if r is null then raise exception 'PIN ไม่ถูกต้อง' using errcode = '28000'; end if;
  if p_admin and r not in ('admin','setup') then
    raise exception 'ต้องใช้ PIN แอดมิน' using errcode = '42501';
  end if;
  return r;
end $$;

create or replace function public.rs_event_id()
returns int language sql stable security definer set search_path = public as $$
  select id from rs_events where is_active order by id desc limit 1
$$;

create or replace function public.rs_runner_json(r public.rs_runners)
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'id', r.id, 'bib', r.bib, 'fn', r.first_name, 'ln', r.last_name, 'nn', r.nickname,
    'sid', r.student_id, 'nid4', r.national_id_last4, 'nidh', r.national_id_hash,
    'ph', r.phone, 'acc', r.account_name, 'accph', r.account_phone, 'room', r.class_room,
    'cat', r.category, 'type', r.shirt_type, 'size', r.size, 'osize', r.original_size,
    'at', r.picked_up_at, 'mode', r.pickup_mode, 'pnn', r.proxy_nickname, 'pph', r.proxy_phone,
    'pcopy', r.proxy_id_copy, 'st', r.pickup_station, 'grp', r.pickup_group)
$$;

-- ---------- เข้าระบบ / โหลดข้อมูล ----------
create or replace function public.rs_login(p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r text := rs_require(p_pin); ev int := rs_event_id();
begin
  return jsonb_build_object('role', r,
    'event', (select jsonb_build_object('id', id, 'name', name) from rs_events where id = ev));
end $$;

create or replace function public.rs_bootstrap(p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ev int; r text;
begin
  r := rs_require(p_pin); ev := rs_event_id();
  return jsonb_build_object(
    'role', r,
    'server_time', now(),
    'event', (select jsonb_build_object('id', id, 'name', name) from rs_events where id = ev),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name) order by sort), '[]') from rs_shirt_types),
    'sizes', (select coalesce(jsonb_agg(jsonb_build_object('code', code, 'chest', chest, 'length', length) order by sort), '[]') from rs_sizes),
    'runners', (select coalesce(jsonb_agg(rs_runner_json(x) order by x.bib), '[]') from rs_runners x where x.event_id = ev));
end $$;

create or replace function public.rs_changes(p_pin text, p_since timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ev int;
begin
  perform rs_require(p_pin); ev := rs_event_id();
  return jsonb_build_object(
    'server_time', now(),
    'runners', (select coalesce(jsonb_agg(rs_runner_json(x)), '[]') from rs_runners x
                where x.event_id = ev and x.updated_at > p_since - interval '3 seconds'));
end $$;

-- ---------- รับเสื้อ (ทีละคนหรือทั้งกลุ่ม) ----------
create or replace function public.rs_pickup(
  p_pin text, p_ids bigint[], p_mode text,
  p_proxy_nickname text default null, p_proxy_phone text default null,
  p_id_copy boolean default null, p_station text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ev int; grp uuid := gen_random_uuid(); conflicts jsonb; n int;
begin
  perform rs_require(p_pin); ev := rs_event_id();
  if p_ids is null or array_length(p_ids, 1) is null then raise exception 'ยังไม่ได้เลือกนักวิ่ง'; end if;
  if p_mode not in ('self','proxy') then raise exception 'รูปแบบการรับไม่ถูกต้อง'; end if;
  if p_mode = 'proxy' and (coalesce(trim(p_proxy_nickname),'') = '' or coalesce(trim(p_proxy_phone),'') = '') then
    raise exception 'รับแทน ต้องกรอกชื่อเล่นและเบอร์มือถือ';
  end if;

  -- ล็อกแถวไว้ก่อน กันสองเครื่องกดพร้อมกัน
  perform 1 from rs_runners where event_id = ev and id = any(p_ids) for update;

  select jsonb_agg(rs_runner_json(x)) into conflicts
  from rs_runners x where x.event_id = ev and x.id = any(p_ids) and x.picked_up_at is not null;
  if conflicts is not null then
    return jsonb_build_object('ok', false, 'conflicts', conflicts);   -- ไม่บันทึกอะไรเลยทั้งกลุ่ม
  end if;

  update rs_runners set
    picked_up_at = now(), pickup_mode = p_mode,
    proxy_nickname = case when p_mode = 'proxy' then trim(p_proxy_nickname) end,
    proxy_phone    = case when p_mode = 'proxy' then trim(p_proxy_phone) end,
    proxy_id_copy  = case when p_mode = 'proxy' then coalesce(p_id_copy, false) end,
    pickup_station = p_station, pickup_group = grp, updated_at = now()
  where event_id = ev and id = any(p_ids);
  get diagnostics n = row_count;

  insert into rs_log(event_id, action, runner_id, station, detail)
  select ev, 'pickup', id, p_station,
         jsonb_build_object('bib', bib, 'type', shirt_type, 'size', size, 'mode', p_mode,
                            'proxy', proxy_nickname, 'phone', proxy_phone, 'group', grp, 'group_size', n)
  from rs_runners where pickup_group = grp;

  return jsonb_build_object('ok', true, 'count', n, 'group', grp,
    'runners', (select jsonb_agg(rs_runner_json(x)) from rs_runners x where x.pickup_group = grp));
end $$;

-- ยกเลิกการรับ: เจ้าหน้าที่ยกเลิกได้ภายใน 10 นาที แอดมินได้ตลอด
create or replace function public.rs_undo_pickup(p_pin text, p_id bigint, p_station text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ev int; r text; x rs_runners;
begin
  r := rs_require(p_pin); ev := rs_event_id();
  select * into x from rs_runners where id = p_id and event_id = ev for update;
  if x.id is null then raise exception 'ไม่พบนักวิ่ง'; end if;
  if x.picked_up_at is null then raise exception 'คนนี้ยังไม่ได้รับเสื้อ'; end if;
  if r = 'staff' and x.picked_up_at < now() - interval '10 minutes' then
    raise exception 'เกิน 10 นาทีแล้ว ต้องใช้ PIN แอดมินยกเลิก';
  end if;
  insert into rs_log(event_id, action, runner_id, station, detail)
  values (ev, 'undo', x.id, p_station, jsonb_build_object('bib', x.bib, 'type', x.shirt_type, 'size', x.size,
          'was_at', x.picked_up_at, 'was_mode', x.pickup_mode, 'was_proxy', x.proxy_nickname, 'was_station', x.pickup_station));
  update rs_runners set picked_up_at = null, pickup_mode = null, proxy_nickname = null, proxy_phone = null,
    proxy_id_copy = null, pickup_station = null, pickup_group = null, updated_at = now()
  where id = x.id returning * into x;
  return rs_runner_json(x);
end $$;

-- เปลี่ยนไซซ์ (ก่อนหรือหลังรับก็ได้ ระบบบันทึกไว้)
create or replace function public.rs_change_size(p_pin text, p_id bigint, p_size text, p_station text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ev int; x rs_runners; old text; on_hand int;
begin
  perform rs_require(p_pin); ev := rs_event_id();
  if not exists (select 1 from rs_sizes where code = p_size) then raise exception 'ไม่มีไซซ์นี้'; end if;
  select * into x from rs_runners where id = p_id and event_id = ev for update;
  if x.id is null then raise exception 'ไม่พบนักวิ่ง'; end if;
  old := x.size;
  if old = p_size then return jsonb_build_object('runner', rs_runner_json(x), 'on_hand', null); end if;
  update rs_runners set size = p_size, original_size = coalesce(original_size, old), updated_at = now()
  where id = x.id returning * into x;
  insert into rs_log(event_id, action, runner_id, station, detail)
  values (ev, 'size_change', x.id, p_station, jsonb_build_object('bib', x.bib, 'type', x.shirt_type, 'from', old, 'to', p_size));
  select coalesce((select sum(qty) from rs_deliveries where event_id = ev and shirt_type = x.shirt_type and size = p_size), 0)
       - (select count(*) from rs_runners where event_id = ev and shirt_type = x.shirt_type and size = p_size and picked_up_at is not null)
    into on_hand;
  return jsonb_build_object('runner', rs_runner_json(x), 'on_hand', on_hand);
end $$;

-- ---------- สต็อก ----------
create or replace function public.rs_stock(p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ev int;
begin
  perform rs_require(p_pin); ev := rs_event_id();
  return (
    with combos as (
      select shirt_type, size from rs_runners where event_id = ev
      union select shirt_type, size from rs_stock where event_id = ev
      union select shirt_type, size from rs_deliveries where event_id = ev
    ), agg as (
      select c.shirt_type, c.size,
        (select count(*) from rs_runners r where r.event_id = ev and r.shirt_type = c.shirt_type and r.size = c.size) as ordered,
        coalesce((select extra from rs_stock s where s.event_id = ev and s.shirt_type = c.shirt_type and s.size = c.size), 0) as extra,
        coalesce((select sum(qty) from rs_deliveries d where d.event_id = ev and d.shirt_type = c.shirt_type and d.size = c.size), 0) as received,
        (select count(*) from rs_runners r where r.event_id = ev and r.shirt_type = c.shirt_type and r.size = c.size and r.picked_up_at is not null) as given
      from combos c
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'type', a.shirt_type, 'size', a.size, 'ordered', a.ordered, 'extra', a.extra,
      'need', a.ordered + a.extra, 'received', a.received, 'given', a.given,
      'on_hand', a.received - a.given, 'waiting', a.ordered - a.given,
      'short', greatest((a.ordered - a.given) - (a.received - a.given), 0)
    ) order by t.sort, z.sort), '[]')
    from agg a join rs_shirt_types t on t.code = a.shirt_type join rs_sizes z on z.code = a.size
  );
end $$;

create or replace function public.rs_add_delivery(p_pin text, p_type text, p_size text, p_qty int, p_note text default null, p_station text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ev int; d rs_deliveries;
begin
  perform rs_require(p_pin, true); ev := rs_event_id();
  if p_qty is null or p_qty = 0 then raise exception 'จำนวนต้องไม่เป็น 0'; end if;
  insert into rs_deliveries(event_id, shirt_type, size, qty, note, station)
  values (ev, p_type, p_size, p_qty, p_note, p_station) returning * into d;
  insert into rs_log(event_id, action, station, detail)
  values (ev, 'delivery', p_station, jsonb_build_object('type', p_type, 'size', p_size, 'qty', p_qty, 'note', p_note));
  return to_jsonb(d);
end $$;

create or replace function public.rs_deliveries_list(p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ev int;
begin
  perform rs_require(p_pin); ev := rs_event_id();
  return (select coalesce(jsonb_agg(to_jsonb(d) order by d.created_at desc), '[]') from rs_deliveries d where d.event_id = ev);
end $$;

create or replace function public.rs_set_extra(p_pin text, p_type text, p_size text, p_extra int)
returns void language plpgsql security definer set search_path = public as $$
declare ev int;
begin
  perform rs_require(p_pin, true); ev := rs_event_id();
  insert into rs_stock(event_id, shirt_type, size, extra) values (ev, p_type, p_size, greatest(coalesce(p_extra,0),0))
  on conflict (event_id, shirt_type, size) do update set extra = excluded.extra;
end $$;

-- ---------- ประวัติ ----------
create or replace function public.rs_log_recent(p_pin text, p_limit int default 200)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ev int;
begin
  perform rs_require(p_pin); ev := rs_event_id();
  return (select coalesce(jsonb_agg(row_to_json(q)), '[]') from (
    select l.id, l.at, l.action, l.runner_id, l.station, l.detail,
           r.first_name || ' ' || r.last_name as name, r.picked_up_at as current_at
    from rs_log l left join rs_runners r on r.id = l.runner_id
    where l.event_id = ev order by l.at desc, l.id desc limit least(coalesce(p_limit,200), 1000)) q);
end $$;

-- ---------- นำเข้ารายชื่อ ----------
-- p_rows: [{bib, first_name, last_name, nickname, student_id, national_id, phone, account_name,
--           account_phone, class_room, category, shirt_type, size}, ...]
create or replace function public.rs_import(p_pin text, p_rows jsonb, p_replace boolean default false)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare ev int; e jsonb := '[]'; rec jsonb; i int := 0; n int := 0; nid text; t text; z text;
begin
  perform rs_require(p_pin, true); ev := rs_event_id();
  if ev is null then raise exception 'ยังไม่มีงานที่เปิดใช้งาน'; end if;
  if p_replace then
    if exists (select 1 from rs_runners where event_id = ev and picked_up_at is not null) then
      raise exception 'มีคนรับเสื้อไปแล้ว ไม่สามารถล้างรายชื่อทั้งหมดได้ (ใช้แบบเพิ่ม/อัปเดตแทน)';
    end if;
    delete from rs_runners where event_id = ev;
  end if;
  for rec in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    t := upper(trim(rec->>'shirt_type')); z := upper(trim(rec->>'size'));
    if coalesce(trim(rec->>'bib'),'') = '' or coalesce(trim(rec->>'first_name'),'') = '' then
      e := e || jsonb_build_object('row', i, 'error', 'ไม่มี BIB หรือชื่อ'); continue; end if;
    if not exists (select 1 from rs_shirt_types where code = t) then
      e := e || jsonb_build_object('row', i, 'error', 'ประเภทเสื้อไม่ถูกต้อง: ' || coalesce(t,'')); continue; end if;
    if not exists (select 1 from rs_sizes where code = z) then
      e := e || jsonb_build_object('row', i, 'error', 'ไซซ์ไม่ถูกต้อง: ' || coalesce(z,'')); continue; end if;
    nid := nullif(regexp_replace(coalesce(rec->>'national_id',''), '\D', '', 'g'), '');
    insert into rs_runners(event_id, bib, first_name, last_name, nickname, student_id, national_id_last4, national_id_hash,
      phone, account_name, account_phone, class_room, category, shirt_type, size)
    values (ev, trim(rec->>'bib'), trim(rec->>'first_name'), coalesce(trim(rec->>'last_name'),''), nullif(trim(rec->>'nickname'),''),
      nullif(trim(rec->>'student_id'),''), right(nid, 4), case when nid is not null then encode(digest(nid, 'sha256'), 'hex') end,
      nullif(trim(rec->>'phone'),''), nullif(trim(rec->>'account_name'),''), nullif(trim(rec->>'account_phone'),''),
      nullif(trim(rec->>'class_room'),''), nullif(trim(rec->>'category'),''), t, z)
    on conflict (event_id, bib) do update set
      first_name = excluded.first_name, last_name = excluded.last_name, nickname = excluded.nickname,
      student_id = excluded.student_id,
      national_id_last4 = coalesce(excluded.national_id_last4, rs_runners.national_id_last4),
      national_id_hash  = coalesce(excluded.national_id_hash,  rs_runners.national_id_hash),
      phone = excluded.phone, account_name = excluded.account_name, account_phone = excluded.account_phone,
      class_room = excluded.class_room, category = excluded.category, shirt_type = excluded.shirt_type,
      size = case when rs_runners.picked_up_at is null then excluded.size else rs_runners.size end,
      updated_at = now();
    n := n + 1;
  end loop;
  insert into rs_log(event_id, action, detail) values (ev, 'import', jsonb_build_object('rows', i, 'ok', n, 'errors', jsonb_array_length(e), 'replace', p_replace));
  return jsonb_build_object('total', i, 'ok', n, 'errors', e);
end $$;

-- ---------- ตั้งค่า ----------
create or replace function public.rs_set_pins(p_pin text, p_admin_pin text, p_staff_pin text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  perform rs_require(p_pin, true);
  if p_admin_pin is not null and p_admin_pin <> '' then
    if length(p_admin_pin) < 6 then raise exception 'PIN แอดมินต้องยาวอย่างน้อย 6 ตัว'; end if;
    insert into rs_settings values ('admin_pin', crypt(p_admin_pin, gen_salt('bf')))
    on conflict (key) do update set value = excluded.value;
  end if;
  if p_staff_pin is not null and p_staff_pin <> '' then
    if length(p_staff_pin) < 4 then raise exception 'PIN เจ้าหน้าที่ต้องยาวอย่างน้อย 4 ตัว'; end if;
    insert into rs_settings values ('staff_pin', crypt(p_staff_pin, gen_salt('bf')))
    on conflict (key) do update set value = excluded.value;
  end if;
end $$;

-- เริ่มงานปีใหม่ (ข้อมูลปีเก่ายังอยู่ แค่ไม่แสดง)
create or replace function public.rs_new_event(p_pin text, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e rs_events;
begin
  perform rs_require(p_pin, true);
  update rs_events set is_active = false where is_active;
  insert into rs_events(name, is_active) values (p_name, true) returning * into e;
  return to_jsonb(e);
end $$;

create or replace function public.rs_rename_event(p_pin text, p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform rs_require(p_pin, true);
  update rs_events set name = p_name where id = rs_event_id();
end $$;

create or replace function public.rs_ping()
returns int language sql security definer set search_path = public as $$ select 1 $$;

-- สิทธิ์เรียกฟังก์ชัน
revoke all on function public.rs_runner_json(public.rs_runners) from public, anon, authenticated;
revoke all on function public.rs_require(text, boolean) from public, anon, authenticated;
revoke all on function public.rs_event_id() from public, anon, authenticated;
revoke all on function public.rs_role(text) from public, anon, authenticated;
grant execute on function
  public.rs_login(text), public.rs_bootstrap(text), public.rs_changes(text, timestamptz),
  public.rs_pickup(text, bigint[], text, text, text, boolean, text),
  public.rs_undo_pickup(text, bigint, text), public.rs_change_size(text, bigint, text, text),
  public.rs_stock(text), public.rs_add_delivery(text, text, text, int, text, text),
  public.rs_deliveries_list(text), public.rs_set_extra(text, text, text, int),
  public.rs_log_recent(text, int), public.rs_import(text, jsonb, boolean),
  public.rs_set_pins(text, text, text), public.rs_new_event(text, text),
  public.rs_rename_event(text, text), public.rs_ping()
to anon, authenticated;
