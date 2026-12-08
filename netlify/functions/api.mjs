// API de stockage du site (Netlify Functions + Netlify Blobs)
import { getStore } from "@netlify/blobs";

export const config = { path: "/api/*" };

const COLS = new Set(["accounts", "reports", "fines", "gav", "wanted", "vehicles", "notes", "calendar"]);
const ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
const MAX_DOC = 900000;
const MAX_PHOTO = 450000;
const LIST_LIMIT = 500;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const bad = (status, msg) => json({ error: msg }, status);

export default async (req) => {
  const store = getStore({ name: "police-rp", consistency: "strong" });
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const method = req.method;
  const bump = (col) => store.set("ver/" + col, String(Date.now()) + Math.random().toString(36).slice(2, 6));

  try {
    if (parts[0] === "ver" && method === "GET") {
      const out = {};
      await Promise.all([...COLS].map(async (c) => { out[c] = (await store.get("ver/" + c)) || "0"; }));
      return json(out);
    }

    if (parts[0] === "col" && method === "GET") {
      const col = parts[1];
      if (!COLS.has(col)) return bad(404, "collection inconnue");
      const { blobs } = await store.list({ prefix: col + "/" });
      const keys = blobs.map((b) => b.key).sort().slice(0, LIST_LIMIT);
      const docs = await Promise.all(keys.map(async (k) => ({ id: k.slice(col.length + 1), data: await store.get(k, { type: "json" }) })));
      return json(docs.filter((d) => d.data));
    }

    if (parts[0] === "doc") {
      const [, col, id] = parts;
      if (!COLS.has(col) || !ID_RE.test(id || "")) return bad(404, "introuvable");
      const key = col + "/" + id;

      if (method === "GET") {
        const d = await store.get(key, { type: "json" });
        return d ? json(d) : bad(404, "introuvable");
      }
      if (method === "PUT" || method === "PATCH") {
        const text = await req.text();
        if (text.length > MAX_DOC) return bad(413, "fiche trop volumineuse");
        let body; try { body = JSON.parse(text); } catch { return bad(400, "JSON invalide"); }
        if (!body || typeof body !== "object" || Array.isArray(body)) return bad(400, "objet attendu");
        if (method === "PATCH") {
          const cur = await store.get(key, { type: "json" });
          if (!cur) return bad(404, "introuvable");
          body = { ...cur, ...body };
        }
        await store.setJSON(key, body);
        await bump(col);
        return json({ ok: true });
      }
      if (method === "DELETE") {
        await store.delete(key);
        await bump(col);
        return json({ ok: true });
      }
    }

    if (parts[0] === "photo" && method === "POST") {
      const { data } = await req.json();
      if (typeof data !== "string" || data.length > MAX_PHOTO) return bad(413, "photo trop lourde");
      const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(data);
      if (!m) return bad(400, "format d'image non accepté");
      const bin = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
      const id = crypto.randomUUID();
      await store.set("photo/" + id, bin.buffer);
      return json({ url: "/api/photo/" + id });
    }

    if (parts[0] === "photo" && method === "GET" && parts[1]) {
      if (!/^[0-9a-f-]{36}$/.test(parts[1])) return bad(404, "introuvable");
      const buf = await store.get("photo/" + parts[1], { type: "arrayBuffer" });
      if (!buf) return bad(404, "introuvable");
      return new Response(buf, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable" } });
    }

    return bad(404, "route inconnue");
  } catch (e) {
    console.error(e);
    return bad(500, "erreur serveur");
  }
};
