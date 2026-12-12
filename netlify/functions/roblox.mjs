// Récupère le pseudo officiel et la photo d'un joueur Roblox : /.netlify/functions/roblox?user=Pseudo
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

const HOSTS = ["roblox.com", "roproxy.com"];

async function lookup(host, user) {
  const r1 = await fetch(`https://users.${host}/v1/usernames/users`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ usernames: [user], excludeBannedUsers: true }),
  });
  if (!r1.ok) throw new Error("users " + r1.status);
  const u = ((await r1.json()).data || [])[0];
  if (!u) return { error: "notfound" };
  const r2 = await fetch(`https://thumbnails.${host}/v1/users/avatar-headshot?userIds=${u.id}&size=150x150&format=Png&isCircular=false`);
  if (!r2.ok) throw new Error("thumb " + r2.status);
  const t = ((await r2.json()).data || [])[0];
  if (!t || t.state !== "Completed" || !t.imageUrl) return { error: "nophoto" };
  return { name: u.name, image: t.imageUrl };
}

export default async (req) => {
  const user = String(new URL(req.url).searchParams.get("user") || "").trim().replace(/^@+/, "");
  if (!/^[A-Za-z0-9_]{3,20}$/.test(user)) return json({ error: "name" }, 400);
  for (const host of HOSTS) {
    try {
      const res = await lookup(host, user);
      if (res.error) return json(res, 404);
      return json(res);
    } catch { /* on essaie l'hôte suivant */ }
  }
  return json({ error: "net" }, 502);
};
