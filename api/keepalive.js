// Vercel Cron เรียกวันละครั้ง กัน Supabase แพ็กเกจฟรีพักโปรเจกต์เมื่อไม่มีใครใช้ 7 วัน
module.exports = async (req, res) => {
  const r = await fetch('https://rooksqbhugrpeumrdoob.supabase.co/rest/v1/rpc/rs_ping', {
    method: 'POST',
    headers: { apikey: 'sb_publishable_-rx3vkv1qGgTWnnQjy2Rog_PWcPER7Q', 'Content-Type': 'application/json' },
    body: '{}',
  });
  res.status(r.ok ? 200 : 502).json({ ok: r.ok, status: r.status, at: new Date().toISOString() });
};
