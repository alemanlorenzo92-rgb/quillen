'use strict';
const KEY = 'distrilab-proto-v1';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nf2 = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
const usd = (n) => 'US$ ' + nf2.format(n);
const ars = (n) => '$ ' + nf0.format(Math.round(n));
const r2 = (n) => Math.round(n * 100) / 100;
const nowIso = () => new Date().toISOString();
const fdate = (iso, time = true) => { const d = new Date(iso); return d.toLocaleDateString('es-AR') + (time ? ' ' + d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : ''); };
const daysAgo = (n, h = 10) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, 15, 0, 0); return d.toISOString(); };
const uid = () => Math.random().toString(36).slice(2, 10);

const STOCK = { ok: 'Disponible', confirm: 'A confirmar', out: 'Sin stock' };
const COM = ['Recibido', 'En revisión', 'Documentación pendiente', 'Confirmado', 'Cancelado'];
const PAY = ['Sin facturar', 'Pendiente de pago', 'Pagado'];
const LOG = ['Sin preparar', 'En preparación', 'Despachado'];
const ITEM = ['OK', 'A confirmar', 'Faltante', 'Requiere habilitación', 'Habilitación aprobada', 'Habilitación rechazada'];
const BILLABLE = ['OK', 'Habilitación aprobada'];
const CLIENT_STEPS = ['Recibido', 'En revisión', 'Confirmado', 'Pendiente de pago', 'Pagado', 'En preparación', 'Despachado'];
const MAIN_CATS = ['MATERIAL DE VIDRIO', 'MATERIAL PLÁSTICO', 'QUÍMICA', 'MEDIOS DE CULTIVO'];
const DEMO_EMAIL = 'compras@hospitalrio4.gob.ar';

let S;
let F = { cat: null, sub: null, special: null, q: '', hl: null };
let submitting = false;
let shipQuote = null;

/* ---------- datos ---------- */
function prod(id) {
  const base = CATALOG.find((p) => p.id === String(id));
  if (!base) return null;
  return Object.assign({}, base, (S && S.prodOv[id]) || {});
}
function snapLine(pid, vid, qty) {
  const p = prod(pid); const v = p.variants.find((x) => x.id === vid) || p.variants[0];
  return { pid: p.id, vid: v.id, name: p.name, sku: v.sku || p.sku, label: v.label, img: p.img, qty, qtyOk: qty, usd: v.usd, iva: p.iva, controlled: p.controlled, stock: p.stock, lead: p.lead,
    status: p.controlled ? 'Requiere habilitación' : p.stock === 'confirm' ? 'A confirmar' : p.stock === 'out' ? 'Faltante' : 'OK' };
}
function totals(lines, useOk = false, filter = null) {
  const by = {}; let net = 0;
  lines.forEach((l) => {
    if (filter && !filter(l)) return;
    const q = useOk ? l.qtyOk : l.qty; const n = r2(l.usd * q);
    net += n; by[l.iva] = (by[l.iva] || 0) + n;
  });
  const ivaBy = {}; let iva = 0;
  Object.keys(by).forEach((k) => { ivaBy[k] = r2(by[k] * k / 100); iva += ivaBy[k]; });
  return { net: r2(net), netBy: by, ivaBy, iva: r2(iva), total: r2(net + iva) };
}
const volMin = () => Number(S.cfg.volMin || 600);
const volPct = () => Number(S.cfg.volPct || 10);
const volPrice = (u) => r2(u * (1 - volPct() / 100));
const rawCart = () => S.cart.map((c) => snapLine(c.pid, c.vid, c.qty));
const rawNet = () => rawCart().reduce((a, l) => a + l.usd * l.qty, 0);
const cartLines = () => { const ls = rawCart(); const net = ls.reduce((a, l) => a + l.usd * l.qty, 0); if (net >= volMin()) ls.forEach((l) => { l.list = l.usd; l.usd = volPrice(l.usd); l.vol = true; }); return ls; };
const WA = '5493584867666';
const waLink = (t) => `https://wa.me/${WA}?text=${encodeURIComponent(t)}`;
const inCart = (pid) => S.cart.filter((c) => String(c.pid) === String(pid)).reduce((a, c) => a + c.qty, 0);
const freeMin = () => Number(S.cfg.freeShipUsd);

function mkBuyer(o) {
  return Object.assign({ name: '', email: '', phone: '', type: 'empresa', org: '', expediente: '', billOther: false, billName: '', billCuit: '', cuit: '', company: '', ivaCond: 'Responsable inscripto', fiscalAddr: '', sameAddr: true, shipAddr: '', shipCity: '', shipProv: 'Córdoba', cp: '', receiver: '', hours: '' }, o);
}
const hospital = mkBuyer({ name: 'Mariela Sosa', email: DEMO_EMAIL, phone: '+54 9 358 412-3344', type: 'publico', org: 'Hospital Regional San Antonio de Padua', expediente: 'Exp. 0425-118/26', billOther: true, billName: 'Ministerio de Salud de la Provincia de Córdoba', billCuit: '30-99925343-8', cuit: '27-28444555-1', company: 'Hospital Regional San Antonio de Padua', ivaCond: 'Exento', fiscalAddr: 'Av. Rosario de Santa Fe 650, Córdoba', sameAddr: false, shipAddr: 'Guardias Nacionales 1027 - Laboratorio central', shipCity: 'Río Cuarto', shipProv: 'Córdoba', cp: '5800', receiver: 'Bioq. Laura Ferreyra', hours: 'Lun a vie 8 a 13 h' });
const bioc = mkBuyer({ name: 'Diego Paredes', email: 'compras@biocordoba.com.ar', phone: '+54 9 351 600-1122', type: 'empresa', cuit: '30-71655432-9', company: 'Laboratorio Biocórdoba SRL', ivaCond: 'Responsable inscripto', fiscalAddr: 'Bv. San Juan 1450, Córdoba', sameAddr: true, cp: '5000', shipCity: 'Córdoba' });

function findP(txt) { return CATALOG.find((p) => p.name.includes(txt)); }
function seedLine(txt, qty, vIdx = 0) { const p = findP(txt); return snapLine(p.id, p.variants[Math.min(vIdx, p.variants.length - 1)].id, qty); }
function newOrder(num, date, buyer, lines, extra = {}) {
  return Object.assign({ num, date, token: uid(), buyer, lines, note: '', rate: { value: 1462.5, date, source: 'Banco Nación · billete vendedor' },
    ship: { mode: 'transporte', label: 'Transporte habitual', costArs: null, status: 'A confirmar' }, com: 'Recibido', pay: 'Sin facturar', log: 'Sin preparar',
    confirmed: null, invoice: null, tracking: '', history: [{ date, who: 'Cliente', text: 'Pedido enviado desde la web', visible: true }] }, extra);
}
function defaults() {
  const o1 = newOrder('DL-001044', daysAgo(9), hospital, [seedLine('Tips amarillos sin corona', 20), seedLine('Microtubos tipo Eppendorf de 1,5ml', 10), seedLine('Placas de Petri', 2)], { com: 'Confirmado', pay: 'Pagado', log: 'Despachado', tracking: 'Andreani 360000812345', invoice: { number: 'B-0003-00000871', method: 'Transferencia', date: daysAgo(8) }, ship: { mode: 'andreani', label: 'Andreani a domicilio', costArs: 0, status: 'Bonificado' } });
  o1.confirmed = { rate: 1460, shipArs: 0, date: daysAgo(8) };
  o1.history.push({ date: daysAgo(8, 12), who: 'Agustín', text: 'Pedido confirmado. Factura B-0003-00000871 enviada.', visible: true }, { date: daysAgo(7, 9), who: 'Agustín', text: 'Pago por transferencia registrado.', visible: true }, { date: daysAgo(6, 16), who: 'Depósito', text: 'Despachado por Andreani. Seguimiento 360000812345.', visible: true });
  const o2 = newOrder('DL-001045', daysAgo(2), bioc, [seedLine('Acetonitrilo HPLC', 4), seedLine('Agua HPLC', 6), seedLine('Fenolftaleina', 2)], { com: 'Confirmado', pay: 'Pendiente de pago', invoice: { number: 'A-0003-00001234', method: 'Mercado Pago', link: 'https://mpago.la/demo-1234', date: daysAgo(1) } });
  o2.lines[0].status = 'Habilitación aprobada'; o2.confirmed = { rate: 1471, shipArs: 18500, date: daysAgo(1) };
  o2.ship = { mode: 'transporte', label: 'Transporte habitual: Vía Cargo', costArs: 18500, status: 'Confirmado' };
  o2.history.push({ date: daysAgo(1, 11), who: 'Agustín', text: 'Habilitación SEDRONAR verificada. Factura A-0003-00001234 y link de Mercado Pago enviados.', visible: true });
  const o3 = newOrder('DL-001046', daysAgo(0, 9), hospital, [seedLine('Tips azules con corona', 12), seedLine('Ácido Clorhídrico', 3), seedLine('Pipetas de transferencia (Pasteur), graduada ESTERIL', 2), seedLine('Botella cultivo celular', 1)], { com: 'Documentación pendiente' });
  o3.lines[3].status = 'A confirmar';
  o3.history.push({ date: daysAgo(0, 10), who: 'Agustín', text: 'Para el Ácido Clorhídrico necesitamos la constancia de inscripción en SEDRONAR/RENPRE. Podés subirla desde Mi cuenta → Documentación.', visible: true });
  return {
    cart: [], cartNote: '', cartToken: uid(), user: null,
    users: [{ email: DEMO_EMAIL, pass: 'demo', profile: hospital }, { email: bioc.email, pass: 'demo', profile: bioc }],
    orders: [o3, o2, o1],
    quotes: [{ num: 'CV-0212', date: daysAgo(1, 15), pid: findP('Tips amarillos sin corona').id, vid: findP('Tips amarillos sin corona').variants[0].id, qty: 200, note: 'Compra anual para 3 laboratorios. ¿Precio especial?', contact: 'compras@biocordoba.com.ar', status: 'Pendiente', reply: null }],
    docs: [{ email: DEMO_EMAIL, type: 'Constancia de CUIT', name: 'constancia-cuit-hospital.pdf', status: 'Aprobada', date: daysAgo(30) }],
    notif: [{ key: 'DL-001046:recibido:email', order: 'DL-001046', ch: 'Correo', to: DEMO_EMAIL, text: 'Recibimos tu pedido DL-001046. Lo estamos revisando.', date: daysAgo(0, 9), status: 'Enviado' }, { key: 'DL-001046:recibido:wa', order: 'DL-001046', ch: 'WhatsApp', to: hospital.phone, text: 'Distrilab: recibimos tu pedido DL-001046. Te avisamos cuando esté confirmado.', date: daysAgo(0, 9), status: 'Enviado' }],
    prodOv: {}, seq: { order: 1047, quote: 213, budget: 88 },
    cfg: { rate: 1475, rateDate: daysAgo(0, 9), rateSource: 'Banco Nación · billete vendedor', rateMode: 'Automática', simFail: false, freeShipUsd: 300, rateLog: [{ date: daysAgo(0, 9), value: 1475, source: 'Banco Nación (automática)' }, { date: daysAgo(1, 9), value: 1471, source: 'Banco Nación (automática)' }, { date: daysAgo(2, 9), value: 1462.5, source: 'Banco Nación (automática)' }] },
  };
}
function load() { try { S = JSON.parse(localStorage.getItem(KEY)); } catch (e) { S = null; } if (!S || !S.cfg) S = defaults(); }
function save() { localStorage.setItem(KEY, JSON.stringify(S)); }
function me() { return S.users.find((u) => u.email === S.user); }
function notify(key, order, ch, to, text) {
  if (S.notif.some((n) => n.key === key)) return false;
  S.notif.unshift({ key, order, ch, to, text, date: nowIso(), status: 'Enviado' }); return true;
}
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('show'), 2600); }

/* ---------- header ---------- */
function renderCats() {
  const n = (c) => CATALOG.filter((p) => p.cat === c).length;
  const chips = [`<button class="chip ${!F.cat && !F.special && !F.q ? 'on' : ''}" onclick="A.filter(null)">Todo (${CATALOG.length})</button>`,
    `<button class="chip ${F.special === 'new' ? 'on' : ''}" onclick="A.filter('new')">Novedades</button>`,
    `<button class="chip offer ${F.special === 'offer' ? 'on' : ''}" onclick="A.filter('offer')">Ofertas</button>`]
    .concat(MAIN_CATS.map((c) => `<button class="chip ${F.cat === c ? 'on' : ''}" onclick="A.filter('cat','${c}')">${cap(c)} (${n(c)})</button>`));
  $('#cats').innerHTML = chips.join('');
}
const cap = (s) => s.charAt(0) + s.slice(1).toLowerCase();
function renderHeader() {
  const count = S.cart.reduce((a, c) => a + c.qty, 0);
  $('#cartCount').textContent = count;
  $('#tbFree').textContent = usd(freeMin()) + ' + IVA';
  const r = route()[0];
  $('#vsClient').classList.toggle('on', !['cuenta', 'admin'].includes(r));
  $('#vsAcc').classList.toggle('on', r === 'cuenta');
  $('#vsAdmin').classList.toggle('on', r === 'admin');
  $('#cats').classList.toggle('hidden', r === 'admin');
  $('#waFloat').classList.toggle('hidden', r === 'admin');
  $('#waFloat').href = waLink(waCartText());
  const bar = $('#barra'); const showBar = S.cart.length && (!r || r === 'ok' && false);
  bar.classList.toggle('show', !!showBar); document.body.classList.toggle('hasbar', !!showBar);
  if (showBar) { const t = totals(cartLines()); bar.innerHTML = `<div class="bw"><span><b>Tu presupuesto</b> · ${count} unidad${count > 1 ? 'es' : ''} · <b class="num">${usd(t.net)}</b> + IVA${t.net >= volMin() ? ' · <span class="volok">precio por volumen</span>' : ''}</span><span><button class="btn sm light" onclick="A.openCart()">Ver detalle</button> <button class="btn sm wa" onclick="A.checkout()">Enviar por WhatsApp</button></span></div>`; }
  renderCats();
}

/* ---------- búsqueda ---------- */
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function matches(p, q) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  const hay = norm(p.name + ' ' + p.sku + ' ' + p.sub + ' ' + p.cat + ' ' + p.variants.map((v) => v.label + ' ' + v.sku).join(' '));
  return words.every((w) => hay.includes(w));
}
function setupSearch() {
  const q = $('#q'); const box = $('#sugg'); let act = -1;
  const show = () => {
    const v = q.value.trim(); act = -1;
    if (v.length < 2) { box.classList.remove('open'); return; }
    const res = CATALOG.map((p) => prod(p.id)).filter((p) => matches(p, v)).slice(0, 6);
    box.innerHTML = res.length ? res.map((p) => `<button data-id="${p.id}"><img src="${esc(p.img)}" alt=""><span><span class="small">${esc(p.name)}</span><br><span class="mono">${esc(p.sku)}</span> · <span class="small">${usd(p.variants[0].usd)} + IVA</span></span></button>`).join('') + `<button data-all="1"><span class="small">Ver todos los resultados para “${esc(v)}”</span></button>`
      : `<div class="empty small">Sin resultados. <a href="#" onclick="A.volume(null);return false">Consultanos por este producto</a></div>`;
    box.classList.add('open');
  };
  q.addEventListener('input', show);
  q.addEventListener('focus', show);
  q.addEventListener('keydown', (e) => {
    const items = [...box.querySelectorAll('button')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); act = (act + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items.forEach((b, i) => b.classList.toggle('act', i === act)); }
    if (e.key === 'Enter') { e.preventDefault(); if (act >= 0 && items[act]) items[act].click(); else A.search(q.value); }
    if (e.key === 'Escape') box.classList.remove('open');
  });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    box.classList.remove('open');
    if (b.dataset.all) A.search(q.value); else A.goProduct(b.dataset.id);
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search')) box.classList.remove('open'); });
}

/* ---------- catálogo ---------- */
function availPill(p) { return `<span class="avail ${p.stock}" title="${STOCK[p.stock]}">${STOCK[p.stock]}</span>`; }
function cardPrice(p, v) {
  return `${p.offer ? `<s class="antes num">${usd(r2(v.usd / 0.85))}</s>` : ''}<b class="num">${usd(v.usd)}</b> <span class="small muted">+ IVA ${String(p.iva).replace('.', ',')}%</span>
  <span class="vol num">por volumen ${usd(volPrice(v.usd))}</span><span class="ars num">final ${usd(r2(v.usd * (1 + p.iva / 100)))} con IVA · ≈ ${ars(v.usd * (1 + p.iva / 100) * S.cfg.rate)}</span>`;
}
function card(p) {
  const v = p.variants[0];
  const sel = p.variants.length > 1
    ? `<select id="v-${p.id}" onchange="A.varChange('${p.id}')" aria-label="Presentación">${p.variants.map((x) => `<option value="${x.id}">${esc(x.label)} · ${usd(x.usd)}</option>`).join('')}</select>`
    : `<div class="small muted">Presentación: <b>${esc(v.label)}</b></div>`;
  const tags = [p.new ? '<span class="tag">Nuevo</span>' : '', p.offer ? '<span class="tag off">Oferta</span>' : '', p.controlled ? '<span class="tag ctl">Requiere habilitación</span>' : ''].join('');
  const action = p.stock === 'out'
    ? `<button class="btn block" onclick="A.volume('${p.id}')">Consultar reposición</button>`
    : `<div class="stepper"><button onclick="A.step('q-${p.id}',-1)" aria-label="Menos">−</button><input id="q-${p.id}" type="number" min="1" value="1" aria-label="Cantidad"><button onclick="A.step('q-${p.id}',1)" aria-label="Más">+</button></div><button class="btn green block addb ${inCart(p.id) ? 'inc' : ''}" onclick="A.add('${p.id}')">${inCart(p.id) ? `✓ En tu pedido (${inCart(p.id)})` : 'Agregar'}</button>`;
  return `<article class="card ${F.hl === p.id ? 'hl' : ''}" id="card-${p.id}">
    <div class="im" onclick="A.ficha('${p.id}')"><div class="tags">${tags}</div><img loading="lazy" src="${esc(p.img)}" alt="${esc(p.name)}" onerror="this.onerror=null;this.classList.add('noimg');this.src='logo.png'"></div>
    <div class="bd"><div class="meta"><span class="mono">${esc(p.sku)}</span>${availPill(p)}</div><h3>${esc(p.name)}</h3>
      <div class="lead">Entrega ${esc(p.lead)} · <button class="linkbtn" onclick="A.ficha('${p.id}')">Ver ficha</button></div>
      ${sel}<div class="price" id="pr-${p.id}">${cardPrice(p, v)}</div>
      <div class="qtyrow">${action}</div>
      ${p.stock !== 'out' ? `<button class="linkbtn" onclick="A.volume('${p.id}')">Pedir precio por volumen</button>` : ''}
    </div></article>`;
}
function viewCatalog() {
  let list = CATALOG.map((p) => prod(p.id));
  let title = 'Todos los productos';
  if (F.q) { list = list.filter((p) => matches(p, F.q)); title = `Resultados para “${esc(F.q)}”`; }
  else if (F.special === 'new') { list = list.filter((p) => p.new); title = 'Novedades'; }
  else if (F.special === 'offer') { list = list.filter((p) => p.offer); title = 'Ofertas'; }
  else if (F.cat) { list = list.filter((p) => p.cat === F.cat); title = cap(F.cat); if (F.sub) list = list.filter((p) => p.sub === F.sub); }
  const subs = F.cat && !F.q ? [...new Set(CATALOG.filter((p) => p.cat === F.cat).map((p) => p.sub).filter(Boolean))] : [];
  const showBand = !F.q && !F.cat && !F.special;
  const im = (id) => esc((CATALOG.find((p) => String(p.id) === String(id)) || CATALOG[0]).img);
  const catImg = { 'MATERIAL DE VIDRIO': 2186, 'MATERIAL PLÁSTICO': 190, 'QUÍMICA': 158, 'MEDIOS DE CULTIVO': 142 };
  return `${showBand ? `<section class="hero2"><div class="hx"><span class="eyebrow"><i></i>Precios del día · Dólar BNA $ ${nf2.format(S.cfg.rate)}</span>
      <h1>Insumos de laboratorio, <em>cotizados al instante.</em></h1>
      <p>Elegí productos, descargá el presupuesto en PDF para tu aprobación interna y mandanos el pedido por WhatsApp con un toque. Te confirmamos stock, importe final y envío por ahí.</p>
      <div class="hchips"><span>Precios a la vista</span><span>Presupuesto PDF al instante</span><span>Factura A o B</span><span>Envío sin cargo desde ${usd(freeMin())} + IVA</span><span>Precio por volumen</span><span>Válido 15 días</span></div>
      <div class="hbtns"><button class="btn primary lg" onclick="document.getElementById('catalogo').scrollIntoView({behavior:'smooth'})">Ver productos y precios ↓</button><a class="btn light lg" target="_blank" rel="noopener" href="${waLink('Hola, vengo de la web y quiero hacer una consulta.')}">¿Dudas? WhatsApp</a></div>
      <p class="hsub">¿Revendés o distribuís? <button class="linkbtn" onclick="A.distrib()">Sumate como distribuidor →</button></p>
      <div class="hstats"><div><b>${CATALOG.length}</b><span>productos con precio</span></div><div><b>${usd(freeMin())}</b><span>envío gratis + IVA</span></div><div><b>A o B</b><span>factura para empresas y organismos</span></div></div></div>
    <div class="hvis" aria-hidden="true"><div class="tile t1"><img src="${im(2191)}" alt=""></div><div class="tile t2"><img src="${im(190)}" alt=""></div><div class="tile t3"><img src="${im(158)}" alt=""></div>
      <div class="qcard"><div class="ok"><i>✓</i>Presupuesto listo</div><div class="r"><span>3 productos</span><b>US$ 412,80</b></div><div class="r"><span>IVA incluido</span><span>PDF</span></div></div></div></section>
    <section class="how"><div><span class="k">1</span><p style="margin:0"><b>Elegí y mirá el precio</b><span>USD + IVA y referencia en pesos</span></p></div><div><span class="k">2</span><p style="margin:0"><b>Descargá el presupuesto</b><span>PDF para tu aprobación interna</span></p></div><div><span class="k">3</span><p style="margin:0"><b>Enviá el pedido por WhatsApp</b><span>Te armamos el mensaje con todos los productos</span></p></div><div><span class="k">4</span><p style="margin:0"><b>Confirmamos y despachamos</b><span>Stock, factura, pago y envío por WhatsApp</span></p></div></section>
    <section class="cattiles">${MAIN_CATS.map((c) => `<button class="ctile" onclick="A.filter('cat','${c}')"><b>${cap(c)}</b><span>${CATALOG.filter((p) => p.cat === c).length} productos</span><img src="${im(catImg[c])}" alt=""><span class="arr">→</span></button>`).join('')}</section>` : ''}
    <div class="sechead" id="catalogo"><h2>${title} <span class="muted small">(${list.length})</span></h2>${F.q || F.cat || F.special ? '<button class="btn sm" onclick="A.filter(null)">Ver todo</button>' : ''}</div>
    ${subs.length ? `<div class="subchips"><button class="chip ${!F.sub ? 'on' : ''}" onclick="A.sub(null)">Todas</button>${subs.map((s) => `<button class="chip ${F.sub === s ? 'on' : ''}" onclick="A.sub('${esc(s)}')">${esc(s)}</button>`).join('')}</div>` : ''}
    ${showBand && S.cart.length && !sessionStorage.getItem('recov') ? `<div class="recov"><span><b>Recuperamos tu presupuesto:</b> ${S.cart.length} producto${S.cart.length > 1 ? 's' : ''} que dejaste cargado${S.cart.length > 1 ? 's' : ''}.</span><span><button class="btn sm primary" onclick="A.openCart()">Ver presupuesto</button> <button class="btn sm" onclick="A.restart()">Empezar de cero</button></span></div>` : ''}
    ${list.length ? `<div class="grid">${list.map(card).join('')}</div>${showBand ? homeExtra() : ''}` : `<div class="empty panel"><b style="color:var(--text);font-size:1.05rem">No encontramos ese producto.</b><p>Probá con otra palabra, pedilo por WhatsApp o dejanos la consulta por escrito: te lo cotizamos igual.</p><div class="hbtns" style="justify-content:center"><a class="btn green" target="_blank" rel="noopener" href="${waLink('Hola, busco ' + (F.q || 'un producto') + ' y no lo encontré en la web.')}">Pedilo por WhatsApp</a><button class="btn" onclick="A.volume(null)">Dejar la consulta por escrito</button></div></div>`}`;
}

/* ---------- carrito ---------- */
function shipBar(net) {
  const min = freeMin(); const pct = Math.min(100, net / min * 100);
  return net >= min ? `<div class="ship done"><b>Tenés envío gratis.</b> Superaste ${usd(min)} + IVA.<div class="bar"><i style="width:100%"></i></div></div>`
    : `<div class="ship">Te faltan <b>${usd(min - net)}</b> + IVA para el envío gratis. También podés enviar el pedido abonando el flete.<div class="bar"><i style="width:${pct}%"></i></div></div>`;
}
function totRows(t, rate, opts = {}) {
  const ivaRows = Object.keys(t.ivaBy).sort((a, b) => b - a).map((k) => `<span>IVA ${String(k).replace('.', ',')}% <span class="muted small">s/ ${usd(t.netBy[k])}</span></span><span class="num right">${usd(t.ivaBy[k])}</span>`).join('');
  return `<div class="tot"><span>Subtotal sin IVA</span><span class="num right">${usd(t.net)}</span>${ivaRows}<span class="big">Total</span><span class="big num right">${usd(t.total)}</span><span class="muted">Equivalente estimado</span><span class="muted num right">${ars(t.total * rate)}</span>${opts.ship || ''}</div>`;
}
const ARS_NOTE = 'El importe en pesos es una referencia al dólar Banco Nación vendedor del día. El importe definitivo se confirma al revisar el pedido y se fija en la factura.';
function renderDrawer() {
  const lines = cartLines(); const t = totals(lines);
  const hasCtl = lines.some((l) => l.controlled); const hasConf = lines.some((l) => l.stock === 'confirm');
  $('#drawer').innerHTML = `<div class="dh"><h2>Tu pedido</h2><button class="btn ghost" onclick="A.closeCart()" aria-label="Cerrar">✕</button></div>
  <div class="db">${lines.length ? shipBar(t.net) + volBar(lines) + lines.map((l, i) => `<div class="line"><img src="${esc(l.img)}" alt=""><div><div class="nm">${esc(l.name)}</div><div class="small muted">${esc(l.label)} · <span class="mono">${esc(l.sku)}</span></div>
    <div class="small">${l.vol ? `<s class="muted">${usd(l.list)}</s> ` : ''}${usd(l.usd)} + IVA ${String(l.iva).replace('.', ',')}% ${l.controlled ? '<span class="tag ctl">Habilitación</span>' : ''} ${l.stock === 'confirm' ? '<span class="avail confirm">A confirmar</span>' : ''}</div>
    <div class="ctrls"><div class="stepper"><button onclick="A.cartQty(${i},-1)">−</button><input type="number" min="1" value="${l.qty}" onchange="A.cartSet(${i},this.value)"><button onclick="A.cartQty(${i},1)">+</button></div><button class="linkbtn" onclick="A.cartDel(${i})">Quitar</button></div></div>
    <div class="right num"><b>${usd(l.usd * l.qty)}</b><div class="small muted">+ IVA</div></div></div>`).join('')
    + `<label class="f" style="margin-top:12px">Notas para el pedido<textarea rows="2" placeholder="Ej.: entregar en laboratorio central, número de licitación, marca preferida…" oninput="A.cartNote(this.value)">${esc(S.cartNote)}</textarea></label>`
    : `<div class="empty">Todavía no agregaste productos.<br>Elegí la línea o buscá, poné la cantidad y tocá Agregar: el total se calcula acá.<br><br><button class="btn primary" onclick="A.closeCart()">Ver catálogo</button></div>${benefits()}`}</div>
  ${lines.length ? `<div class="df">${hasCtl ? '<div class="warn">Incluye productos controlados: por WhatsApp te pedimos la habilitación (SEDRONAR/RENPRE). El resto del pedido puede avanzar mientras tanto.</div>' : ''}${hasConf ? '<div class="alert">Hay productos con disponibilidad <b>a confirmar</b>: te avisamos el plazo al revisar el pedido.</div>' : ''}
    ${totRows(t, S.cfg.rate)}<div class="note">${ARS_NOTE}</div>
    <button class="btn block" onclick="A.budget()">Descargar presupuesto (PDF)</button><button class="btn wa block" onclick="A.checkout()">${WA_ICO} Enviar pedido por WhatsApp</button><a class="small" style="text-align:center" target="_blank" rel="noopener" href="${waLink(waCartText())}">¿Dudas o no encontrás algo? Escribinos por WhatsApp</a></div>` : ''}`;
}

/* ---------- documentos ---------- */
function docHTML(d) {
  const t = totals(d.lines, d.useOk);
  const rows = d.lines.filter((l) => !d.useOk || l.qtyOk > 0).map((l) => { const q = d.useOk ? l.qtyOk : l.qty; const n = l.usd * q; return `<tr><td>${esc(l.sku)}</td><td>${esc(l.name)}${l.controlled ? ' *' : ''}</td><td>${esc(l.label)}</td><td class="r">${q}</td><td class="r">${nf2.format(l.usd)}</td><td class="r">${String(l.iva).replace('.', ',')}%</td><td class="r">${nf2.format(n * l.iva / 100)}</td><td class="r">${nf2.format(n * (1 + l.iva / 100))}</td></tr>`; }).join('');
  const b = d.buyer;
  const ivaRows = Object.keys(t.ivaBy).sort((a, b2) => b2 - a).map((k) => `<tr><td>IVA ${String(k).replace('.', ',')}%</td><td class="r">US$ ${nf2.format(t.ivaBy[k])}</td></tr>`).join('');
  return `<div class="dhd"><div><img class="doclogo" src="logo.png" alt="Distrilab"><div style="margin-top:6px">Insumos y reactivos para laboratorio<br>Río Cuarto, Córdoba · infodistrilabinsumos@gmail.com · +54 9 358 486-7666</div></div>
    <div style="text-align:right"><h1>${esc(d.type)}</h1><div><b>N.º ${esc(d.number)}</b></div><div>Fecha: ${fdate(d.date, false)}</div>${d.validity ? `<div>Válido hasta: ${fdate(d.validity, false)}</div>` : ''}</div></div>
    ${b && b.name ? `<div><b>Solicitante:</b> ${esc(b.name)} · ${esc(b.email)} · ${esc(b.phone)}<br>${b.type === 'publico' ? `<b>Institución:</b> ${esc(b.org)} ${b.expediente ? '· ' + esc(b.expediente) : ''}<br>` : ''}<b>Facturar a:</b> ${esc(b.billOther ? b.billName : b.company)} · CUIT ${esc(b.billOther ? b.billCuit : b.cuit)} · ${esc(b.ivaCond)}</div>` : '<div class="muted">Presupuesto sin datos del comprador (generado desde el carrito).</div>'}
    <table><thead><tr><th>Código</th><th>Producto</th><th>Presentación</th><th class="r">Cant.</th><th class="r">Unit. US$ s/IVA</th><th class="r">Alíc.</th><th class="r">IVA US$</th><th class="r">Total US$</th></tr></thead><tbody>${rows}</tbody></table>
    <div style="display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap"><div style="max-width:420px">
      <div><b>Tipo de cambio de referencia:</b> $ ${nf2.format(d.rate.value)} por US$ · ${esc(d.rate.source)} · ${fdate(d.rate.date)}</div>
      ${d.ship ? `<div><b>Entrega:</b> ${esc(d.ship.label)} · ${d.ship.status === 'Bonificado' ? 'Bonificado' : d.ship.costArs != null ? ars(d.ship.costArs) + ' (en pesos, aparte de la mercadería)' : 'Costo a confirmar'}</div>` : ''}
      ${d.lines.some((l) => l.controlled) ? '<div>* Producto controlado: requiere habilitación vigente (SEDRONAR/RENPRE) antes de facturar.</div>' : ''}
      <div style="margin-top:6px;color:#555">${ARS_NOTE} Precios sujetos a disponibilidad. Condiciones de pago: transferencia o Mercado Pago contra factura.</div></div>
      <table style="width:280px"><tr><td>Subtotal sin IVA</td><td class="r">US$ ${nf2.format(t.net)}</td></tr>${ivaRows}<tr><td><b>Total</b></td><td class="r"><b>US$ ${nf2.format(t.total)}</b></td></tr><tr><td>Equivalente estimado</td><td class="r">${ars(t.total * d.rate.value)}</td></tr></table></div>`;
}
function openModal(title, html, printable = true) {
  $('#mTitle').textContent = title; $('#doc').innerHTML = html; $('#doc').className = printable ? 'doc' : '';
  $('#mPrint').classList.toggle('hidden', !printable); $('#modal').classList.add('open');
}

/* ---------- checkout ---------- */
function field(id, label, val, opts = {}) {
  return `<label class="f ${opts.full ? 'full' : ''}">${label}${opts.req ? ' *' : ''}<input type="${opts.type || 'text'}" id="${id}" value="${esc(val)}" ${opts.ph ? `placeholder="${esc(opts.ph)}"` : ''}></label>`;
}
function viewCheckout() {
  const lines = cartLines();
  if (!lines.length) return `<div class="panel empty">Tu carrito está vacío. <a href="#/">Volver al catálogo</a></div>`;
  const u = me(); const b = mkBuyer(Object.assign({}, u ? u.profile : {}, S.draft || {}));
  const t = totals(lines); const free = t.net >= freeMin();
  return `<div class="sechead"><h2>Datos y entrega</h2><a href="#/" class="small">← Seguir comprando</a></div>
  <div class="two"><div>
    <section class="panel"><h2><span class="n">1</span>Tus productos</h2><div class="small muted" style="margin:-8px 0 10px">Buscá por nombre o código para sumar más, o ajustá cantidades desde el carrito.</div>
      <div class="search ckq"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="ck_q" type="search" placeholder="Ej.: tips 200, placas de Petri, 40010010000" oninput="A.ckSearch(this.value)" autocomplete="off"></div><div id="ck_res" class="ckres"></div>
      <div class="small" style="margin-top:10px">${lines.length} producto${lines.length > 1 ? 's' : ''} en tu pedido · <button class="linkbtn" onclick="A.openCart()">Editar cantidades</button> · <a href="#/" class="small">← Volver al catálogo</a></div>
      <label class="f" style="margin-top:14px">¿No lo encontrás? Escribilo acá<textarea id="c_missing" rows="2" placeholder="Ej.: 500 tubos con EDTA, 20 cajas de portaobjetos esmerilados, marca preferida, número de licitación…">${esc(S.draft && S.draft.missing || '')}</textarea></label>
      <div class="small muted" style="margin-top:4px">Si escribís acá, el equipo de ventas lo revisa y te lo cotiza junto con el pedido.</div></section>
    <section class="panel"><h2><span class="n">2</span>Cuenta</h2>${u ? `<div>Comprás como <b>${esc(u.profile.name)}</b> (${esc(u.email)}). Usamos tus datos guardados. <button class="linkbtn" onclick="A.logout()">Cambiar de cuenta</button></div>`
      : `<div class="small" style="margin-bottom:8px">¿Ya compraste? <a href="#/cuenta" onclick="sessionStorage.setItem('next','checkout')">Ingresá</a> y completamos todo con tus datos. Si no, cargalos una vez:</div><label class="chk"><input type="checkbox" id="mkAcc" checked onchange="document.getElementById('pwRow').classList.toggle('hidden',!this.checked)"> Crear mi cuenta para guardar estos datos y seguir mis pedidos</label><div id="pwRow" style="margin-top:8px;max-width:300px">${field('c_pass', 'Contraseña', '', { type: 'password' })}</div>`}</section>
    <section class="panel"><h2><span class="n">3</span>Quién hace el pedido</h2><div class="fg">${field('c_name', 'Nombre y apellido', b.name, { req: 1 })}${field('c_email', 'Correo', b.email, { req: 1, type: 'email' })}${field('c_phone', 'Teléfono / WhatsApp', b.phone, { req: 1, type: 'tel', ph: '+54 9 358 …' })}</div></section>
    <section class="panel"><h2><span class="n">4</span>Facturación</h2>
      <div class="opts" style="grid-template-columns:1fr 1fr;margin-bottom:10px"><label class="opt"><input type="radio" name="c_type" value="empresa" ${b.type !== 'publico' ? 'checked' : ''} onchange="A.ckType()"><span><b>Empresa o particular</b><br><span class="small muted">Laboratorio, clínica, industria</span></span></label><label class="opt"><input type="radio" name="c_type" value="publico" ${b.type === 'publico' ? 'checked' : ''} onchange="A.ckType()"><span><b>Institución u organismo público</b><br><span class="small muted">Hospital, universidad, municipio</span></span></label></div>
      <div class="fg" id="pubRow">${field('c_org', 'Institución / organismo', b.org, { req: 1 })}${field('c_exp', 'Expediente, orden de compra o licitación', b.expediente, { ph: 'Opcional' })}</div>
      <div class="fg" style="margin-top:10px">${field('c_company', 'Razón social del solicitante', b.company, { req: 1, ph: 'Como figura en tu constancia de ARCA' })}<label class="f">Tipo de institución *<select id="c_inst">${['Laboratorio', 'Hospital', 'Clínica o sanatorio', 'Municipio u organismo público', 'Obra social', 'Universidad o instituto', 'Industria', 'Particular', 'Otro'].map((x) => `<option ${b.inst === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label class="f"><span id="cuitLbl">CUIT *</span><input type="text" id="c_cuit" value="${esc(b.cuit)}" placeholder="30-12345678-9" oninput="A.cuit(this.value)"><span class="small muted" id="cuitMsg" style="font-weight:500">Para facturarte (A o B, según tu condición frente al IVA).</span></label>
        <label class="f">Condición frente al IVA *<select id="c_ivacond" onchange="A.ivaCond()">${['Responsable inscripto', 'Monotributista', 'Exento', 'Consumidor final'].map((x) => `<option ${b.ivaCond === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>${field('c_fiscal', 'Domicilio fiscal', b.fiscalAddr, { req: 1 })}
        <div class="full"><button type="button" class="chip" id="noCuit" onclick="A.noCuit()">No tengo CUIT</button></div><div class="full hidden alert" id="noCuitMsg"><b>Compra como particular:</b> te facturamos B a consumidor final con tu DNI. Cargá el DNI en el campo de arriba.</div>
        <div class="full"><button type="button" class="linkbtn" onclick="document.getElementById('extraRow').classList.toggle('hidden');this.remove()">+ Agregar email de facturación u orden de compra</button></div>
        <div class="fg full ${b.billEmail || b.oc ? '' : 'hidden'}" id="extraRow">${field('c_billEmail', 'Email de facturación (opcional)', b.billEmail || '', { type: 'email' })}${field('c_oc', 'Orden de compra (opcional)', b.oc || '')}</div>
        <label class="chk full"><input type="checkbox" id="c_billOther" ${b.billOther ? 'checked' : ''} onchange="A.ckType()"> La factura sale a nombre de otra entidad (por ejemplo, el ministerio o la fundación que paga)</label></div>
      <div class="fg" id="billRow" style="margin-top:10px">${field('c_billName', 'Razón social a facturar', b.billName, { req: 1 })}${field('c_billCuit', 'CUIT a facturar', b.billCuit, { req: 1 })}</div></section>
    <section class="panel"><h2><span class="n">5</span>Entrega</h2>
      <label class="chk" style="margin-bottom:10px"><input type="checkbox" id="c_same" ${b.sameAddr ? 'checked' : ''} onchange="A.ckType()"> Entregar en el domicilio fiscal</label>
      <div class="fg" id="shipRow">${field('c_shipAddr', 'Dirección de entrega', b.shipAddr, { req: 1, full: 1 })}${field('c_shipCity', 'Localidad', b.shipCity, { req: 1 })}${field('c_shipProv', 'Provincia', b.shipProv, { req: 1 })}</div>
      <div class="fg" style="margin-top:10px">${field('c_cp', 'Código postal', b.cp, { req: 1 })}${field('c_hours', 'Horario de recepción', b.hours, { ph: 'Ej.: lunes a viernes de 8 a 14' })}${field('c_recv', '¿Quién recibe?', b.receiver, { ph: 'Nombre y sector' })}<div class="small muted full">El horario y quién recibe son para que el transporte no vuelva sin entregar. Con tu código postal te mostramos costo y plazo de cada opción.</div></div>
      <div class="opts" style="margin-top:12px">
        <label class="opt"><input type="radio" name="c_ship" value="andreani" checked onchange="A.ckShip()"><span style="flex:1"><b>Andreani a domicilio</b><br><span class="small muted" id="andMsg">Poné tu código postal para ver el costo y el plazo.</span><br><button class="btn sm" style="margin-top:6px" onclick="A.quoteShip();return false">Cotizar envío</button></span></label>
        <label class="opt"><input type="radio" name="c_ship" value="sucursal" onchange="A.ckShip()"><span style="flex:1"><b>Retiro en sucursal Andreani</b><br><span class="small muted" id="sucMsg">Poné tu código postal para ver el costo.</span></span></label>
        <label class="opt ${/^58\d\d$/.test(b.cp || '') ? '' : 'hidden'}" id="flexOpt"><input type="radio" name="c_ship" value="flex" onchange="A.ckShip()"><span style="flex:1"><b>Envío en el día · Río Cuarto</b><br><span class="small muted">Llega en el día hábil si confirmás antes de las 12. Se entrega de lunes a viernes de 14 a 20 h: tiene que haber alguien para recibirlo.</span></span></label>
        <label class="opt"><input type="radio" name="c_ship" value="transporte" onchange="A.ckShip()"><span style="flex:1"><b>Mi transporte habitual</b><br><input type="text" id="c_transp" placeholder="Ej.: Vía Cargo, Cruz del Sur…" style="margin-top:6px"></span></label>
        <label class="opt"><input type="radio" name="c_ship" value="retiro" onchange="A.ckShip()"><span><b>Retiro en Río Cuarto</b><br><span class="small muted">Sin cargo · lunes a viernes de 9 a 17 h</span></span></label>
        <label class="opt"><input type="radio" name="c_ship" value="convenir" onchange="A.ckShip()"><span><b>A convenir</b><br><span class="small muted">Lo coordinamos por WhatsApp al confirmar</span></span></label></div>
      ${free ? '<div class="alert ok" style="margin-top:10px">Tu pedido tiene <b>envío gratis</b>. Distrilab elige el transporte y te lo confirma.</div>' : `<div class="alert" style="margin-top:10px">✓ Envío sin cargo en pedidos desde ${usd(freeMin())} + IVA. Te lo confirmamos en el presupuesto.</div>`}<input type="text" id="c_web" name="sitio_web" tabindex="-1" autocomplete="off" class="hp" aria-hidden="true"></section>
  </div>
  <aside class="sticky"><section class="panel"><h2>Resumen</h2>${shipBar(t.net)}<div style="margin:10px 0">${lines.map((l) => `<div class="small" style="display:flex;justify-content:space-between;gap:8px;padding:3px 0"><span>${l.qty} × ${esc(l.name)} <span class="muted">(${esc(l.label)})</span></span><span class="num">${usd(l.usd * l.qty)}</span></div>`).join('')}</div>
    ${totRows(t, S.cfg.rate, { ship: `<span>Envío</span><span class="right" id="shipSum">${free ? 'Bonificado' : 'A cotizar'}</span>` })}
    <div class="note" style="margin:10px 0">${ARS_NOTE} El flete se cobra en pesos, separado de la mercadería.</div>
    <div id="ckErr"></div><button class="btn primary block" id="sendBtn" onclick="A.send()">Enviar pedido</button>
    <div class="small muted" style="margin-top:8px">No se cobra nada ahora: revisamos el pedido y te enviamos la factura con el link de pago o los datos para transferir.</div>
    <button class="btn block" style="margin-top:8px" onclick="A.budget(true)">Descargar presupuesto con mis datos</button>
    <div class="small muted" style="margin-top:10px">Usamos tus datos solo para responder esta solicitud. No los compartimos.</div></section>
    <section class="panel"><h2>Qué sigue</h2>${circuit(1)}</section>${whyBox()}</aside></div>`;
}
function readBuyer() {
  const g = (id) => ($('#' + id) ? $('#' + id).value.trim() : '');
  const type = document.querySelector('input[name=c_type]:checked').value;
  const recv = g('c_recv');
  return mkBuyer({ name: g('c_name'), email: g('c_email'), phone: g('c_phone'), type, org: g('c_org'), expediente: g('c_exp'), company: g('c_company'), cuit: g('c_cuit'), ivaCond: g('c_ivacond'), fiscalAddr: g('c_fiscal'),
    billOther: $('#c_billOther').checked, billName: g('c_billName'), billCuit: g('c_billCuit'), sameAddr: $('#c_same').checked, shipAddr: g('c_shipAddr'), shipCity: g('c_shipCity'), shipProv: g('c_shipProv'), cp: g('c_cp'), receiver: recv, hours: g('c_hours'), inst: g('c_inst'), billEmail: g('c_billEmail'), oc: g('c_oc'), missing: g('c_missing') });
}
function readShip(net) {
  const mode = document.querySelector('input[name=c_ship]:checked').value;
  const free = net >= freeMin();
  if (mode === 'retiro') return { mode, label: 'Retiro en Río Cuarto', costArs: 0, status: 'Sin cargo' };
  if (mode === 'sucursal' || mode === 'flex') { const q = cpQuote($('#c_cp') ? $('#c_cp').value.trim() : ''); const lbl = mode === 'flex' ? 'Envío en el día · Río Cuarto' : 'Retiro en sucursal Andreani'; if (free) return { mode, label: lbl, costArs: 0, status: 'Bonificado' }; if (!q) return { mode, label: lbl, costArs: null, status: 'A confirmar' }; const k = mode === 'flex' ? q.flex : q.suc; return { mode, label: lbl, costArs: k.cost, status: 'Cotizado (estimado)', eta: k.eta }; }
  if (mode === 'convenir') return { mode, label: 'A convenir', costArs: null, status: 'A confirmar' };
  if (mode === 'transporte') return { mode, label: 'Transporte habitual: ' + ($('#c_transp').value.trim() || 'a indicar'), costArs: free ? 0 : null, status: free ? 'Bonificado' : 'A confirmar' };
  if (free) return { mode, label: 'Andreani a domicilio', costArs: 0, status: 'Bonificado' };
  if (shipQuote && shipQuote.ok) return { mode, label: 'Andreani a domicilio', costArs: shipQuote.cost, status: 'Cotizado (estimado)', eta: shipQuote.eta };
  return { mode, label: 'Andreani a domicilio', costArs: null, status: 'A confirmar' };
}

/* ---------- confirmación ---------- */
function clientStatus(o) {
  if (o.com === 'Cancelado') return 'Cancelado';
  if (o.log === 'Despachado') return 'Despachado';
  if (o.log === 'En preparación') return 'En preparación';
  if (o.pay === 'Pagado') return 'Pagado';
  if (o.pay === 'Pendiente de pago') return 'Pendiente de pago';
  return o.com;
}
function stCls(s) { return { 'Recibido': '', 'En revisión': 'a', 'Documentación pendiente': 'p', 'Confirmado': 'g', 'Pendiente de pago': 'a', 'Pagado': 'g', 'En preparación': 'a', 'Despachado': 'g', 'Cancelado': 'r', 'Sin facturar': 'n', 'Sin preparar': 'n', 'OK': 'g', 'A confirmar': 'a', 'Faltante': 'r', 'Requiere habilitación': 'p', 'Habilitación aprobada': 'g', 'Habilitación rechazada': 'r', 'Pendiente': 'a', 'Respondida': 'g', 'En revisión ': 'a', 'Aprobada': 'g' }[s] || ''; }
const st = (s) => `<span class="st ${stCls(s)}">${esc(s)}</span>`;
function stepsBar(o) {
  const cs = clientStatus(o); const idx = CLIENT_STEPS.indexOf(cs === 'Documentación pendiente' ? 'En revisión' : cs);
  return `<div class="steps">${CLIENT_STEPS.map((s, i) => `<div class="${i <= idx ? 'on' : ''}">${s === 'En revisión' && cs === 'Documentación pendiente' ? 'Documentación pendiente' : s}</div>`).join('')}</div>`;
}
function viewOk(num) {
  const o = S.orders.find((x) => x.num === num); if (!o) return '<div class="panel">Pedido no encontrado.</div>';
  const t = totals(o.lines); const msgs = S.notif.filter((n) => n.order === num);
  return `<div class="two"><div><section class="panel"><div style="font-size:2rem">✓</div><h2 style="font-size:1.4rem">Recibimos tu pedido ${esc(num)}</h2>
    <p>Te enviamos la confirmación por correo y WhatsApp. Ahora el equipo de Distrilab revisa stock${o.lines.some((l) => l.controlled) ? ', la habilitación de los productos controlados' : ''} y el envío, y te confirma el importe final con la factura.</p>${stepsBar(o)}
    ${o.lines.some((l) => l.controlled) ? '<div class="warn" style="margin-top:12px">Tu pedido incluye productos controlados. Subí la constancia de inscripción (SEDRONAR/RENPRE) desde <a href="#/cuenta/docs">Mi cuenta → Documentación</a> para agilizar la revisión.</div>' : ''}
    <div class="alert ${o.accepted ? 'ok' : ''}" style="margin-top:14px">${o.accepted ? `<b>Aceptaste el presupuesto</b> el ${fdate(o.accepted)}. Te mandamos la factura apenas confirmemos stock.` : `<b>Ahora:</b> abrí el presupuesto y tocá «Aceptar». Al aceptarlo te mandamos la factura. Pagás por transferencia o Mercado Pago y, con el pago acreditado, despachamos. Es válido por 15 días.`}</div>
    <div class="small muted" style="margin-top:8px">Te lo mandamos a <b>${esc(o.buyer.email)}</b>. Si no lo ves, revisá el correo no deseado.</div>
    ${o.lines.some((l) => l.stock === 'confirm') ? '<div class="small" style="margin-top:6px">Algunos productos son <b>a pedido</b>: te confirmamos el plazo al revisar el pedido.</div>' : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">${o.accepted ? '' : `<button class="btn green" onclick="A.viewAccept('${num}')">Ver y aceptar mi presupuesto</button>`}<button class="btn primary" onclick="A.orderDoc('${num}')">Descargar comprobante</button><a class="btn" href="#/cuenta">Ver mis pedidos</a><a class="btn" href="#/">Seguir comprando</a></div></section></div>
    <aside><section class="panel"><h2>Mensajes enviados</h2>${msgs.map((m) => `<div class="msg ${m.ch === 'WhatsApp' ? 'wa' : ''}"><div class="h"><b>${m.ch} → ${esc(m.to)}</b><span>${fdate(m.date)}</span></div>${esc(m.text)}</div>`).join('')}
    <div class="small muted" style="margin-top:10px">¿Dudas? Escribinos por <a target="_blank" rel="noopener" href="${waLink('Hola, consulto por mi pedido ' + num)}">WhatsApp</a> o a infodistrilabinsumos@gmail.com</div><div class="tot" style="margin-top:10px"><span>Total del pedido</span><span class="num right"><b>${usd(t.total)}</b></span><span class="muted">Equivalente estimado</span><span class="muted right">${ars(t.total * o.rate.value)}</span></div></section></aside></div>`;
}

/* ---------- mi cuenta ---------- */
function viewAccount(tab) {
  const u = me();
  if (!u) return `<div style="max-width:440px;margin:20px auto"><section class="panel"><h2>Ingresá a tu cuenta</h2><div class="fg" style="grid-template-columns:1fr">${field('l_email', 'Correo', DEMO_EMAIL, { type: 'email' })}${field('l_pass', 'Contraseña', 'demo', { type: 'password' })}</div>
    <div class="note" style="margin:10px 0">Demo: cuenta de un hospital público ya cargada (${DEMO_EMAIL} / demo).</div><div id="lErr"></div>
    <button class="btn primary block" onclick="A.login()">Ingresar</button><div style="display:flex;justify-content:space-between;margin-top:10px" class="small"><button class="linkbtn" onclick="A.forgot()">Olvidé mi contraseña</button><a href="#/checkout">Comprar sin cuenta</a></div></section></div>`;
  tab = tab || 'pedidos';
  const mine = S.orders.filter((o) => o.buyer.email === u.email);
  const tabs = `<div class="tabs"><a href="#/cuenta/pedidos" class="${tab === 'pedidos' ? 'on' : ''}">Mis pedidos (${mine.length})</a><a href="#/cuenta/datos" class="${tab === 'datos' ? 'on' : ''}">Mis datos</a><a href="#/cuenta/docs" class="${tab === 'docs' ? 'on' : ''}">Documentación</a></div>`;
  let body = '';
  if (tab === 'pedidos') {
    body = mine.length ? mine.map((o) => { const cs = clientStatus(o); const t = totals(o.lines, !!o.confirmed, o.confirmed ? (l) => BILLABLE.includes(l.status) : null);
      return `<section class="panel"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><b>${o.num}</b> · <span class="muted small">${fdate(o.date)}</span><br><span class="small">${o.lines.length} productos · ${esc(o.ship.label)}</span></div><div class="right">${st(cs)}<div class="num"><b>${usd(t.total)}</b> <span class="small muted">${o.confirmed ? 'confirmado' : 'estimado'}</span></div></div></div>${stepsBar(o)}
      <details style="margin-top:8px"><summary class="small" style="cursor:pointer">Ver detalle</summary>
      <table class="t" style="margin-top:8px"><thead><tr><th>Producto</th><th class="right">Pedido</th><th class="right">Confirmado</th><th>Estado</th></tr></thead><tbody>${o.lines.map((l) => `<tr><td>${esc(l.name)}<div class="small muted">${esc(l.label)} · ${esc(l.sku)}</div></td><td class="right">${l.qty}</td><td class="right">${o.confirmed ? l.qtyOk : '–'}</td><td>${st(l.status)}</td></tr>`).join('')}</tbody></table>
      ${o.history.filter((h) => h.visible).map((h) => `<div class="msg"><div class="h"><b>${esc(h.who)}</b><span>${fdate(h.date)}</span></div>${esc(h.text)}</div>`).join('')}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn sm" onclick="A.orderDoc('${o.num}')">Comprobante del pedido</button>${o.invoice ? `<button class="btn sm" onclick="A.invoiceDoc('${o.num}')">Factura ${esc(o.invoice.number)}</button>` : ''}${o.invoice && o.invoice.link && o.pay !== 'Pagado' ? `<a class="btn sm primary" href="#" onclick="A.toastMp();return false">Pagar con Mercado Pago</a>` : ''}${o.tracking ? `<span class="small muted">Seguimiento: ${esc(o.tracking)}</span>` : ''}<button class="btn sm" onclick="A.reorder('${o.num}')">Repetir pedido</button></div></details></section>`; }).join('')
      : '<div class="panel empty">Todavía no hiciste pedidos.</div>';
  } else if (tab === 'datos') {
    const b = u.profile;
    body = `<section class="panel"><h2>Datos guardados</h2><p class="small muted">Se completan solos en tu próximo pedido. Podés cambiarlos al hacer el pedido.</p><table class="t"><tbody>
      ${[['Solicitante', `${b.name} · ${b.email} · ${b.phone}`], ['Tipo', b.type === 'publico' ? 'Institución / organismo público: ' + b.org : 'Empresa o particular'], ['Razón social / CUIT', `${b.company} · ${b.cuit} · ${b.ivaCond}`], ['Factura a nombre de', b.billOther ? `${b.billName} · ${b.billCuit}` : 'El mismo solicitante'], ['Domicilio fiscal', b.fiscalAddr], ['Domicilio de entrega', b.sameAddr ? 'Igual al fiscal' : `${b.shipAddr}, ${b.shipCity}, ${b.shipProv} (CP ${b.cp})`], ['Recibe', b.receiver]].map(([k, v]) => `<tr><td class="muted" style="width:200px">${k}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table>
      <button class="btn sm" style="margin-top:12px" onclick="A.logout()">Cerrar sesión</button></section>`;
  } else {
    const docs = S.docs.filter((d) => d.email === u.email);
    body = `<section class="panel"><h2>Documentación</h2><p class="small muted">Para productos controlados (SEDRONAR/RENPRE) y alta como proveedor. El equipo la revisa y queda registrado quién la aprobó.</p>
      <table class="t"><thead><tr><th>Documento</th><th>Archivo</th><th>Fecha</th><th>Estado</th></tr></thead><tbody>${docs.map((d) => `<tr><td>${esc(d.type)}</td><td>${esc(d.name)}</td><td>${fdate(d.date, false)}</td><td>${st(d.status)}${d.by ? `<div class="small muted">por ${esc(d.by)}</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Sin documentos</td></tr>'}</tbody></table>
      <div class="fg" style="margin-top:12px"><label class="f">Tipo de documento<select id="d_type"><option>Inscripción SEDRONAR / RENPRE</option><option>Constancia de CUIT</option><option>Alta de proveedor</option><option>Otro</option></select></label><label class="f">Archivo (PDF o imagen)<input type="file" id="d_file" accept=".pdf,image/*"></label></div>
      <button class="btn primary" style="margin-top:10px" onclick="A.uploadDoc()">Subir documento</button></section>`;
  }
  return `<div class="sechead"><h2>Hola, ${esc(u.profile.name.split(' ')[0])}</h2><span class="small muted">${esc(u.profile.type === 'publico' ? u.profile.org : u.profile.company)}</span></div>${tabs}${body}`;
}

/* ---------- panel del equipo ---------- */
function viewAdmin(tab, arg) {
  tab = tab || 'pedidos';
  const tabs = `<div class="tabs"><a href="#/admin/pedidos" class="${tab === 'pedidos' || tab === 'pedido' ? 'on' : ''}">Pedidos por WhatsApp</a><a href="#/admin/cotizaciones" class="${tab === 'cotizaciones' ? 'on' : ''}">Cotizaciones por volumen (${S.quotes.filter((q) => q.status === 'Pendiente').length})</a><a href="#/admin/productos" class="${tab === 'productos' ? 'on' : ''}">Productos y stock</a><a href="#/admin/config" class="${tab === 'config' ? 'on' : ''}">Dólar y envíos</a></div>`;
  let body = '';
  if (tab === 'pedidos') { body = adminWa(); } else if (tab === 'pedidos-web') {
    const k = (f) => S.orders.filter(f).length;
    const fil = sessionStorage.getItem('afil') || 'Todos';
    const list = S.orders.filter((o) => fil === 'Todos' || o.com === fil || o.pay === fil || o.log === fil);
    body = `<div class="kpis"><div class="kpi"><b>${k((o) => ['Recibido', 'En revisión'].includes(o.com))}</b><span>Para revisar</span></div><div class="kpi"><b>${k((o) => o.com === 'Documentación pendiente')}</b><span>Esperan documentación</span></div><div class="kpi"><b>${k((o) => o.pay === 'Pendiente de pago')}</b><span>Pendientes de pago</span></div><div class="kpi"><b>${k((o) => o.pay === 'Pagado' && o.log !== 'Despachado')}</b><span>Para despachar</span></div></div>
      <div class="subchips">${['Todos', 'Recibido', 'En revisión', 'Documentación pendiente', 'Confirmado', 'Pendiente de pago', 'Pagado', 'Despachado', 'Cancelado'].map((s) => `<button class="chip ${fil === s ? 'on' : ''}" onclick="sessionStorage.setItem('afil','${s}');A.render()">${s}</button>`).join('')}</div>
      <section class="panel" style="overflow-x:auto"><table class="t"><thead><tr><th>Pedido</th><th>Fecha</th><th>Cliente</th><th class="right">Total US$</th><th>Comercial</th><th>Pago</th><th>Logística</th></tr></thead><tbody>
      ${list.map((o) => `<tr class="click" onclick="location.hash='#/admin/pedido/${o.num}'"><td><b>${o.num}</b>${o.lines.some((l) => l.status === 'Requiere habilitación') ? ' <span class="tag ctl">Habilitación</span>' : ''}</td><td>${fdate(o.date)}</td><td>${esc(o.buyer.type === 'publico' ? o.buyer.org : o.buyer.company)}<div class="small muted">${esc(o.buyer.name)}</div></td><td class="right num">${nf2.format(totals(o.lines).total)}</td><td>${st(o.com)}</td><td>${st(o.pay)}</td><td>${st(o.log)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Sin pedidos</td></tr>'}</tbody></table></section>`;
  } else if (tab === 'pedido') body = adminOrder(arg);
  else if (tab === 'cotizaciones') {
    body = `<section class="panel" style="overflow-x:auto"><h2>Solicitudes de precio por volumen</h2><table class="t"><thead><tr><th>N.º</th><th>Fecha</th><th>Producto</th><th class="right">Cant.</th><th>Contacto / comentario</th><th>Respuesta</th></tr></thead><tbody>
    ${S.quotes.map((q, i) => { const p = q.pid ? prod(q.pid) : null; const v = p ? p.variants.find((x) => x.id === q.vid) : null;
      return `<tr><td><b>${q.num}</b></td><td>${fdate(q.date)}</td><td>${p ? esc(p.name) + `<div class="small muted">${esc(v ? v.label : '')} · lista ${usd(v ? v.usd : 0)}</div>` : '<i>Producto no listado</i>'}</td><td class="right">${q.qty || '–'}</td><td>${esc(q.contact)}<div class="small muted">${esc(q.note)}</div></td>
      <td>${q.status === 'Respondida' ? `${st('Respondida')}<div class="small">${esc(q.reply)}</div>` : `<div style="display:flex;gap:6px"><input type="text" id="qr-${i}" placeholder="US$ unit. + condiciones" style="min-width:170px"><button class="btn sm primary" onclick="A.replyQuote(${i})">Responder</button></div>`}</td></tr>`; }).join('')}</tbody></table></section>`;
  } else if (tab === 'docs') {
    body = `<section class="panel" style="overflow-x:auto"><h2>Documentación de clientes</h2><table class="t"><thead><tr><th>Cliente</th><th>Documento</th><th>Archivo</th><th>Fecha</th><th>Estado</th><th></th></tr></thead><tbody>${S.docs.map((d, i) => `<tr><td>${esc(d.email)}</td><td>${esc(d.type)}</td><td>${esc(d.name)}</td><td>${fdate(d.date, false)}</td><td>${st(d.status)}${d.by ? `<div class="small muted">por ${esc(d.by)}</div>` : ''}</td><td>${d.status === 'En revisión' ? `<button class="btn sm green" onclick="A.docSet(${i},'Aprobada')">Aprobar</button> <button class="btn sm" onclick="A.docSet(${i},'Rechazada')">Rechazar</button>` : ''}</td></tr>`).join('')}</tbody></table></section>`;
  } else if (tab === 'productos') {
    body = `<section class="panel" style="overflow-x:auto"><div class="sechead" style="margin-top:0"><h2 style="margin:0">Productos y stock</h2><button class="btn sm" onclick="A.toast('Importación desde Excel/CSV: a definir con Distrilab')">Importar catálogo (Excel)</button></div><table class="t"><thead><tr><th>Código</th><th>Producto</th><th>Presentaciones (US$ s/IVA)</th><th>IVA</th><th>Disponibilidad</th><th>Plazo</th><th>Controlado</th></tr></thead><tbody>
    ${CATALOG.map((b0) => { const p = prod(b0.id); return `<tr><td class="mono">${esc(p.sku)}</td><td>${esc(p.name)}<div class="small muted">${esc(cap(p.cat))} · ${esc(p.sub)}</div></td><td class="small">${p.variants.map((v) => `${esc(v.label)}: ${nf2.format(v.usd)}`).join('<br>')}</td>
      <td><select onchange="A.pset('${p.id}','iva',Number(this.value))">${[21, 10.5, 0].map((x) => `<option value="${x}" ${p.iva === x ? 'selected' : ''}>${String(x).replace('.', ',')}%</option>`).join('')}</select></td>
      <td><select onchange="A.pset('${p.id}','stock',this.value)">${Object.keys(STOCK).map((x) => `<option value="${x}" ${p.stock === x ? 'selected' : ''}>${STOCK[x]}</option>`).join('')}</select></td>
      <td><input type="text" value="${esc(p.lead)}" onchange="A.pset('${p.id}','lead',this.value)" style="min-width:120px"></td><td><input type="checkbox" ${p.controlled ? 'checked' : ''} onchange="A.pset('${p.id}','controlled',this.checked)"></td></tr>`; }).join('')}</tbody></table></section>`;
  } else if (tab === 'config') {
    const c = S.cfg;
    body = `<div class="two" style="grid-template-columns:1fr 1fr"><section class="panel"><h2>Dólar de referencia</h2><div style="font-size:1.6rem;font-weight:800" class="num">$ ${nf2.format(c.rate)}</div><div class="small muted">${esc(c.rateSource)} · ${fdate(c.rateDate)} · modo ${esc(c.rateMode)}</div><div id="rateMsg" style="margin-top:10px"></div>
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn primary" onclick="A.refreshRate()">Actualizar desde Banco Nación</button><label class="chk small"><input type="checkbox" ${c.simFail ? 'checked' : ''} onchange="S.cfg.simFail=this.checked;save()"> Simular que la fuente falla</label></div>
      <div class="fg" style="margin-top:14px"><label class="f">Tasa manual autorizada<input type="number" step="0.01" id="manRate" placeholder="Ej. 1480"></label><label class="f">&nbsp;<button class="btn" onclick="A.manualRate()">Aplicar tasa manual</button></label></div>
      <p class="small muted">Cada presupuesto y pedido guarda la tasa, la fecha y la fuente con que se generó. Cambiar la tasa no modifica lo ya emitido.</p>
      <table class="t"><thead><tr><th>Fecha</th><th class="right">Tasa</th><th>Fuente</th></tr></thead><tbody>${c.rateLog.slice(0, 6).map((r) => `<tr><td>${fdate(r.date)}</td><td class="right num">${nf2.format(r.value)}</td><td>${esc(r.source)}</td></tr>`).join('')}</tbody></table></section>
      <section class="panel"><h2>Envío gratis</h2><label class="f">Monto mínimo (US$ sin IVA)<input type="number" id="freeMin" value="${c.freeShipUsd}"></label><button class="btn primary" style="margin-top:10px" onclick="A.setFree()">Guardar</button></section>
      <section class="panel"><h2>Precio por volumen</h2><div class="fg"><label class="f">Pedido mínimo (US$ sin IVA)<input type="number" id="volMin" value="${volMin()}"></label><label class="f">Descuento en todo el pedido (%)<input type="number" id="volPct" value="${volPct()}"></label></div><button class="btn primary" style="margin-top:10px" onclick="A.setVol()">Guardar</button>
      <p class="small muted">La barra de progreso del carrito usa este valor. Pedidos por debajo del mínimo se pueden enviar pagando el flete (en pesos, separado de la mercadería).</p>
      <h2 style="margin-top:18px">Andreani</h2><p class="small muted">En el prototipo la cotización es simulada con código postal y peso estimado. Probá un CP que empiece con 9 para ver cómo sigue el flujo si la cotización falla.</p></section></div>`;
  } else if (tab === 'mensajes') {
    body = `<section class="panel" style="overflow-x:auto"><h2>Correos y WhatsApp automáticos</h2><p class="small muted">Cada aviso tiene una clave única por pedido y evento: si el cliente reenvía el formulario o se reintenta, no se duplica.</p><table class="t"><thead><tr><th>Fecha</th><th>Pedido</th><th>Canal</th><th>Destino</th><th>Mensaje</th><th>Estado</th></tr></thead><tbody>${S.notif.map((n) => `<tr><td>${fdate(n.date)}</td><td>${esc(n.order)}</td><td>${esc(n.ch)}</td><td>${esc(n.to)}</td><td class="small">${esc(n.text)}</td><td>${st(n.status === 'Enviado' ? 'OK' : n.status).replace('>OK<', '>Enviado<')}</td></tr>`).join('')}</tbody></table></section>`;
  }
  return `<div class="sechead"><h2>Panel del equipo Distrilab</h2><span class="small muted">Vista interna (en producción, con usuario y permisos por función)</span></div>${tabs}${body}`;
}
function adminOrder(num) {
  const o = S.orders.find((x) => x.num === num); if (!o) return '<div class="panel">Pedido no encontrado</div>';
  const b = o.buyer; const t0 = totals(o.lines);
  const tb = totals(o.lines, true, (l) => BILLABLE.includes(l.status)); const tp = totals(o.lines, true, (l) => ['A confirmar', 'Requiere habilitación'].includes(l.status));
  const sel = (key, opts) => `<select onchange="A.oset('${num}','${key}',this.value)">${opts.map((x) => `<option ${o[key] === x ? 'selected' : ''}>${x}</option>`).join('')}</select>`;
  const rate = o.confirmed ? o.confirmed.rate : S.cfg.rate;
  return `<div class="sechead" style="margin-top:0"><h2>${o.num} <span class="small muted">${fdate(o.date)}</span></h2><a href="#/admin/pedidos" class="small">← Todos los pedidos</a></div>
  <div class="two"><div>
    <section class="panel"><h2>Productos <span class="small muted">— corregí cantidades, marcá faltantes y habilitaciones</span></h2><div style="overflow-x:auto"><table class="t"><thead><tr><th>Producto</th><th class="right">Pedido</th><th class="right">Confirmar</th><th class="right">Unit. US$</th><th>Estado del artículo</th></tr></thead><tbody>
    ${o.lines.map((l, i) => `<tr><td>${esc(l.name)}<div class="small muted">${esc(l.label)} · <span class="mono">${esc(l.sku)}</span> · IVA ${String(l.iva).replace('.', ',')}%</div>${l.controlled ? '<span class="tag ctl">Controlado</span>' : ''}</td><td class="right">${l.qty}</td><td class="right"><input type="number" min="0" value="${l.qtyOk}" style="width:70px" onchange="A.lset('${num}',${i},'qtyOk',Number(this.value))"></td><td class="right num">${nf2.format(l.usd)}</td>
      <td><select onchange="A.lset('${num}',${i},'status',this.value)">${ITEM.map((x) => `<option ${l.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div>
    <div class="fg" style="margin-top:12px"><div><div class="small muted">Pedido original (tasa ${nf2.format(o.rate.value)} del ${fdate(o.rate.date, false)})</div>${totRows(t0, o.rate.value)}</div>
      <div><div class="small muted">Facturable ahora (artículos OK / habilitados)</div>${totRows(tb, rate)}${tp.total ? `<div class="small" style="margin-top:6px">Pendiente (a confirmar / habilitación): <b>${usd(tp.total)}</b> — queda en el pedido sin facturar.</div>` : ''}</div></div></section>
    <section class="panel"><h2>Confirmar importe y envío</h2><div class="fg">${field('cf_rate', 'Tasa para facturar ($ por US$)', rate)}${field('cf_ship', 'Costo de envío ($, aparte)', o.confirmed ? o.confirmed.shipArs : (o.ship.costArs ?? ''))}</div>
      <div class="small muted" style="margin-top:6px">Entrega elegida: ${esc(o.ship.label)} · ${esc(o.ship.status)}${o.ship.costArs ? ' · ' + ars(o.ship.costArs) : ''}</div>
      <label class="chk small" style="margin-top:8px"><input type="checkbox" id="cf_ask" checked> Pedir al cliente que acepte los cambios antes de facturar</label>
      <button class="btn primary" style="margin-top:10px" onclick="A.confirmOrder('${num}')">Guardar y avisar al cliente</button>${o.confirmed ? `<div class="small muted" style="margin-top:6px">Última confirmación: ${fdate(o.confirmed.date)} · tasa ${nf2.format(o.confirmed.rate)} · envío ${ars(o.confirmed.shipArs || 0)}. El pedido original no se modifica.</div>` : ''}</section>
    <section class="panel"><h2>Factura, pago y despacho</h2><div class="fg">${field('iv_num', 'N.º de factura', o.invoice ? o.invoice.number : '', { ph: 'A-0003-0000…' })}<label class="f">Cobro<select id="iv_method"><option ${o.invoice && o.invoice.method === 'Mercado Pago' ? 'selected' : ''}>Mercado Pago</option><option ${o.invoice && o.invoice.method === 'Transferencia' ? 'selected' : ''}>Transferencia</option></select></label></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button class="btn primary" onclick="A.invoice('${num}')">Registrar factura y enviar cobro</button><button class="btn green" onclick="A.paid('${num}')" ${o.pay === 'Pagado' ? 'disabled' : ''}>Registrar pago recibido</button></div>
      <div class="fg" style="margin-top:12px">${field('tr_num', 'Seguimiento / guía', o.tracking, { ph: 'Andreani 3600…' })}<label class="f">&nbsp;<button class="btn" onclick="A.dispatch('${num}')">Marcar despachado</button></label></div></section>
    <section class="panel"><h2>Mensaje al cliente</h2><textarea id="msgTxt" rows="3" placeholder="Ej.: El Ácido Clorhídrico llega en 7 días. ¿Avanzamos con el resto?"></textarea><div style="display:flex;gap:8px;margin-top:8px"><button class="btn" onclick="A.sendMsg('${num}','Correo')">Enviar por correo</button><button class="btn green" onclick="A.sendMsg('${num}','WhatsApp')">Enviar por WhatsApp</button></div></section>
  </div><aside class="sticky">
    <section class="panel"><h2>Estados</h2><div class="fg" style="grid-template-columns:1fr"><label class="f">Comercial${sel('com', COM)}</label><label class="f">Pago${sel('pay', PAY)}</label><label class="f">Logística${sel('log', LOG)}</label></div><div class="small muted" style="margin-top:8px">El cliente ve: ${st(clientStatus(o))}</div></section>
    <section class="panel"><h2>Cliente</h2><div class="small">${b.type === 'publico' ? `<span class="st p">Organismo público</span><br><b>${esc(b.org)}</b> ${esc(b.expediente)}<br>` : ''}<b>${esc(b.name)}</b><br>${esc(b.email)} · ${esc(b.phone)}<br><br><b>Factura a:</b> ${esc(b.billOther ? b.billName : b.company)}<br>CUIT ${esc(b.billOther ? b.billCuit : b.cuit)} · ${esc(b.ivaCond)}<br><b>Domicilio fiscal:</b> ${esc(b.fiscalAddr)}<br><b>Entrega:</b> ${b.sameAddr ? 'igual al fiscal' : esc(`${b.shipAddr}, ${b.shipCity}, ${b.shipProv}`)} · CP ${esc(b.cp)}<br>${b.receiver ? 'Recibe: ' + esc(b.receiver) : ''}${o.note ? `<br><br><b>Notas:</b> ${esc(o.note)}` : ''}</div>
      <button class="btn sm" style="margin-top:10px" onclick="A.orderDoc('${num}')">Ver comprobante</button></section>
    <section class="panel"><h2>Historial</h2>${o.history.slice().reverse().map((h) => `<div class="msg"><div class="h"><b>${esc(h.who)}</b><span>${fdate(h.date)}</span></div>${esc(h.text)}${h.visible ? '' : ' <span class="small muted">(interno)</span>'}</div>`).join('')}</section></aside></div>`;
}

/* ---------- router ---------- */
function route() { return (location.hash.replace(/^#\/?/, '') || '').split('/').filter(Boolean); }
function render() {
  const [r, a, b] = route();
  let html;
  if (!r) html = viewCatalog();
  else if (r === 'checkout') html = viewWa();
  else if (r === 'ok') html = viewOk(a);
  else if (r === 'enviado') html = viewSent(a);
  else if (r === 'cuenta') html = viewAccount(a);
  else if (r === 'admin') html = viewAdmin(a, b);
  else html = viewCatalog();
  $('#view').innerHTML = html; if (r === 'checkout') A.waPrev();
  renderHeader(); renderDrawer();
  if (r === 'checkout') A.ckType();
  if (!r && F.hl) { const el = document.getElementById('card-' + F.hl); if (el) el.scrollIntoView({ block: 'center' }); }
}
function hist(o, who, text, visible = false) { o.history.push({ date: nowIso(), who, text, visible }); }

/* ---------- acciones ---------- */
const A = {
  render,
  toast,
  filter(kind, val) { F = { cat: null, sub: null, special: null, q: '', hl: null }; if (kind === 'cat') F.cat = val; else if (kind) F.special = kind; $('#q').value = ''; if (location.hash.length > 2) location.hash = '#/'; else render(); window.scrollTo(0, 0); },
  sub(s) { F.sub = s; render(); },
  search(q) { F = { cat: null, sub: null, special: null, q: q.trim(), hl: null }; $('#sugg').classList.remove('open'); if (location.hash.length > 2) location.hash = '#/'; else render(); },
  goProduct(id) { const p = prod(id); F = { cat: p.cat, sub: null, special: null, q: '', hl: id }; $('#q').value = ''; if (location.hash.length > 2) location.hash = '#/'; else render(); setTimeout(() => { F.hl = null; }, 50); },
  step(id, d) { const el = document.getElementById(id); el.value = Math.max(1, (parseInt(el.value, 10) || 1) + d); },
  varChange(pid) { const p = prod(pid); const v = p.variants.find((x) => x.id === $('#v-' + pid).value); $('#pr-' + pid).innerHTML = cardPrice(p, v); },
  add(pid) {
    const p = prod(pid); const vsel = document.getElementById('v-' + pid); const vid = vsel ? vsel.value : p.variants[0].id;
    const qty = Math.max(1, parseInt(document.getElementById('q-' + pid).value, 10) || 1);
    const ex = S.cart.find((c) => c.pid === pid && c.vid === vid); if (ex) ex.qty += qty; else S.cart.push({ pid, vid, qty });
    save(); renderHeader(); renderDrawer(); A.markAdded(pid); toast(`Agregado: ${qty} × ${p.name.slice(0, 40)}${p.name.length > 40 ? '…' : ''}`);
  },
  openCart() { renderDrawer(); $('#drawer').classList.add('open'); $('#overlay').classList.add('open'); },
  closeCart() { $('#drawer').classList.remove('open'); $('#overlay').classList.remove('open'); },
  cartQty(i, d) { S.cart[i].qty = Math.max(1, S.cart[i].qty + d); save(); renderDrawer(); renderHeader(); if (route()[0] === 'checkout') render(); },
  cartSet(i, v) { S.cart[i].qty = Math.max(1, parseInt(v, 10) || 1); save(); renderDrawer(); renderHeader(); if (route()[0] === 'checkout') render(); },
  cartDel(i) { S.cart.splice(i, 1); save(); renderDrawer(); renderHeader(); if (route()[0] === 'checkout') render(); },
  cartNote(v) { S.cartNote = v; save(); },
  checkout() { A.closeCart(); location.hash = '#/checkout'; },
  budget(withBuyer) {
    const lines = cartLines(); if (!lines.length) return;
    const number = 'P-' + String(++S.seq.budget).padStart(6, '0'); save();
    const d = new Date(); const val = new Date(); val.setDate(d.getDate() + 15);
    let buyer = null; if (withBuyer) { try { buyer = readBuyer(); } catch (e) { buyer = null; } } else if (me()) buyer = me().profile;
    openModal('Presupuesto ' + number, docHTML({ type: 'Presupuesto', number, date: d.toISOString(), validity: val.toISOString(), buyer, lines, rate: { value: S.cfg.rate, date: S.cfg.rateDate, source: S.cfg.rateSource } }));
  },
  orderDoc(num) { const o = S.orders.find((x) => x.num === num); openModal('Comprobante ' + num, docHTML({ type: 'Comprobante de pedido', number: num, date: o.date, buyer: o.buyer, lines: o.lines, rate: o.rate, ship: o.ship })); },
  invoiceDoc(num) { const o = S.orders.find((x) => x.num === num); openModal('Factura ' + o.invoice.number, docHTML({ type: 'Factura ' + o.invoice.number.charAt(0) + ' (simulada)', number: o.invoice.number, date: o.invoice.date, buyer: o.buyer, lines: o.lines.filter((l) => BILLABLE.includes(l.status)), useOk: true, rate: { value: o.confirmed ? o.confirmed.rate : o.rate.value, date: o.invoice.date, source: 'Banco Nación · billete vendedor (al facturar)' }, ship: o.confirmed ? { label: o.ship.label, costArs: o.confirmed.shipArs, status: '' } : o.ship })); },
  volume(pid) {
    const p = pid ? prod(pid) : null; const u = me();
    openModal('Cotización por volumen', `<div class="fg">${p ? `<div class="full"><b>${esc(p.name)}</b><div class="small muted">${esc(p.sku)}</div></div><label class="f">Presentación<select id="vq_v">${p.variants.map((v) => `<option value="${v.id}">${esc(v.label)} · lista ${usd(v.usd)}</option>`).join('')}</select></label>` : field('vq_prod', 'Producto que buscás', '', { req: 1 })}
      ${field('vq_qty', 'Cantidad', '', { req: 1, type: 'number' })}${field('vq_contact', 'Correo o WhatsApp', u ? u.email : '', { req: 1 })}<label class="f full">Comentario<textarea id="vq_note" rows="2" placeholder="Frecuencia de compra, marca, plazo, licitación…"></textarea></label></div>
      <div style="margin-top:12px;display:flex;gap:8px"><button class="btn primary" onclick="A.sendVolume('${pid || ''}')">Enviar solicitud</button><button class="btn" onclick="document.getElementById('modal').classList.remove('open')">Cancelar</button></div>`, false);
  },
  sendVolume(pid) {
    const qty = parseInt($('#vq_qty').value, 10); const contact = $('#vq_contact').value.trim();
    if (!qty || !contact) { toast('Completá cantidad y contacto'); return; }
    const num = 'CV-' + String(S.seq.quote++).padStart(4, '0');
    S.quotes.unshift({ num, date: nowIso(), pid: pid || null, vid: pid ? $('#vq_v').value : null, qty, note: (pid ? '' : 'Producto: ' + $('#vq_prod').value + '. ') + $('#vq_note').value, contact, status: 'Pendiente', reply: null });
    notify(num + ':recibida', num, contact.includes('@') ? 'Correo' : 'WhatsApp', contact, `Recibimos tu solicitud de cotización ${num}. Te respondemos a la brevedad.`);
    save(); $('#modal').classList.remove('open'); toast(`Solicitud ${num} enviada. Te respondemos por ${contact.includes('@') ? 'correo' : 'WhatsApp'}.`);
  },
  ckType() {
    if (!$('#pubRow')) return;
    $('#pubRow').classList.toggle('hidden', document.querySelector('input[name=c_type]:checked').value !== 'publico');
    $('#billRow').classList.toggle('hidden', !$('#c_billOther').checked);
    $('#shipRow').classList.toggle('hidden', $('#c_same').checked);
  },
  ckShip() { shipQuote = null; A.updShipSum(); },
  updShipSum() {
    const lines = cartLines(); const t = totals(lines); const s = readShip(t.net);
    $('#shipSum').textContent = s.status === 'Bonificado' ? 'Bonificado' : s.costArs != null ? (s.costArs ? ars(s.costArs) : 'Sin cargo') : 'A confirmar';
  },
  quoteShip() {
    document.querySelector('input[name=c_ship][value=andreani]').checked = true;
    const cp = $('#c_cp').value.trim(); const msg = $('#andMsg');
    const t = totals(cartLines());
    if (t.net >= freeMin()) { msg.innerHTML = '<b>Bonificado</b>: tu pedido supera el mínimo de envío gratis.'; shipQuote = { ok: true, cost: 0 }; A.updShipSum(); return; }
    if (!/^\d{4}$/.test(cp)) { msg.innerHTML = '<span style="color:var(--red)">Ingresá un código postal de 4 dígitos.</span>'; return; }
    msg.textContent = 'Cotizando con Andreani…';
    setTimeout(() => {
      if (cp.startsWith('9')) { shipQuote = { ok: false }; msg.innerHTML = '<span style="color:var(--amber)">No pudimos cotizar con Andreani en este momento. Podés enviar el pedido igual: te confirmamos el flete al revisarlo.</span>'; A.updShipSum(); return; }
      const kg = cartLines().reduce((a, l) => a + l.qty * (l.name.match(/litro/i) ? 2.8 : 0.6), 0);
      const zone = cp.startsWith('58') ? 1 : cp.startsWith('5') ? 1.25 : 1.6;
      const cost = Math.round((9800 + kg * 720) * zone / 10) * 10;
      shipQuote = { ok: true, cost, eta: zone === 1 ? '1 a 2 días hábiles' : '3 a 5 días hábiles' };
      msg.innerHTML = `<b>${ars(cost)}</b> con IVA · llega en ${shipQuote.eta} desde que se despacha (≈ ${nf0.format(kg)} kg)`; A.updShipSum();
    }, 600);
  },
  send() {
    if (submitting) return;
    const lines = cartLines(); if (!lines.length) return;
    const b = readBuyer(); const err = [];
    if (!b.name) err.push('nombre'); if (!/^\S+@\S+\.\S+$/.test(b.email)) err.push('correo válido'); if (!b.phone) err.push('teléfono');
    if (b.type === 'publico' && !b.org) err.push('institución'); if (!b.company) err.push('razón social'); if (!b.cuit) err.push('CUIT/DNI'); if (!b.fiscalAddr) err.push('domicilio fiscal');
    if (b.billOther && (!b.billName || !b.billCuit)) err.push('datos de la entidad a facturar'); if (!b.sameAddr && (!b.shipAddr || !b.shipCity)) err.push('dirección de entrega'); if (!b.cp) err.push('código postal');
    if (err.length) { $('#ckErr').innerHTML = `<div class="alert err" style="margin-bottom:8px">Falta completar: ${err.join(', ')}.</div>`; return; }
    if (!me() && $('#mkAcc') && $('#mkAcc').checked && !$('#c_pass').value) { $('#ckErr').innerHTML = '<div class="alert err" style="margin-bottom:8px">Elegí una contraseña para tu cuenta o destildá “Crear mi cuenta”.</div>'; return; }
    if ($('#c_web') && $('#c_web').value) { location.hash = '#/'; return; }
    submitting = true; const btn = $('#sendBtn'); btn.disabled = true; btn.textContent = 'Enviando…';
    setTimeout(() => {
      const dup = S.orders.find((o) => o.token === S.cartToken);
      if (dup) { submitting = false; location.hash = '#/ok/' + dup.num; return; }
      const t = totals(lines); const num = 'DL-' + String(S.seq.order++).padStart(6, '0');
      const o = newOrder(num, nowIso(), b, lines, { token: S.cartToken, note: S.cartNote, rate: { value: S.cfg.rate, date: S.cfg.rateDate, source: S.cfg.rateSource }, ship: readShip(t.net) });
      if (b.missing) hist(o, 'Cliente', 'Productos que no encontró en la web: ' + b.missing, true);
      if (lines.some((l) => l.vol)) hist(o, 'Sistema', `Precio por volumen aplicado (−${volPct()}% en todo el pedido).`, true);
      if (lines.some((l) => l.controlled)) hist(o, 'Sistema', 'Incluye productos controlados: revisar habilitación antes de facturar esos artículos.');
      S.orders.unshift(o);
      notify(num + ':recibido:email', num, 'Correo', b.email, `Hola ${b.name.split(' ')[0]}, recibimos tu pedido ${num} por ${usd(t.total)} (estimado). Lo estamos revisando y te confirmamos el importe final.`);
      notify(num + ':recibido:wa', num, 'WhatsApp', b.phone, `Distrilab: recibimos tu pedido ${num}. Te avisamos por acá cuando esté confirmado.`);
      notify(num + ':nuevo:equipo', num, 'Correo', 'ventas@distrilab (equipo)', `Nuevo pedido ${num} de ${b.type === 'publico' ? b.org : b.company} para revisar.`);
      if (me()) me().profile = b;
      else if ($('#mkAcc') && $('#mkAcc').checked) { S.users = S.users.filter((u) => u.email !== b.email); S.users.push({ email: b.email, pass: $('#c_pass').value, profile: b }); S.user = b.email; }
      S.cart = []; S.cartNote = ''; S.draft = null; S.cartToken = uid(); shipQuote = null; save(); submitting = false;
      location.hash = '#/ok/' + num; window.scrollTo(0, 0);
    }, 500);
  },
  login() {
    const e = $('#l_email').value.trim().toLowerCase(); const p = $('#l_pass').value; const u = S.users.find((x) => x.email === e && x.pass === p);
    if (!u) { $('#lErr').innerHTML = '<div class="alert err" style="margin-bottom:8px">Correo o contraseña incorrectos.</div>'; return; }
    S.user = u.email; save(); const next = sessionStorage.getItem('next'); sessionStorage.removeItem('next');
    location.hash = next === 'checkout' ? '#/checkout' : '#/cuenta/pedidos'; render();
  },
  logout() { S.user = null; save(); render(); },
  forgot() { const e = $('#l_email').value.trim() || 'tu correo'; toast(`Te enviamos un enlace para recuperar el acceso a ${e} (simulado).`); },
  reorder(num) { const o = S.orders.find((x) => x.num === num); o.lines.forEach((l) => { const ex = S.cart.find((c) => c.pid === l.pid && c.vid === l.vid); if (ex) ex.qty += l.qty; else S.cart.push({ pid: l.pid, vid: l.vid, qty: l.qty }); }); save(); A.openCart(); },
  toastMp() { toast('Acá se abre el link de pago de Mercado Pago (simulado).'); },
  uploadDoc() {
    const f = $('#d_file').files[0]; if (!f) { toast('Elegí un archivo'); return; }
    S.docs.unshift({ email: S.user, type: $('#d_type').value, name: f.name, status: 'En revisión', date: nowIso() });
    S.orders.filter((o) => o.buyer.email === S.user && o.com === 'Documentación pendiente').forEach((o) => hist(o, 'Cliente', `Subió documentación: ${$('#d_type').value} (${f.name}).`, true));
    save(); render(); toast('Documento enviado. El equipo lo revisa.');
  },
  docSet(i, s) { S.docs[i].status = s; S.docs[i].by = 'Agustín'; S.docs[i].at = nowIso(); save(); render(); },
  replyQuote(i) { const v = $('#qr-' + i).value.trim(); if (!v) return; const q = S.quotes[i]; q.status = 'Respondida'; q.reply = v; notify(q.num + ':respuesta', q.num, q.contact.includes('@') ? 'Correo' : 'WhatsApp', q.contact, `Cotización ${q.num}: ${v}`); save(); render(); },
  pset(id, k, v) { S.prodOv[id] = Object.assign(S.prodOv[id] || {}, { [k]: v }); save(); toast('Producto actualizado'); },
  refreshRate() {
    const c = S.cfg;
    if (c.simFail) { $('#rateMsg').innerHTML = `<div class="alert err">No se pudo obtener la cotización de Banco Nación. Se sigue usando $ ${nf2.format(c.rate)} del ${fdate(c.rateDate)}. Cargá una tasa manual si hace falta. (También se avisa al equipo por correo.)</div>`; return; }
    c.rate = r2(c.rate + (Math.random() * 8 - 2)); c.rateDate = nowIso(); c.rateMode = 'Automática'; c.rateSource = 'Banco Nación · billete vendedor';
    c.rateLog.unshift({ date: c.rateDate, value: c.rate, source: 'Banco Nación (automática)' }); save(); render(); toast('Cotización actualizada');
  },
  manualRate() { const v = parseFloat($('#manRate').value); if (!v) return; const c = S.cfg; c.rate = v; c.rateDate = nowIso(); c.rateMode = 'Manual'; c.rateSource = 'Tasa manual autorizada (Agustín)'; c.rateLog.unshift({ date: c.rateDate, value: v, source: 'Manual · Agustín' }); save(); render(); toast('Tasa manual aplicada'); },
  setFree() { const v = parseFloat($('#freeMin').value); if (!v) return; S.cfg.freeShipUsd = v; save(); render(); toast('Mínimo de envío gratis actualizado'); },
  oset(num, k, v) { const o = S.orders.find((x) => x.num === num); const old = o[k]; o[k] = v; hist(o, 'Agustín', `${{ com: 'Estado comercial', pay: 'Pago', log: 'Logística' }[k]}: ${old} → ${v}`, true); save(); render(); },
  lset(num, i, k, v) { const o = S.orders.find((x) => x.num === num); const l = o.lines[i]; const old = l[k]; l[k] = v; if (k === 'status' && v === 'Faltante') l.qtyOk = 0;
    hist(o, 'Agustín', `${l.name.slice(0, 40)}: ${k === 'qtyOk' ? 'cantidad confirmada' : 'estado'} ${old} → ${v}`); if (['Recibido'].includes(o.com)) o.com = 'En revisión'; save(); render(); },
  confirmOrder(num) {
    const o = S.orders.find((x) => x.num === num); const rate = parseFloat(String($('#cf_rate').value).replace(',', '.')) || S.cfg.rate; const ship = parseFloat($('#cf_ship').value) || 0;
    o.confirmed = { rate, shipArs: ship, date: nowIso() }; if (o.com !== 'Cancelado') o.com = 'Confirmado';
    const tb = totals(o.lines, true, (l) => BILLABLE.includes(l.status)); const pend = o.lines.filter((l) => ['A confirmar', 'Requiere habilitación'].includes(l.status)).length; const miss = o.lines.filter((l) => l.status === 'Faltante').map((l) => l.name.split(',')[0]);
    const text = `Pedido ${num} confirmado: ${usd(tb.total)} (≈ ${ars(tb.total * rate)}) + envío ${ship ? ars(ship) : 'bonificado/sin cargo'}.${miss.length ? ' Sin stock: ' + miss.join(', ') + '.' : ''}${pend ? ` ${pend} artículo(s) quedan pendientes.` : ''}${$('#cf_ask').checked ? ' Respondé “OK” para emitir la factura.' : ''}`;
    hist(o, 'Agustín', text, true); notify(num + ':confirmado:' + o.history.length, num, 'WhatsApp', o.buyer.phone, text); save(); render(); toast('Confirmación guardada y enviada');
  },
  invoice(num) {
    const o = S.orders.find((x) => x.num === num); const n = $('#iv_num').value.trim(); if (!n) { toast('Cargá el número de factura'); return; }
    const method = $('#iv_method').value; if (!o.confirmed) o.confirmed = { rate: S.cfg.rate, shipArs: o.ship.costArs || 0, date: nowIso() };
    o.invoice = { number: n, method, link: method === 'Mercado Pago' ? 'https://mpago.la/demo-' + n.slice(-4) : null, date: nowIso() }; o.pay = 'Pendiente de pago'; if (o.com !== 'Confirmado') o.com = 'Confirmado';
    const text = method === 'Mercado Pago' ? `Te enviamos la factura ${n}. Podés pagar con este link de Mercado Pago: ${o.invoice.link}` : `Te enviamos la factura ${n}. Datos para transferir: Distrilab · CBU 0000003100000000000000 · alias DISTRILAB.INSUMOS`;
    hist(o, 'Agustín', text, true); notify(num + ':factura:' + n, num, 'Correo', o.buyer.email, text); notify(num + ':factura-wa:' + n, num, 'WhatsApp', o.buyer.phone, text); save(); render(); toast('Factura registrada y enviada');
  },
  paid(num) { const o = S.orders.find((x) => x.num === num); o.pay = 'Pagado'; if (o.log === 'Sin preparar') o.log = 'En preparación'; hist(o, 'Agustín', 'Pago recibido y registrado. Preparamos tu pedido.', true); notify(num + ':pagado', num, 'WhatsApp', o.buyer.phone, `Recibimos el pago del pedido ${num}. Ya lo estamos preparando.`); save(); render(); },
  dispatch(num) { const o = S.orders.find((x) => x.num === num); o.tracking = $('#tr_num').value.trim(); o.log = 'Despachado'; hist(o, 'Depósito', 'Pedido despachado.' + (o.tracking ? ' Seguimiento: ' + o.tracking : ''), true); notify(num + ':despachado', num, 'WhatsApp', o.buyer.phone, `Tu pedido ${num} salió.${o.tracking ? ' Seguimiento: ' + o.tracking : ''}`); save(); render(); },
  sendMsg(num, ch) { const v = $('#msgTxt').value.trim(); if (!v) return; const o = S.orders.find((x) => x.num === num); hist(o, 'Agustín', v, true); notify(num + ':msg:' + uid(), num, ch, ch === 'Correo' ? o.buyer.email : o.buyer.phone, v); save(); render(); toast('Mensaje enviado'); },
};

/* ---------- secciones y funciones agregadas ---------- */
function waCartText() {
  const ls = cartLines(); if (!ls.length) return 'Hola, vengo de la web y quiero hacer una consulta.';
  return 'Hola, vengo de la web. Quiero consultar por este pedido:\n' + ls.map((l) => `• ${l.qty} × ${l.name} (${l.label}) · ${l.sku}`).join('\n');
}
function benefits() {
  return `<div class="benef"><div><b>Envío sin cargo</b><span>desde ${usd(freeMin())} + IVA</span></div><div><b>Precio por volumen</b><span>−${volPct()}% en todo el pedido desde ${usd(volMin())} + IVA</span></div><div><b>Factura A o B</b><span>empresas, instituciones y organismos</span></div></div>`;
}
function volBar(lines) {
  const net = lines.reduce((a, l) => a + (l.list || l.usd) * l.qty, 0); const min = volMin();
  if (net >= min) return `<div class="ship done volb"><b>Precio por volumen aplicado:</b> −${volPct()}% en todo el pedido.</div>`;
  return `<div class="ship volb">Te faltan <b>${usd(min - net)}</b> + IVA para el <b>precio por volumen</b> (−${volPct()}% en todo el pedido).<div class="bar"><i style="width:${Math.min(100, net / min * 100)}%"></i></div></div>`;
}
function circuit(done) {
  const st = [['Elegís productos y ves el precio', ''], ['Descargás el presupuesto', 'PDF para aprobación interna'], ['Enviás el pedido por WhatsApp', 'con la lista ya armada'], ['Te confirmamos stock, factura, pago y envío', 'por WhatsApp']];
  return `<ol class="circ">${st.map((s, i) => `<li class="${i < done ? 'ok' : i === done ? 'now' : ''}"><i>${i < done ? '✓' : i + 1}</i><span><b>${s[0]}</b>${s[1] ? ` <span class="muted">(${s[1]})</span>` : ''}</span></li>`).join('')}</ol>`;
}
function whyBox() {
  const n = CATALOG.map((p) => prod(p.id)).find((p) => p.new) || prod(CATALOG[0].id);
  return `<section class="panel why"><h2>¿Por qué Distrilab?</h2><ul><li><b>Stock propio en Río Cuarto</b><span>Despachamos a todas las provincias.</span></li><li><b>Licitaciones y alta de proveedor</b><span>Te mandamos la documentación para darnos de alta.</span></li><li><b>Productos controlados</b><span>Gestionamos SEDRONAR/RENPRE con vos.</span></li></ul>
    <div class="nov"><img src="${esc(n.img)}" alt=""><div><span class="tag">Novedad</span><b>${esc(n.name)}</b><button class="linkbtn" onclick="A.addFrom('${n.id}','${n.variants[0].id}',1);render()">Sumarlo a mi pedido →</button></div></div>
    <div class="small muted" style="margin-top:10px">¿Dudas? <a target="_blank" rel="noopener" href="${waLink('Hola, tengo una consulta.')}">WhatsApp +54 9 358 486-7666</a> · lunes a viernes de 8 a 17 h</div></section>`;
}
function homeExtra() {
  const faq = [['¿Cuánto tardan en responder?', 'El presupuesto en PDF lo descargás al instante. Cuando nos mandás el pedido por WhatsApp, te respondemos en el día hábil con stock, importe final y envío.'],
    ['¿Trabajan con licitaciones?', 'Sí. Participamos en licitaciones de hospitales y organismos públicos y te enviamos la documentación para el alta de proveedor.'],
    ['¿Facturan A o B?', 'Sí, emitimos factura según tu condición frente al IVA. También podemos facturar a otra entidad (por ejemplo, el ministerio que paga).'],
    ['¿Por qué los precios están en dólares?', 'Muchos insumos son importados. Mostramos el precio en USD y una referencia en pesos al dólar Banco Nación del día. El importe final queda fijo en la factura.'],
    ['¿Se compra por la web?', 'No. En la web armás el pedido y lo mandás por WhatsApp. Por ahí te confirmamos todo y te pasamos la factura y los datos de pago (transferencia o Mercado Pago).'],
    ['¿Qué pasa con los productos controlados?', 'Necesitamos tu inscripción vigente en SEDRONAR/RENPRE. Nos la mandás por WhatsApp; mientras tanto, el resto del pedido avanza.'],
    ['¿Hacen envíos a todo el país?', `Sí, por Andreani o con tu transporte habitual; el costo te lo confirmamos por WhatsApp. Envío sin cargo desde ${usd(freeMin())} + IVA.`]];
  return `<section class="pub" id="sector-publico"><div><span class="eyebrow dark">Sector público</span><h2>Compras para hospitales, universidades y organismos</h2><p>Descargá el presupuesto formal para tu circuito administrativo y mandanos el pedido con el número de expediente u orden de compra. Facturamos a la entidad que paga.</p>
      <div class="hbtns"><button class="btn primary" onclick="document.getElementById('catalogo').scrollIntoView({behavior:'smooth'})">Armar presupuesto</button><button class="btn" onclick="A.volume(null)">Pedir cotización por licitación</button></div></div>
      <ul><li><b>Presupuesto PDF con número</b><span>Válido 15 días, con IVA discriminado.</span></li><li><b>Factura a otra entidad</b><span>Ministerio, fundación o cooperadora.</span></li><li><b>Alta de proveedor</b><span>Te mandamos la documentación.</span></li><li><b>Expediente y OC</b><span>Van en el pedido y en la factura.</span></li></ul></section>
    <section class="faq" id="preguntas"><div><span class="eyebrow dark">Preguntas frecuentes</span><h2>Lo que más nos consultan</h2><p class="muted">¿No está tu pregunta? <a target="_blank" rel="noopener" href="${waLink('Hola, tengo una consulta.')}">Escribinos por WhatsApp</a>.</p></div>
      <div>${faq.map((f) => `<details><summary>${f[0]}</summary><p>${f[1]}</p></details>`).join('')}</div></section>`;
}
const CUITS = { '30716554329': ['Laboratorio Biocórdoba SRL', 'Responsable inscripto'], '30999253438': ['Ministerio de Salud de la Provincia de Córdoba', 'Exento'], '27284445551': ['Hospital Regional San Antonio de Padua', 'Exento'] };
function cuitOk(d) { if (!/^\d{11}$/.test(d)) return false; const m = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]; let s = 0; for (let i = 0; i < 10; i++) s += m[i] * +d[i]; let v = 11 - (s % 11); if (v === 11) v = 0; if (v === 10) v = 9; return v === +d[10]; }
function cpQuote(cp) {
  if (!/^\d{4}$/.test(cp)) return null;
  const kg = cartLines().reduce((a, l) => a + l.qty * (l.name.match(/litro/i) ? 2.8 : 0.6), 0);
  const zone = cp.startsWith('58') ? 1 : cp.startsWith('5') ? 1.25 : 1.6;
  const dom = Math.round((9800 + kg * 720) * zone / 10) * 10;
  return { dom: { cost: dom, eta: zone === 1 ? '1 a 2 días hábiles' : zone < 1.5 ? '2 a 3 días hábiles' : '3 a 5 días hábiles' }, suc: { cost: Math.round(dom * 0.72 / 10) * 10, eta: zone === 1 ? '1 a 2 días hábiles' : '3 a 6 días hábiles' }, flex: { cost: 6500, eta: 'en el día' }, rc: /^58\d\d$/.test(cp) };
}
Object.assign(A, {
  markAdded(pid) { const b = document.querySelector('#card-' + pid + ' .addb'); if (b) { b.textContent = `✓ En tu pedido (${inCart(pid)})`; b.classList.add('inc'); } },
  addFrom(pid, vid, qty) { const ex = S.cart.find((c) => String(c.pid) === String(pid) && c.vid === vid); if (ex) ex.qty += qty; else S.cart.push({ pid: prod(pid).id, vid, qty }); save(); renderHeader(); renderDrawer(); A.markAdded(pid); toast('Agregado a tu pedido'); },
  ficha(pid) {
    const p = prod(pid);
    openModal('Ficha del producto', `<div class="ficha"><div class="fim"><img src="${esc(p.img)}" alt="${esc(p.name)}"></div><div>
      <div class="meta" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="mono">${esc(p.sku)}</span>${availPill(p)}${p.controlled ? '<span class="tag ctl">Requiere habilitación SEDRONAR/RENPRE</span>' : ''}</div>
      <h2 style="margin:8px 0 4px;letter-spacing:-.02em">${esc(p.name)}</h2><div class="small muted">${cap(p.cat)}${p.sub ? ' · ' + esc(p.sub) : ''} · Entrega ${esc(p.lead)} · IVA ${String(p.iva).replace('.', ',')}%</div>
      <table class="t" style="margin-top:14px"><thead><tr><th>Presentación</th><th>Código</th><th class="right">US$ + IVA</th><th class="right">Por volumen</th><th class="right">Final con IVA</th></tr></thead><tbody>${p.variants.map((v) => `<tr><td>${esc(v.label)}</td><td class="mono">${esc(v.sku || p.sku)}</td><td class="right num"><b>${usd(v.usd)}</b></td><td class="right num" style="color:var(--green)">${usd(volPrice(v.usd))}</td><td class="right num">${usd(r2(v.usd * (1 + p.iva / 100)))}</td></tr>`).join('')}</tbody></table>
      <div class="small muted" style="margin-top:8px">Referencia en pesos: ≈ ${ars(p.variants[0].usd * S.cfg.rate)} + IVA al dólar BNA del día. Precio por volumen en pedidos desde ${usd(volMin())} + IVA.</div>
      ${p.stock === 'out' ? `<button class="btn block" style="margin-top:14px" onclick="A.volume('${p.id}')">Consultar reposición</button>` : `<div class="qtyrow" style="margin-top:14px">${p.variants.length > 1 ? `<select id="fv">${p.variants.map((v) => `<option value="${v.id}">${esc(v.label)}</option>`).join('')}</select>` : `<input type="hidden" id="fv" value="${p.variants[0].id}">`}<div class="stepper"><button onclick="A.step('fq',-1)">−</button><input id="fq" type="number" min="1" value="1"><button onclick="A.step('fq',1)">+</button></div><button class="btn green" onclick="A.addFrom('${p.id}',document.getElementById('fv').value,Math.max(1,parseInt(document.getElementById('fq').value,10)||1));document.getElementById('modal').classList.remove('open')">Agregar al pedido</button></div>`}
      <div style="margin-top:10px;display:flex;gap:14px;flex-wrap:wrap"><button class="linkbtn" onclick="A.volume('${p.id}')">Pedir precio por volumen</button><a class="linkbtn" target="_blank" rel="noopener" href="${waLink('Hola, consulto por ' + p.name + ' (' + p.sku + ').')}">Consultar por WhatsApp</a></div></div></div>`, false);
  },
  restart() { S.cart = []; S.draft = null; S.cartToken = uid(); save(); sessionStorage.setItem('recov', '1'); render(); toast('Empezamos de cero'); },
  setVol() { S.cfg.volMin = parseFloat($('#volMin').value) || 600; S.cfg.volPct = parseFloat($('#volPct').value) || 10; save(); render(); toast('Precio por volumen actualizado'); },
  ckSearch(q) {
    const box = $('#ck_res'); if (q.trim().length < 2) { box.innerHTML = ''; return; }
    const res = CATALOG.map((p) => prod(p.id)).filter((p) => matches(p, q)).slice(0, 5);
    box.innerHTML = res.length ? res.map((p) => `<button onclick="A.addFrom('${p.id}','${p.variants[0].id}',1);render()"><img src="${esc(p.img)}" alt=""><span><b>${esc(p.name)}</b><br><span class="small muted">${esc(p.variants[0].label)} · ${usd(p.variants[0].usd)} + IVA</span></span><span class="btn sm green">Sumar</span></button>`).join('')
      : '<div class="small muted" style="padding:8px">No lo encontramos: escribilo abajo en «¿No lo encontrás?» y te lo cotizamos igual.</div>';
  },
  cuit(v) {
    const d = v.replace(/\D/g, ''); const msg = $('#cuitMsg'); if (!msg || $('#noCuit').classList.contains('on')) return;
    if (d.length < 11) { msg.textContent = 'Para facturarte (A o B, según tu condición frente al IVA).'; msg.style.color = ''; return; }
    msg.textContent = 'Consultando ARCA…';
    setTimeout(() => {
      const k = CUITS[d];
      if (k) { if (!$('#c_company').value) $('#c_company').value = k[0]; $('#c_ivacond').value = k[1]; msg.innerHTML = `✓ ARCA: <b>${esc(k[0])}</b> · ${k[1]}`; msg.style.color = 'var(--green)'; }
      else if (cuitOk(d)) { msg.textContent = '✓ CUIT válido e inscripto en ARCA (consulta simulada).'; msg.style.color = 'var(--green)'; }
      else { msg.textContent = 'Ese CUIT no figura inscripto en ARCA. Revisalo; si es correcto, mandá igual el pedido y lo revisamos.'; msg.style.color = 'var(--amber)'; }
    }, 500);
  },
  ivaCond() {},
  noCuit() {
    const b = $('#noCuit'); const on = !b.classList.contains('on'); b.classList.toggle('on', on);
    $('#noCuitMsg').classList.toggle('hidden', !on); $('#cuitLbl').textContent = on ? 'DNI *' : 'CUIT *'; $('#c_cuit').placeholder = on ? '30123456' : '30-12345678-9';
    if (on) { $('#c_ivacond').value = 'Consumidor final'; const ty = document.querySelector('#c_inst'); if (ty) ty.value = 'Particular'; $('#cuitMsg').textContent = 'Factura B a consumidor final.'; $('#cuitMsg').style.color = ''; }
  },
  cpUpdate() {
    const cp = $('#c_cp') ? $('#c_cp').value.trim() : ''; const q = cpQuote(cp); const free = totals(cartLines()).net >= freeMin();
    const fmt = (k) => free ? '<b>Sin cargo</b> · tu pedido supera el mínimo de envío gratis' : `<b>${ars(k.cost)}</b> con IVA · llega en ${k.eta} desde que se confirma`;
    if ($('#andMsg')) $('#andMsg').innerHTML = q ? fmt(q.dom) : 'Poné tu código postal para ver el costo y el plazo.';
    if ($('#sucMsg')) $('#sucMsg').innerHTML = q ? fmt(q.suc) + ' · sucursal más cercana a ' + esc(cp) : 'Poné tu código postal para ver el costo.';
    if ($('#flexOpt')) $('#flexOpt').classList.toggle('hidden', !(q && q.rc));
    if (q && !free) shipQuote = { ok: true, cost: q.dom.cost, eta: q.dom.eta };
    if ($('#shipSum')) A.updShipSum();
  },
  viewAccept(num) {
    const o = S.orders.find((x) => x.num === num); const val = new Date(o.date); val.setDate(val.getDate() + 15);
    openModal('Presupuesto ' + num, docHTML({ type: 'Presupuesto', number: num, date: o.date, validity: val.toISOString(), buyer: o.buyer, lines: o.lines, rate: o.rate, ship: o.ship }) + `<div class="acc no-print"><span>¿Está todo bien? Al aceptarlo te mandamos la factura.</span><button class="btn green" onclick="A.accept('${num}')">Aceptar presupuesto</button></div>`);
  },
  accept(num) {
    const o = S.orders.find((x) => x.num === num); o.accepted = nowIso(); hist(o, 'Cliente', 'Aceptó el presupuesto desde la web.', true);
    notify(num + ':aceptado', num, 'Correo', 'ventas@distrilab (equipo)', `El cliente aceptó el presupuesto ${num}. Preparar factura.`);
    save(); $('#modal').classList.remove('open'); render(); toast('¡Listo! Aceptaste el presupuesto.');
  },
  distrib() {
    openModal('Sumate como distribuidor', `<p class="muted" style="margin-top:0">Si revendés insumos de laboratorio, dejanos tus datos y te mandamos condiciones y lista de precios para distribuidores.</p><div class="fg">${field('ds_razon', 'Razón social', '', { req: 1 })}${field('ds_cuit', 'CUIT', '', { req: 1 })}${field('ds_contact', 'Nombre y apellido', '', { req: 1 })}${field('ds_tel', 'Teléfono o WhatsApp', '', { req: 1, type: 'tel' })}${field('ds_mail', 'Email', '', { req: 1, type: 'email' })}${field('ds_zona', 'Provincia y zona donde vendés', '')}<label class="f full">¿Qué tipo de clientes atendés?<textarea id="ds_note" rows="2" placeholder="Laboratorios, hospitales, industria…"></textarea></label></div>
      <div style="margin-top:12px;display:flex;gap:8px"><button class="btn primary" onclick="A.sendDistrib()">Enviar solicitud</button><button class="btn" onclick="document.getElementById('modal').classList.remove('open')">Cancelar</button></div>`, false);
  },
  sendDistrib() {
    const r = $('#ds_razon').value.trim(); const m = $('#ds_mail').value.trim(); if (!r || !/^\S+@\S+\.\S+$/.test(m)) { toast('Completá razón social y email'); return; }
    const num = 'CV-' + String(S.seq.quote++).padStart(4, '0');
    S.quotes.unshift({ num, date: nowIso(), pid: null, vid: null, qty: 0, note: `Alta de distribuidor: ${r} · CUIT ${$('#ds_cuit').value} · ${$('#ds_contact').value} · ${$('#ds_tel').value} · ${$('#ds_zona').value}. ${$('#ds_note').value}`, contact: m, status: 'Pendiente', reply: null });
    notify(num + ':distrib', num, 'Correo', m, 'Recibimos tu solicitud para ser distribuidor de Distrilab. Te escribimos en 48 h hábiles.');
    save(); $('#modal').classList.remove('open'); toast('Solicitud enviada. Te escribimos en 48 h hábiles.');
  },
  legal(k) {
    if (k === 'arrep') {
      openModal('Botón de arrepentimiento', `<p class="muted" style="margin-top:0">Podés revocar la aceptación de una compra dentro de los 10 días corridos desde que la recibiste (Ley 24.240, art. 34 y Res. 424/2020).</p><div class="fg">${field('ar_num', 'Número de pedido', '', { req: 1, ph: 'DL-000000' })}${field('ar_mail', 'Email de la compra', '', { req: 1, type: 'email' })}<label class="f full">Motivo (opcional)<textarea id="ar_note" rows="2"></textarea></label></div><div style="margin-top:12px"><button class="btn primary" onclick="A.sendArrep()">Enviar solicitud</button></div>`, false);
      return;
    }
    if (k === 'cookies') { A.cookies(true); return; }
    openModal('Términos y condiciones', `<div class="legaltxt"><h3>Precios</h3><p>Los precios están expresados en dólares estadounidenses (USD) sin IVA. El equivalente en pesos es una referencia al dólar Banco Nación vendedor del día; el importe final se fija en la factura.</p><h3>Presupuestos</h3><p>Los presupuestos tienen validez de 15 días corridos y están sujetos a disponibilidad de stock.</p><h3>Productos controlados</h3><p>Los productos alcanzados por SEDRONAR/RENPRE se facturan solo con la inscripción vigente del comprador.</p><h3>Pagos y envíos</h3><p>Se paga por transferencia o Mercado Pago contra factura. El envío es sin cargo desde ${usd(freeMin())} + IVA; por debajo de ese monto se cotiza aparte, en pesos.</p><h3>Datos personales</h3><p>Usamos tus datos solo para gestionar tus pedidos (Ley 25.326).</p></div>`, false);
  },
  sendArrep() { const n = $('#ar_num').value.trim(); const m = $('#ar_mail').value.trim(); if (!n || !m) { toast('Completá el pedido y el email'); return; } notify('arrep:' + uid(), n, 'Correo', m, `Recibimos tu solicitud de arrepentimiento por el pedido ${n}. Código de trámite: AR-${Math.floor(Math.random() * 90000 + 10000)}.`); save(); $('#modal').classList.remove('open'); toast('Solicitud recibida. Te mandamos el código de trámite por email.'); },
  cookies(open) {
    const el = $('#cookies'); if (!el) return;
    if (open === 'ok' || open === 'min') { localStorage.setItem('dl-cookies', open); el.classList.remove('show'); toast(open === 'ok' ? 'Preferencias guardadas' : 'Solo cookies necesarias'); return; }
    el.classList.add('show');
  },
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'c_cp') A.cpUpdate();
  if (e.target.id && e.target.id.startsWith('c_') && $('#c_name')) { try { S.draft = readBuyer(); save(); } catch (err) { /* noop */ } }
});
document.addEventListener('click', (e) => { if (e.target.closest('.recov .btn')) sessionStorage.setItem('recov', '1'); });
if (!localStorage.getItem('dl-cookies')) setTimeout(() => A.cookies(), 800);

/* ---------- pedido por WhatsApp ---------- */
const WA_ICO = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.8-1.4.1-.2 0-.3 0-.5l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.1 5.1 0 0 0 1.1 2.7 11.7 11.7 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.2-.2-.5-.3Z"/></svg>';
const WA_SHIP = ['Envío a domicilio', 'Retiro en Río Cuarto', 'Mi transporte habitual', 'A convenir'];
const WA_ST = ['Recibido', 'Confirmado', 'Facturado', 'Pagado', 'Despachado', 'Cancelado'];
function waEnsure() { if (!S.waOrders) { S.waOrders = [];
  const mk = (num, days, who, items, status) => { const ls = items.map(([t, q]) => seedLine(t, q)); S.waOrders.push({ num, date: daysAgo(days), buyer: who, lines: ls, status, rate: S.cfg.rate }); };
  mk('P-000412', 0, { name: 'Mariela Sosa', org: 'Hospital Regional San Antonio de Padua', cuit: '30-99925343-8', city: 'Río Cuarto (5800)', ship: 'Envío a domicilio', notes: 'Exp. 0425-118/26' }, [['Tips amarillos sin corona', 20], ['Placas de Petri', 4], ['Ácido Clorhídrico', 2]], 'Recibido');
  mk('P-000409', 2, { name: 'Diego Paredes', org: 'Laboratorio Biocórdoba SRL', cuit: '30-71655432-9', city: 'Córdoba (5000)', ship: 'Mi transporte habitual', notes: 'Vía Cargo' }, [['Acetonitrilo HPLC', 4], ['Agua HPLC', 6]], 'Facturado');
  mk('P-000401', 6, { name: 'Lucía Ferrero', org: 'UNRC · Facultad de Agronomía', cuit: '30-58676219-9', city: 'Río Cuarto (5800)', ship: 'Retiro en Río Cuarto', notes: '' }, [['Murashige', 3], ['Agar Bacteriologico', 2]], 'Despachado');
} }
function waText(num, ls, b) {
  const t = totals(ls); const vol = ls.some((l) => l.vol); const free = t.net >= freeMin();
  const ctl = ls.filter((l) => l.controlled); const com = ls.filter((l) => !l.controlled);
  const item = (l) => `• ${l.qty} × ${l.name} — ${l.label} (cód. ${l.sku}) · ${usd(l.usd)} + IVA c/u`;
  const L = [];
  if (ctl.length) {
    L.push('Hola Distrilab, quiero hacer este pedido. Incluye productos que requieren habilitación (SEDRONAR/RENPRE).', '');
    if (com.length) { L.push('Productos comunes:'); com.forEach((l) => L.push(item(l))); L.push(''); }
    L.push('Productos que requieren habilitación:'); ctl.forEach((l) => L.push(item(l)));
  } else { L.push('Hola Distrilab, quiero hacer este pedido:', ''); ls.forEach((l) => L.push(item(l))); }
  L.push('', `Subtotal: ${usd(t.net)} + IVA${vol ? ` (precio por volumen −${volPct()}%)` : ''}`, `Total con IVA: ${usd(t.total)} (≈ ${ars(t.total * S.cfg.rate)} al dólar BNA $ ${nf2.format(S.cfg.rate)})`);
  L.push(free ? 'Envío: sin cargo (supera el mínimo)' : 'Envío: a cotizar');
  L.push(`Presupuesto N.º ${num}`);
  const d = [['Nombre', b.name], ['Institución / razón social', b.org], ['CUIT', b.cuit], ['Localidad y CP', b.city], ['Entrega', b.ship], ['Notas', b.notes], ['Productos que no encontré', b.missing]].filter((x) => x[1]);
  if (d.length) { L.push(''); d.forEach((x) => L.push(`${x[0]}: ${x[1]}`)); }
  if (ctl.length) L.push('', `Les mando por este chat la constancia de inscripción vigente (SEDRONAR/RENPRE).${com.length ? ' Mientras tanto, pueden avanzar con los productos comunes.' : ''}`);
  else L.push('', '¿Me confirman stock, importe final y envío? Gracias.');
  return L.join('\n');
}
function viewWa() {
  const lines = cartLines();
  if (!lines.length) return `<div class="panel empty">Tu carrito está vacío. <a href="#/">Volver al catálogo</a></div>`;
  const b = Object.assign({ name: '', org: '', cuit: '', city: '', ship: WA_SHIP[0], notes: '', missing: '' }, S.waProfile || {});
  const t = totals(lines); const f = (id, lbl, v, ph = '') => `<label class="f">${lbl}<input type="text" id="${id}" value="${esc(v)}" placeholder="${esc(ph)}" oninput="A.waPrev()"></label>`;
  return `<div class="sechead"><h2>Enviar pedido por WhatsApp</h2><a href="#/" class="small">← Seguir comprando</a></div>
  <div class="two"><div>
    <section class="panel"><h2><span class="n">1</span>Tu pedido</h2>${lines.map((l) => `<div class="wl"><img src="${esc(l.img)}" alt=""><div><b>${esc(l.name)}</b><div class="small muted">${l.qty} × ${esc(l.label)} · <span class="mono">${esc(l.sku)}</span></div></div><span class="num"><b>${usd(l.usd * l.qty)}</b><span class="small muted"> + IVA</span></span></div>`).join('')}
      <div class="small" style="margin-top:10px"><button class="linkbtn" onclick="A.openCart()">Editar cantidades</button> · <a href="#/" class="small">Sumar más productos</a></div>
      <div class="search ckq" style="margin-top:12px"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="ck_q" type="search" placeholder="Buscá y sumá otro producto" oninput="A.ckSearch(this.value)" autocomplete="off"></div><div id="ck_res" class="ckres"></div></section>
    <section class="panel"><h2><span class="n">2</span>Tus datos <span class="small muted" style="font-weight:500">(opcional, los sumamos al mensaje)</span></h2>
      <div class="fg">${f('w_name', 'Nombre y apellido', b.name)}${f('w_org', 'Institución o razón social', b.org, 'Ej.: Hospital Regional, Laboratorio X')}${f('w_cuit', 'CUIT', b.cuit, '30-12345678-9')}${f('w_city', 'Localidad y código postal', b.city, 'Ej.: Río Cuarto (5800)')}
      <label class="f">Entrega<select id="w_ship" onchange="A.waPrev()">${WA_SHIP.map((x) => `<option ${b.ship === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>${f('w_notes', 'Notas (expediente, OC, horario…)', b.notes)}
      <label class="f full">¿No encontrás algún producto? Escribilo acá<textarea id="w_missing" rows="2" oninput="A.waPrev()" placeholder="Ej.: 500 tubos con EDTA, marca preferida…">${esc(b.missing || '')}</textarea></label></div>
      <label class="chk small" style="margin-top:12px"><input type="checkbox" id="w_save" checked> Recordar mis datos en este dispositivo para el próximo pedido</label></section>
  </div>
  <aside class="sticky"><section class="panel"><h2>Así llega tu mensaje</h2>${lines.some((l) => l.controlled) ? '<div class="warn" style="margin-bottom:10px">Tu pedido tiene productos que requieren habilitación: el mensaje los separa y avisa que vas a mandar la constancia SEDRONAR/RENPRE por el chat.</div>' : ''}<div class="wabub" id="waPrev"></div>
    ${totRows(t, S.cfg.rate, { ship: `<span>Envío</span><span class="right">${t.net >= freeMin() ? 'Sin cargo' : 'A cotizar'}</span>` })}
    <button class="btn wa block lg" style="margin-top:14px" onclick="A.waSend()">${WA_ICO} Enviar por WhatsApp</button>
    <button class="btn block" style="margin-top:8px" onclick="A.budget()">Descargar presupuesto (PDF)</button>
    <div class="small muted" style="margin-top:10px">Se abre WhatsApp con el mensaje armado: solo tocás enviar. No se cobra nada en la web: te confirmamos stock, factura y pago por WhatsApp.</div></section>
    <section class="panel"><h2>Qué sigue</h2>${circuit(2)}</section></aside></div>`;
}
function waBuyer() { const g = (id) => ($('#' + id) ? $('#' + id).value.trim() : ''); return { name: g('w_name'), org: g('w_org'), cuit: g('w_cuit'), city: g('w_city'), ship: g('w_ship'), notes: g('w_notes'), missing: g('w_missing') }; }
function viewSent(num) {
  waEnsure(); const o = S.waOrders.find((x) => x.num === num); if (!o) return '<div class="panel">Pedido no encontrado.</div>';
  const link = waLink(waText(o.num, o.lines, o.buyer));
  return `<div style="max-width:720px;margin:10px auto"><section class="panel" style="text-align:center;padding:36px"><div class="okic">${WA_ICO}</div><h2 style="justify-content:center;font-size:1.5rem">Te abrimos WhatsApp con tu pedido ${esc(num)}</h2>
    <p class="muted">Tocá <b>enviar</b> en WhatsApp para que nos llegue. Te respondemos en el día hábil con stock, importe final y envío.</p>
    <div class="hbtns" style="justify-content:center;margin-top:16px"><a class="btn wa lg" target="_blank" rel="noopener" href="${link}">${WA_ICO} ¿No se abrió? Abrir WhatsApp</a><button class="btn lg" onclick="A.waDoc('${num}')">Descargar presupuesto</button></div>
    <div style="text-align:left;margin-top:22px">${circuit(3)}</div><div style="margin-top:18px"><a href="#/">← Volver al catálogo</a></div></section></div>`;
}
function adminWa() {
  waEnsure(); const k = (s) => S.waOrders.filter((o) => o.status === s).length;
  return `<div class="kpis"><div class="kpi"><b>${k('Recibido')}</b><span>Pedidos nuevos por responder</span></div><div class="kpi"><b>${k('Confirmado') + k('Facturado')}</b><span>Esperando pago</span></div><div class="kpi"><b>${k('Pagado')}</b><span>Para despachar</span></div><div class="kpi"><b>${S.waOrders.length}</b><span>Pedidos registrados</span></div></div>
  <div class="note" style="margin-bottom:12px">Cada vez que un cliente toca «Enviar por WhatsApp», el pedido queda registrado acá con su presupuesto. La conversación sigue en el WhatsApp de Distrilab.</div>
  <section class="panel" style="padding:8px 14px"><table class="t"><thead><tr><th>Presupuesto</th><th>Fecha</th><th>Cliente</th><th>Productos</th><th class="right">Total US$</th><th>Estado</th><th></th></tr></thead><tbody>
  ${S.waOrders.map((o) => { const t = totals(o.lines); return `<tr><td><b>${esc(o.num)}</b>${o.lines.some((l) => l.controlled) ? ' <span class="tag ctl">Habilitación</span>' : ''}</td><td>${fdate(o.date)}</td><td>${esc(o.buyer.org || o.buyer.name || 'Sin datos')}<div class="small muted">${esc(o.buyer.name || '')}${o.buyer.city ? ' · ' + esc(o.buyer.city) : ''}</div></td><td>${o.lines.length}</td><td class="right num">${nf2.format(t.total)}</td>
    <td><select onchange="A.waSet('${o.num}',this.value)">${WA_ST.map((s) => `<option ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></td><td style="white-space:nowrap"><button class="btn sm" onclick="A.waMsg('${o.num}')">Mensaje</button> <button class="btn sm wa" onclick="A.waReply('${o.num}')">Responder</button> <button class="btn sm" onclick="A.waDoc('${o.num}')">PDF</button></td></tr>`; }).join('')}</tbody></table></section>`;
}
Object.assign(A, {
  waPrev() { const el = $('#waPrev'); if (el) el.textContent = waText('P-' + String(Math.max(S.seq.budget, 412) + 1).padStart(6, '0'), cartLines(), waBuyer()); },
  waSend() {
    waEnsure(); const lines = cartLines(); if (!lines.length) return; const b = waBuyer();
    if ($('#w_save').checked) S.waProfile = Object.assign({}, b, { missing: '' }); else S.waProfile = null;
    S.seq.budget = Math.max(S.seq.budget, 412); const num = 'P-' + String(++S.seq.budget).padStart(6, '0');
    S.waOrders.unshift({ num, date: nowIso(), buyer: b, lines, status: 'Recibido', rate: S.cfg.rate });
    const link = waLink(waText(num, lines, b));
    S.cart = []; S.cartNote = ''; S.cartToken = uid(); save();
    window.open(link, '_blank', 'noopener');
    location.hash = '#/enviado/' + num;
  },
  waDoc(num) { waEnsure(); const o = S.waOrders.find((x) => x.num === num); const val = new Date(o.date); val.setDate(val.getDate() + 15);
    const b = o.buyer; openModal('Presupuesto ' + num, docHTML({ type: 'Presupuesto', number: num, date: o.date, validity: val.toISOString(), buyer: b.name || b.org ? { name: b.name || '—', email: '', phone: '', type: 'empresa', company: b.org || b.name, cuit: b.cuit || '—', ivaCond: '', billOther: false } : null, lines: o.lines, rate: { value: o.rate, date: o.date, source: 'Banco Nación, billete vendedor' } })); },
  waMsg(num) { waEnsure(); const o = S.waOrders.find((x) => x.num === num); openModal('Mensaje recibido · ' + num, `<div class="wabub">${esc(waText(o.num, o.lines, o.buyer))}</div>`, false); },
  waReply(num) {
    waEnsure(); const o = S.waOrders.find((x) => x.num === num); const t = totals(o.lines); const ctl = o.lines.filter((l) => l.controlled); const n = (o.buyer.name || '').split(' ')[0];
    const txt = ctl.length ? `Hola${n ? ' ' + n : ''}, recibimos tu pedido ${num}.\n\nIncluye productos que requieren habilitación SEDRONAR/RENPRE:\n${ctl.map((l) => `• ${l.qty} × ${l.name}`).join('\n')}\n\nPara continuar, envianos por este chat la constancia de inscripción vigente. Apenas la validemos, seguimos con la venta.`
      : `Hola${n ? ' ' + n : ''}, gracias por tu pedido ${num}.\n\nTenemos stock de todos los productos. Total: ${usd(t.net)} + IVA (${usd(t.total)} con IVA).\nTe enviamos la factura y los datos de pago (transferencia o Mercado Pago). Con el pago acreditado despachamos.\n\n¿Confirmamos?`;
    openModal(ctl.length ? 'Respuesta: solicitar permiso · ' + num : 'Respuesta: proceder con la venta · ' + num, `<div class="${ctl.length ? 'warn' : 'alert ok'}" style="margin-bottom:10px">${ctl.length ? 'El pedido tiene productos con permiso: se solicita la habilitación.' : 'Todos los productos son normales: se procede con la venta.'}</div><div class="wabub" id="replyTxt">${esc(txt)}</div><button class="btn wa" onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('replyTxt').textContent);toast('Respuesta copiada: pegala en el chat del cliente')">Copiar respuesta</button>`, false);
  },
  waSet(num, s) { waEnsure(); S.waOrders.find((x) => x.num === num).status = s; save(); toast(`${num}: ${s}`); },
});

window.A = A;

/* ---------- init ---------- */
load();
setupSearch();
$('#openCart').onclick = A.openCart;
$('#overlay').onclick = A.closeCart;
$('#mClose').onclick = () => $('#modal').classList.remove('open');
$('#mPrint').onclick = () => window.print();
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') $('#modal').classList.remove('open'); });
$('#resetDemo').onclick = () => { localStorage.removeItem(KEY); load(); F = { cat: null, sub: null, special: null, q: '', hl: null }; location.hash = '#/'; render(); toast('Demo reiniciada'); };
document.addEventListener('input', (e) => { if (e.target.id === 'c_cp' || e.target.id === 'c_transp') { shipQuote = null; if ($('#shipSum')) A.updShipSum(); } });
window.addEventListener('hashchange', () => { A.closeCart(); if (route()[0]) { F.q = ''; $('#q').value = ''; } render(); window.scrollTo(0, 0); });
render();
