// Stockage partagé de l'intranet (Netlify Functions v2 + Netlify Blobs)
// Routes attendues par index.html :
//   GET    /api/ver                 -> versions des collections { collection: version }
//   GET    /api/col/<collection>    -> [{ id, data }, ...]
//   GET    /api/doc/<col>/<id>      -> document (404 s'il n'existe pas)
//   PUT    /api/doc/<col>/<id>      -> remplace le document
//   PATCH  /api/doc/<col>/<id>      -> fusionne des champs (404 s'il n'existe pas)
//   DELETE /api/doc/<col>/<id>      -> supprime le document
//   POST   /api/photo               -> { data: "data:image/...;base64,..." } -> { url }
//   GET    /api/photo/<id>          -> l'image
import { getStore } from "@netlify/blobs";

const COL = /^[a-z0-9_-]{1,40}$/;
const ID = /^[A-Za-z0-9._@+:~%-]{1,120}$/;
const MAX_BODY = 1_000_000;      // 1 Mo par document
const MAX_PHOTO = 900_000;       // taille max (texte base64) d'une photo
const MAX_LIST = 600;            // fiches renvoyées par rubrique (les plus récentes)

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

export default async (req) => {
  const store = getStore({ name: "intranet", consistency: "strong" });
  const url = new URL(req.url);
  let parts;
  try {
    parts = url.pathname
      .replace(/^\/(?:\.netlify\/functions\/)?api\/?/, "")
      .split("/").filter(Boolean).map(decodeURIComponent);
  } catch { return json({ error: "bad_path" }, 400); }

  const method = req.method.toUpperCase();
  const [kind, col, id] = parts;

  const readVer = async () => (await store.get("_ver", { type: "json" })) || {};
  const bump = async (c) => { const v = await readVer(); v[c] = Date.now(); await store.setJSON("_ver", v); };

  try {
    /* ---- versions ---- */
    if (kind === "ver" && method === "GET") return json(await readVer());

    /* ---- liste d'une collection ---- */
    if (kind === "col" && method === "GET") {
      if (!COL.test(col || "")) return json({ error: "bad_collection" }, 400);
      const prefix = `doc/${col}/`;
      const { blobs } = await store.list({ prefix });
      const keys = blobs.map((b) => b.key).sort().slice(0, MAX_LIST);
      const docs = await Promise.all(keys.map(async (key) => ({
        id: key.slice(prefix.length),
        data: await store.get(key, { type: "json" }),
      })));
      return json(docs.filter((d) => d.data && typeof d.data === "object"));
    }

    /* ---- un document ---- */
    if (kind === "doc") {
      if (!COL.test(col || "") || !ID.test(id || "")) return json({ error: "bad_path" }, 400);
      const key = `doc/${col}/${id}`;

      if (method === "GET") {
        const d = await store.get(key, { type: "json" });
        return d ? json(d) : json({ error: "not_found" }, 404);
      }
      if (method === "DELETE") {
        await store.delete(key); await bump(col);
        return json({ ok: true });
      }
      if (method === "PUT" || method === "PATCH") {
        const text = await req.text();
        if (text.length > MAX_BODY) return json({ error: "too_large" }, 413);
        let body;
        try { body = JSON.parse(text); } catch { return json({ error: "bad_json" }, 400); }
        if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "bad_body" }, 400);
        if (method === "PATCH") {
          const cur = await store.get(key, { type: "json" });
          if (!cur) return json({ error: "not_found" }, 404);
          body = { ...cur, ...body };
        }
        await store.setJSON(key, body); await bump(col);
        return json({ ok: true });
      }
    }

    /* ---- photos ---- */
    if (kind === "photo" && method === "POST") {
      const text = await req.text();
      if (text.length > MAX_PHOTO * 1.4) return json({ error: "too_large" }, 413);
      let body; try { body = JSON.parse(text); } catch { return json({ error: "bad_json" }, 400); }
      const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(body && body.data || ""));
      if (!m || m[2].length > MAX_PHOTO) return json({ error: "bad_image" }, 400);
      const buf = Buffer.from(m[2], "base64");
      const pid = crypto.randomUUID();
      await store.set(`photo/${pid}`, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), { metadata: { type: m[1] } });
      return json({ url: `/api/photo/${pid}` });
    }
    if (kind === "photo" && method === "GET") {
      if (!/^[0-9a-f-]{36}$/.test(col || "")) return json({ error: "bad_path" }, 400);
      const r = await store.getWithMetadata(`photo/${col}`, { type: "arrayBuffer" });
      if (!r) return json({ error: "not_found" }, 404);
      return new Response(r.data, { headers: {
        "content-type": (r.metadata && r.metadata.type) || "image/jpeg",
        "cache-control": "public, max-age=31536000, immutable",
      } });
    }

    return json({ error: "not_found" }, 404);
  } catch (e) {
    console.error("api error", e);
    return json({ error: "server" }, 500);
  }
};

export const config = { path: ["/api", "/api/*"] };
