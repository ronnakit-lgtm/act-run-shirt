-- แก้ไขรายการรับเสื้อ (ใครรับ / เบอร์ / สำเนาบัตร) — เก็บค่าก่อนและหลังไว้ใน rs_log ทุกครั้ง
create or replace function public.rs_edit_pickup(
  p_pin text, p_id bigint, p_mode text, p_proxy_nickname text default null,
  p_proxy_phone text default null, p_id_copy boolean default null, p_station text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ev int; x rs_runners; v_nick text; v_phone text;
begin
  perform rs_require(p_pin); ev := rs_event_id();
  if p_mode not in ('self', 'proxy') then raise exception 'วิธีรับไม่ถูกต้อง'; end if;
  select * into x from rs_runners where id = p_id and event_id = ev for update;
  if x.id is null then raise exception 'ไม่พบนักวิ่ง'; end if;
  if x.picked_up_at is null then raise exception 'คนนี้ยังไม่ได้รับเสื้อ'; end if;

  if p_mode = 'proxy' then
    v_nick := nullif(btrim(p_proxy_nickname), '');
    v_phone := regexp_replace(coalesce(p_proxy_phone, ''), '\D', '', 'g');
    if v_nick is null then raise exception 'กรอกชื่อเล่นคนมารับ'; end if;
    if v_phone !~ '^0\d{8,9}$' then raise exception 'เบอร์มือถือไม่ถูกต้อง'; end if;
  end if;

  insert into rs_log(event_id, action, runner_id, station, detail)
  values (ev, 'edit_pickup', x.id, p_station, jsonb_build_object(
    'bib', x.bib, 'type', x.shirt_type, 'size', x.size,
    'from', jsonb_build_object('mode', x.pickup_mode, 'proxy', x.proxy_nickname, 'phone', x.proxy_phone, 'copy', x.proxy_id_copy),
    'to', jsonb_build_object('mode', p_mode, 'proxy', v_nick, 'phone', nullif(v_phone, ''), 'copy', case when p_mode = 'proxy' then coalesce(p_id_copy, false) end)));

  update rs_runners set
    pickup_mode = p_mode,
    proxy_nickname = case when p_mode = 'proxy' then v_nick end,
    proxy_phone = case when p_mode = 'proxy' then v_phone end,
    proxy_id_copy = case when p_mode = 'proxy' then coalesce(p_id_copy, false) end,
    updated_at = now()
  where id = x.id returning * into x;
  return rs_runner_json(x);
end $$;

revoke all on function public.rs_edit_pickup(text, bigint, text, text, text, boolean, text) from public;
grant execute on function public.rs_edit_pickup(text, bigint, text, text, text, boolean, text) to anon, authenticated;
