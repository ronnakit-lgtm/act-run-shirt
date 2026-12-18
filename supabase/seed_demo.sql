-- ข้อมูลปลอม 2,000 คน สำหรับทดลองระบบ (ลบทิ้งได้: delete from rs_events where name like '%ทดลอง%')
do $$
declare
  ev int;
  fnames text[] := array['ณัฐพล','ธนกร','ภูมิ','กิตติ','ปัณณวัฒน์','ศุภกร','ชยพล','ธีรภัทร','วรินทร','อชิระ','ภาคิน','ณภัทร','ปุณยวีร์','กันตพงศ์','พีรพัฒน์',
                         'ณิชา','พิมพ์ชนก','ชนิดา','กมลชนก','ปวีณา','ธิดารัตน์','สุพิชฌาย์','อรุณี','มนัสนันท์','ศิริพร','วิภาวดี','ปิยะนุช','กัญญาณัฐ','ภัทรา','นันทิชา'];
  lnames text[] := array['ศรีสุข','วงศ์ใหญ่','แสงทอง','ใจดี','พรหมมา','สุวรรณศรี','บุญมี','ทองคำ','รัตนพันธ์','เจริญผล','มั่นคง','ชัยมงคล','อินทร์แก้ว','กิตติวงศ์',
                         'ศักดิ์ดี','วัฒนากุล','ปัญญาดี','สมบูรณ์','เพชรรัตน์','ธนพัฒน์','นาคสวัสดิ์','ประเสริฐ','ลิ้มเจริญ','จันทร์หอม','พึ่งบุญ'];
  nicks  text[] := array['บอส','ต้น','มิ้นท์','แพร','ปั้น','ไอซ์','เจ','น้ำ','ฟ้า','ภูมิ','เฟิร์น','กาย','อิ่ม','ข้าว','ปลา','ออม','บีม','แบงค์','พลอย','นุ่น'];
  grp_sizes int[] := array[1,2,3,1,2,4,1,1,2,3];
  i int := 0; g int := 0; k int; gsize int; fam_last text; acc text; accph text;
  is_student boolean; lvl int; room text; cat text; race text; sz text; nid text; b text;
  c3 int := 0; c5 int := 0; c10 int := 0; cf int := 0; cv int := 0;
begin
  perform setseed(0.42);
  update rs_events set is_active = false where is_active;
  insert into rs_events(name, is_active) values ('ACT Run for Teacher 2027 (ข้อมูลทดลอง)', true) returning id into ev;

  while i < 2000 loop
    g := g + 1;
    gsize := grp_sizes[1 + (g % array_length(grp_sizes,1))];
    fam_last := lnames[1 + floor(random()*array_length(lnames,1))::int];
    acc := 'คุณ' || fnames[1 + floor(random()*array_length(fnames,1))::int] || ' ' || fam_last;
    accph := '08' || lpad(floor(random()*100000000)::text, 8, '0');
    for k in 1..gsize loop
      exit when i >= 2000;
      i := i + 1;
      is_student := (gsize > 1 and k > 1) or random() < 0.45;
      room := null; cat := null; nid := null;
      if is_student then
        lvl := 1 + floor(random()*12)::int;                         -- 1-6 = ป.1-6, 7-12 = ม.1-6
        if lvl <= 6 then room := 'ป.' || lvl || '/' || (1 + floor(random()*3)::int);
        else room := 'ม.' || (lvl-6) || '/' || (1 + floor(random()*4)::int); end if;
        cat := case when lvl <= 3 then 'ป.1-3' when lvl <= 6 then 'ป.4-6' when lvl <= 9 then 'ม.1-3' else 'ม.4-6' end;
        race := case when lvl <= 6 then (array['3K','3K','5K'])[1 + floor(random()*3)::int] else (array['5K','5K','3K','FANCY'])[1 + floor(random()*4)::int] end;
        sz := case when lvl <= 3 then (array['110','120','120','2XS'])[1 + floor(random()*4)::int]
                   when lvl <= 6 then (array['120','2XS','XS','XS','S'])[1 + floor(random()*5)::int]
                   else (array['XS','S','S','M','M','L','XL'])[1 + floor(random()*7)::int] end;
      else
        race := (array['3K','5K','5K','10K','10K','10K','FANCY','VIP'])[1 + floor(random()*8)::int];
        cat := case when race = '10K' then (array['ไม่เกิน 29','30-39','40-49','50-59','60+'])[1 + floor(random()*5)::int] else 'ทั่วไป' end;
        sz := (array['S','M','M','L','L','XL','XL','2XL','3XL','4XL','5XL','XS'])[1 + floor(random()*12)::int];
        nid := (1 + floor(random()*8)::int)::text || lpad(floor(random()*1000000000000)::text, 12, '0');
      end if;
      if race = '3K' then c3 := c3 + 1; b := '3' || lpad(c3::text, 4, '0');
      elsif race = '5K' then c5 := c5 + 1; b := '5' || lpad(c5::text, 4, '0');
      elsif race = '10K' then c10 := c10 + 1; b := '1' || lpad(c10::text, 4, '0');
      elsif race = 'FANCY' then cf := cf + 1; b := 'F' || lpad(cf::text, 3, '0');
      else cv := cv + 1; b := 'V' || lpad(cv::text, 3, '0'); end if;

      insert into rs_runners(event_id, bib, first_name, last_name, nickname, student_id, national_id_last4, national_id_hash,
        phone, account_name, account_phone, class_room, category, shirt_type, size)
      values (ev, b, fnames[1 + floor(random()*array_length(fnames,1))::int], fam_last,
        nicks[1 + floor(random()*array_length(nicks,1))::int],
        case when is_student then (20000 + i)::text end,
        right(nid, 4), case when nid is not null then encode(extensions.digest(nid, 'sha256'), 'hex') end,
        case when is_student then null else '09' || lpad(floor(random()*100000000)::text, 8, '0') end,
        acc, accph, room, cat, race, sz);
    end loop;
  end loop;

  -- โรงงานส่งของมาแล้ว: ส่วนใหญ่ครบ + เผื่อ 3% แต่บางไซซ์ยังมาไม่ครบ (ให้เห็นแถบเตือน)
  insert into rs_stock(event_id, shirt_type, size, extra)
  select ev, shirt_type, size, ceil(count(*) * 0.05)::int from rs_runners where event_id = ev group by 1,2,3;
  insert into rs_deliveries(event_id, shirt_type, size, qty, note)
  select ev, shirt_type, size,
         case when (shirt_type, size) in (('5K','M'),('10K','XL'),('3K','120')) then floor(count(*) * 0.85)::int
              else ceil(count(*) * 1.03)::int end,
         'ล็อตแรก (ข้อมูลทดลอง)'
  from rs_runners where event_id = ev group by shirt_type, size;

  -- ให้มีคนรับไปแล้วบางส่วน ประมาณ 10%
  update rs_runners set picked_up_at = now() - (random() * interval '3 hours'),
    pickup_mode = case when random() < 0.7 then 'self' else 'proxy' end,
    pickup_station = 'โต๊ะ ' || (1 + floor(random()*3)::int), updated_at = now()
  where event_id = ev and random() < 0.10;
  update rs_runners set proxy_nickname = 'แม่ปุ้ย', proxy_phone = '0812345678', proxy_id_copy = true
  where event_id = ev and pickup_mode = 'proxy';
end $$;
