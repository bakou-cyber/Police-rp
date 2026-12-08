// Netlify Function : récupère la photo (tête) d'un joueur Roblox à partir de son pseudo.
// Appel : /.netlify/functions/roblox?user=PseudoRoblox
const H = { 'content-type': 'application/json', 'cache-control': 'no-store' };
const out = (code, obj) => ({ statusCode: code, headers: H, body: JSON.stringify(obj) });

exports.handler = async (event) => {
  const user = String((event.queryStringParameters || {}).user || '').trim().replace(/^@+/, '');
  if (!/^[A-Za-z0-9_]{3,20}$/.test(user)) return out(400, { error: 'name' });
  try {
    const r1 = await fetch('https://users.roblox.com/v1/usernames/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ usernames: [user], excludeBannedUsers: true })
    });
    if (!r1.ok) return out(502, { error: 'users' });
    const u = ((await r1.json()).data || [])[0];
    if (!u) return out(404, { error: 'notfound' });

    const r2 = await fetch(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${u.id}&size=150x150&format=Png&isCircular=false`);
    if (!r2.ok) return out(502, { error: 'thumb' });
    const t = ((await r2.json()).data || [])[0];
    if (!t || t.state !== 'Completed' || !t.imageUrl) return out(404, { error: 'nophoto' });

    const r3 = await fetch(t.imageUrl);
    if (!r3.ok) return out(502, { error: 'img' });
    const buf = Buffer.from(await r3.arrayBuffer());
    return out(200, { name: u.name, image: 'data:image/png;base64,' + buf.toString('base64') });
  } catch (e) {
    return out(502, { error: 'network' });
  }
};
