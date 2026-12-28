// Selección Fotográfica en línea · lo que en local hace servidor.py, aquí lo hace la página misma.
// La interfaz es la misma que la local y pide lo mismo (datos.json, api/indice, api/vista, miniaturas/…).
// Este archivo contesta esas peticiones sin servidor:
//   · fotos, páginas y datos salen de paquetes cifrados del sitio (se pide sólo el pedazo de cada pieza)
//     y se descifran aquí con la llave del PIN;
//   · las decisiones se leen y guardan en la base de LA PIZARRA con funciones que revisan el PIN.
// Va dentro de la página (no como service worker) para que funcione también en los navegadores de las apps
// (Instagram, Facebook, Outlook en el teléfono), que no permiten service workers.
// compartir.py llena https://wrezcukptrtmnhnlxmao.supabase.co y sb_publishable_XTkkarWw-P3Ls31g5ZDTOA_ZghkWshN (la llave pública de LA PIZARRA, hecha para vivir en el navegador).
(function () {
  const NUBE = { url: 'https://wrezcukptrtmnhnlxmao.supabase.co', llave: 'sb_publishable_XTkkarWw-P3Ls31g5ZDTOA_ZghkWshN' };
  const BASE = new URL('./', location.href).pathname;
  const f0 = window.fetch.bind(window);
  let MAN = null, LLAVE = null, COD = null, QUIEN = null;
  const listos = new Map();                       // url → objectURL ya descifrada (para <img>)
  let cache = null; try { caches.open('informe-v1').then(c => cache = c, () => {}); } catch (e) {}

  async function manifiesto(nuevo) {
    if (!MAN || nuevo) MAN = await (await f0('manifiesto.json?t=' + Date.now(), { cache: 'no-store' })).json();
    return MAN;
  }
  // una pieza: su pedazo del paquete → descifrada (guardada por su huella para la próxima visita)
  async function pieza(clave, intento) {
    if (!LLAVE) throw new Error('Falta el PIN');
    const m = await manifiesto(), e = m.e[clave];
    if (!e) return null;
    const [pak, off, len, h] = e, ck = BASE + '_c/' + h;
    if (cache) { const hit = await cache.match(ck); if (hit) return hit.arrayBuffer(); }
    const r = await f0(m.p[pak], { headers: { Range: `bytes=${off}-${off + len - 1}` } });
    if (!r.ok) { if (!intento) { await manifiesto(true); return pieza(clave, 1); } throw new Error('No se pudo bajar ' + clave); }
    let b = new Uint8Array(await r.arrayBuffer());
    if (r.status === 200) b = b.subarray(off, off + len);         // si el servidor ignoró el pedazo y mandó todo
    const plano = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, LLAVE, b.subarray(12));
    if (cache) cache.put(ck, new Response(plano)).catch(() => {});
    return plano;
  }
  async function rpc(f, cuerpo) {
    const r = await f0(`${NUBE.url}/rest/v1/rpc/${f}`, {
      method: 'POST', cache: 'no-store',
      headers: { apikey: NUBE.llave, Authorization: 'Bearer ' + NUBE.llave, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ p_codigo: COD }, cuerpo))
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && !(j && j.error)) return j;
    const msg = (j && (j.error || j.message)) || ('error ' + r.status);
    return { error: /pin/i.test(msg) ? 'El PIN cambió: vuelve a entrar.' : /intentos/.test(msg) ? 'Demasiados intentos: espera unos minutos.' : 'No se pudo guardar: ' + msg };
  }
  const json = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
  const bin = (b, tipo) => b ? new Response(b, { headers: { 'Content-Type': tipo } }) : new Response('', { status: 404 });

  // qué pieza corresponde a cada dirección que pide la interfaz
  function clave(url) {
    const u = new URL(url, location.href);
    if (u.origin !== location.origin || !u.pathname.startsWith(BASE)) return null;
    const p = decodeURIComponent(u.pathname.slice(BASE.length)); let m;
    if (p === 'datos.json') return ['datos', 'application/json'];
    if (p === 'api/indice') return ['indice', 'application/json'];
    if (p === 'paginas_sobre/lista.json') return ['sobre', 'application/json'];
    if (p === 'api/vista') return ['v/' + u.searchParams.get('ruta'), 'image/jpeg'];
    if ((m = p.match(/^miniaturas\/([0-9a-f]{16})\.jpg$/))) return ['m/' + m[1], 'image/jpeg'];
    if ((m = p.match(/^paginas\/(\d+)\.jpg$/))) return ['p/' + m[1], 'image/jpeg'];
    if ((m = p.match(/^paginas_mini\/(\d+)\.jpg$/))) return ['pm/' + m[1], 'image/jpeg'];
    if ((m = p.match(/^paginas_sobre\/(\d+)\.png$/))) return ['ps/' + m[1], 'image/png'];
    if ((m = p.match(/^tapas\/(portada|contraportada)\.jpg$/))) return ['t/' + m[1], 'image/jpeg'];
    return null;
  }
  window.fetch = async function (url, init) {
    const s = typeof url === 'string' ? url : url.url, u = new URL(s, location.href), p = u.pathname.slice(BASE.length);
    if (u.origin === location.origin && u.pathname.startsWith(BASE)) {
      if (p === 'api/decisiones') { const d = await rpc('informe_fotos_leer', {}); if (d.error && window.aviso) aviso(d.error); return json(d.error ? {} : d); }
      if (p === 'api/historial') return json(await rpc('informe_fotos_historial', { p_id: u.searchParams.get('id') }));
      if (p === 'api/decision' && init && init.method === 'POST')
        return json(await rpc('informe_fotos_guardar', { p_quien: QUIEN, p_id: JSON.parse(init.body).id, p_datos: JSON.parse(init.body) }));
      if (p === 'api/abrir') return json({ ok: false });
    }
    const k = clave(s);
    return k ? bin(await pieza(k[0]), k[1]) : f0(url, init);
  };

  // <img>: la dirección cifrada se cambia por la foto ya descifrada, sin que el navegador intente la original
  const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  async function urlDe(s) {
    const abs = new URL(s, location.href).href;
    if (listos.has(abs)) return listos.get(abs);
    const k = clave(abs), b = await pieza(k[0]);
    const o = b ? URL.createObjectURL(new Blob([b], { type: k[1] })) : 'data:,';
    listos.set(abs, o); return o;
  }
  function pon(img, s) {
    img.dataset.cif = s;
    urlDe(s).then(o => { if (img.dataset.cif === s) desc.set.call(img, o); }, () => {});
  }
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: true, enumerable: desc.enumerable, get: desc.get,
    set(v) { if (clave(String(v))) { this.removeAttribute('src'); pon(this, String(v)); } else { delete this.dataset.cif; desc.set.call(this, v); } }
  });
  const ih = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  const RE = /(<img\b[^>]*?)\ssrc="((?:paginas|paginas_mini|paginas_sobre|miniaturas|tapas)\/[^"]+|api\/vista\?[^"]+)"/g;
  Object.defineProperty(Element.prototype, 'innerHTML', {
    configurable: true, enumerable: ih.enumerable, get: ih.get,
    set(v) {
      if (typeof v !== 'string' || !v.includes('<img')) return ih.set.call(this, v);
      ih.set.call(this, v.replace(RE, (t, a, s) => `${a} data-pon="${s}"`));
      this.querySelectorAll('img[data-pon]').forEach(im => { const s = im.getAttribute('data-pon').replace(/&amp;/g, '&'); im.removeAttribute('data-pon'); pon(im, s); });
    }
  });

  window.ENLINEA = {
    async llave(pin) {
      const m = await manifiesto(true), d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)), b = d(m.prueba);
      const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
      const k = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: d(m.sal), iterations: m.vueltas, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      try { await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, k, b.subarray(12)); return k; } catch (e) { return null; }
    },
    entra(k, pin, quien) { LLAVE = k; COD = pin; QUIEN = quien; }
  };
})();
