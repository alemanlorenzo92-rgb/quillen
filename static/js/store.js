'use strict';

window.DL = (() => {
  const { esc, usd, ars, num2, fdate, cap, req, toast, openModal, closeModal, STOCK_LABELS } = window.API;

  const WA_ICO =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.8-1.4.1-.2 0-.3 0-.5l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.1 5.1 0 0 0 1.1 2.7 11.7 11.7 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.2-.2-.5-.3Z"/></svg>';
  const WA_SHIP_OPTIONS = ['Envío a domicilio', 'Retiro en Río Cuarto', 'Mi transporte habitual', 'A convenir'];

  const state = {
    products: [],
    categories: [],
    config: null,
    cart: [], // [{product_id, variant_id, quantity}] — authoritative totals always calculated by backend!
    pricing: null,
    pricingError: null,
    pricingSeq: 0,
    filter: { cat: null, sub: null, special: null, q: '', hl: null },
    idempotencyKey: genKey(),
    lastOrder: null,
    submitting: false,
  };

  const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
  const fmtQtyLabel = (qty, label) => (/^[x×]\s/i.test(String(label || '').trim()) ? `${qty} u. · ${label}` : `${qty} × ${label}`);

  function genKey() {
    return 'ord-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  // Only device convenience for cart line IDs & optional form memory (never business DB!)
  function loadDevicePrefs() {
    try {
      const savedCart = JSON.parse(sessionStorage.getItem('dl_cart_items') || '[]');
      if (Array.isArray(savedCart)) state.cart = savedCart.filter((x) => x.product_id && x.quantity > 0);
    } catch {
      state.cart = [];
    }
  }

  function saveCartSession() {
    sessionStorage.setItem('dl_cart_items', JSON.stringify(state.cart));
  }

  function loadRememberedBuyer() {
    try {
      return JSON.parse(localStorage.getItem('dl_device_buyer') || '{}') || {};
    } catch {
      return {};
    }
  }

  function saveRememberedBuyer(b, remember) {
    if (remember) localStorage.setItem('dl_device_buyer', JSON.stringify(b));
    else localStorage.removeItem('dl_device_buyer');
  }

  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function matches(p, q) {
    const words = norm(q).split(/\s+/).filter(Boolean);
    const hay = norm(
      `${p.name} ${p.sku} ${p.subcategory} ${p.category} ${(p.variants || []).map((v) => v.label + ' ' + v.sku).join(' ')}`
    );
    return words.every((w) => hay.includes(w));
  }

  function getProd(id) {
    return state.products.find((p) => Number(p.id) === Number(id));
  }

  function inCartQty(pid) {
    return state.cart.filter((c) => Number(c.product_id) === Number(pid)).reduce((a, c) => a + c.quantity, 0);
  }

  function waBase() {
    return (state.config && state.config.whatsapp_number) || '5493584867666';
  }

  function waLink(text) {
    return `https://wa.me/${waBase()}?text=${encodeURIComponent(text)}`;
  }

  function route() {
    return (location.hash.replace(/^#\/?/, '') || '').split('/').filter(Boolean);
  }

  async function refreshCatalog() {
    const [catData, cats] = await Promise.all([req('/api/catalog'), req('/api/categories')]);
    state.products = catData.products || [];
    state.config = catData.config;
    state.categories = cats || [];
    updateGlobalChrome();
    await syncPricing();
  }

  function syncCardButtons() {
    document.querySelectorAll('article.card').forEach((card) => {
      const pid = Number((card.id || '').replace('card-', ''));
      const btn = card.querySelector('.addb');
      if (!pid || !btn) return;
      const qtyIn = inCartQty(pid);
      btn.textContent = qtyIn ? `✓ En pedido (${qtyIn})` : 'Agregar';
      btn.classList.toggle('inc', qtyIn > 0);
    });
  }

  async function syncPricing() {
    const seq = ++state.pricingSeq;
    syncCardButtons();
    if (!state.cart.length) {
      state.pricing = null;
      state.pricingError = null;
      renderHeader();
      renderDrawer();
      return null;
    }
    try {
      const res = await req('/api/pricing/calculate', {
        method: 'POST',
        body: { items: state.cart },
      });
      if (seq !== state.pricingSeq) return null;
      state.pricing = res;
      state.pricingError = null;
    } catch (err) {
      if (seq !== state.pricingSeq) return null;
      state.pricing = null;
      state.pricingError = err.message || 'No se pudo calcular el carrito. Revisá los artículos.';
      toast(state.pricingError);
    }
    renderHeader();
    renderDrawer();
    return state.pricing;
  }

  function updateGlobalChrome() {
    const cfg = state.config;
    if (!cfg) return;
    document.getElementById('tbFree').textContent = `${usd(cfg.free_shipping_min_usd)} + IVA`;
    document.getElementById('tbRate').textContent = `Dólar BNA $ ${num2(cfg.exchange_rate.rate_ars)}`;
    document.getElementById('fSubtitle').textContent = `${cfg.business_subtitle}. ${cfg.business_address}.`;
    document.getElementById('fHours').textContent = `${cfg.business_address} · ${cfg.business_hours}`;
    const waHref = `https://wa.me/${cfg.whatsapp_number}`;
    ['fWa1', 'fWa2'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.href = waHref;
        el.textContent = `WhatsApp ${cfg.whatsapp_display}`;
      }
    });
    ['fMail1', 'fMail2'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.href = `mailto:${cfg.business_email}`;
        el.textContent = cfg.business_email;
      }
    });
  }

  function renderCats() {
    const f = state.filter;
    const chips = [
      `<button class="chip ${!f.cat && !f.special && !f.q ? 'on' : ''}" onclick="DL.filter(null)">Todo (${state.products.length})</button>`,
      `<button class="chip ${f.special === 'new' ? 'on' : ''}" onclick="DL.filter('new')">Novedades</button>`,
      `<button class="chip offer ${f.special === 'offer' ? 'on' : ''}" onclick="DL.filter('offer')">Ofertas</button>`,
      `<button class="chip ctl ${f.special === 'controlled' ? 'on' : ''}" onclick="DL.filter('controlled')">Controlados</button>`,
    ].concat(
      state.categories.map(
        (c) => `<button class="chip ${f.cat === c.name ? 'on' : ''}" data-cat="${esc(c.name)}" onclick="DL.filter('cat',this.dataset.cat)">${esc(cap(c.name))} (${c.product_count})</button>`
      )
    );
    document.getElementById('cats').innerHTML = chips.join('');
  }

  function renderHeader() {
    const count = state.cart.reduce((a, c) => a + c.quantity, 0);
    document.getElementById('cartCount').textContent = count;
    const [r] = route();
    const isAdmin = r === 'admin';
    document.getElementById('vsClient').classList.toggle('on', !isAdmin);
    document.getElementById('vsAdmin').classList.toggle('on', isAdmin);
    document.getElementById('cats').classList.toggle('hidden', isAdmin);
    document.getElementById('waFloat').classList.toggle('hidden', isAdmin || r === 'checkout' || r === 'enviado');
    document.getElementById('searchBox').classList.toggle('hidden', isAdmin);

    const waPrompt = state.pricing && state.pricing.lines.length
      ? 'Hola Distrilab, consulto por estos productos:\n' + state.pricing.lines.map((l) => `• ${l.quantity} × ${l.product_name} (${l.variant_label}) · cód. ${l.sku}`).join('\n')
      : 'Hola Distrilab, vengo de la web y quiero hacer una consulta.';
    document.getElementById('waFloat').href = waLink(waPrompt);

    const bar = document.getElementById('barra');
    const showBar = !isAdmin && r !== 'checkout' && r !== 'enviado' && state.pricing && state.pricing.lines.length > 0;
    bar.classList.toggle('show', !!showBar);
    document.body.classList.toggle('hasbar', !!showBar);
    if (showBar) {
      const p = state.pricing;
      bar.innerHTML = `<div class="bw">
        <span><b>Tu pedido</b> · ${count} unidad${count > 1 ? 'es' : ''} · <b class="num">${usd(p.net_usd)}</b> + IVA${p.volume_discount_applied ? ` · <span class="volok">volumen −${p.volume_discount_pct}%</span>` : ''}</span>
        <span>
          <button class="btn sm light" onclick="DL.openCart()">Ver detalle</button>
          <button class="btn sm wa" onclick="DL.goCheckout()">Enviar por WhatsApp</button>
        </span>
      </div>`;
    }
    if (!isAdmin) renderCats();
  }

  function availPill(stock) {
    return `<span class="avail ${stock}" title="${STOCK_LABELS[stock] || stock}">${STOCK_LABELS[stock] || stock}</span>`;
  }

  function cardPriceHtml(p, v) {
    const rate = state.config.exchange_rate.rate_ars;
    const volPct = state.config.volume_discount_pct || 0;
    const volUnit = r2(v.price_usd * (1 - volPct / 100));
    const withIva = r2(v.price_usd * (1 + p.iva_rate / 100));
    const compare = p.is_offer ? (p.offer_compare_usd || r2(v.price_usd / 0.85)) : null;
    return `
      ${compare ? `<s class="antes num">${usd(compare)}</s>` : ''}
      <b class="num">${usd(v.price_usd)}</b> <span class="small muted">+ IVA ${String(p.iva_rate).replace('.', ',')}%</span>
      ${volPct > 0 ? `<span class="vol num">por volumen ${usd(volUnit)}</span>` : ''}
      <span class="ars num">final ${usd(withIva)} con IVA · ≈ ${ars(withIva * rate)}</span>`;
  }

  function productCard(p) {
    const v = p.variants[0];
    if (!v) return '';
    const sel =
      p.variants.length > 1
        ? `<select id="v-${p.id}" onchange="DL.onVariantChange(${p.id})" aria-label="Presentación">${p.variants
            .map((x) => `<option value="${x.id}">${esc(x.label)} · ${usd(x.price_usd)}</option>`)
            .join('')}</select>`
        : `<div class="small muted">Presentación: <b>${esc(v.label)}</b></div>`;

    const tags = [
      p.is_new ? '<span class="tag">Nuevo</span>' : '',
      p.is_offer ? '<span class="tag off">Oferta</span>' : '',
      p.is_controlled ? '<span class="tag ctl">SEDRONAR / RENPRE</span>' : '',
    ].join('');

    const qtyIn = inCartQty(p.id);
    const action =
      p.stock_status === 'out'
        ? `<button class="btn block" onclick="DL.openVolumeModal(${p.id})">Consultar reposición</button>`
        : `<div class="stepper"><button onclick="DL.step('q-${p.id}',-1)" aria-label="Menos">−</button><input id="q-${p.id}" type="number" min="1" value="1" aria-label="Cantidad"><button onclick="DL.step('q-${p.id}',1)" aria-label="Más">+</button></div>
           <button class="btn green block addb ${qtyIn ? 'inc' : ''}" onclick="DL.addToCart(${p.id})">${qtyIn ? `✓ En pedido (${qtyIn})` : 'Agregar'}</button>`;

    return `<article class="card ${Number(state.filter.hl) === p.id ? 'hl' : ''}" id="card-${p.id}">
      <div class="im" onclick="DL.openFicha(${p.id})">
        <div class="tags">${tags}</div>
        <img loading="lazy" src="${esc(p.image_url || '/static/logo.png')}" alt="${esc(p.name)}" onerror="this.onerror=null;this.classList.add('noimg');this.src='/static/logo.png'">
      </div>
      <div class="bd">
        <div class="meta"><span class="mono">${esc(p.sku)}</span>${availPill(p.stock_status)}</div>
        <h3>${esc(p.name)}</h3>
        <div class="lead">Entrega ${esc(p.lead_time)} · <button class="linkbtn" onclick="DL.openFicha(${p.id})">Ver ficha</button></div>
        ${sel}
        <div class="price" id="pr-${p.id}">${cardPriceHtml(p, v)}</div>
        <div class="qtyrow">${action}</div>
        ${p.stock_status !== 'out' ? `<button class="linkbtn" onclick="DL.openVolumeModal(${p.id})">Pedir precio por volumen</button>` : ''}
      </div>
    </article>`;
  }

  function viewCatalog() {
    const f = state.filter;
    const cfg = state.config;
    let list = state.products.slice();
    let title = 'Todos los productos';
    if (f.q) {
      list = list.filter((p) => matches(p, f.q));
      title = `Resultados para “${esc(f.q)}”`;
    } else if (f.special === 'new') {
      list = list.filter((p) => p.is_new);
      title = 'Novedades';
    } else if (f.special === 'offer') {
      list = list.filter((p) => p.is_offer);
      title = 'Ofertas';
    } else if (f.special === 'controlled') {
      list = list.filter((p) => p.is_controlled);
      title = 'Productos controlados (SEDRONAR/RENPRE)';
    } else if (f.cat) {
      list = list.filter((p) => p.category === f.cat);
      title = cap(f.cat);
      if (f.sub) list = list.filter((p) => p.subcategory === f.sub);
    }

    const subs = f.cat && !f.q ? [...new Set(state.products.filter((p) => p.category === f.cat).map((p) => p.subcategory).filter(Boolean))] : [];
    const showBand = !f.q && !f.cat && !f.special;
    const imgByExt = (ext) => {
      const found = state.products.find((p) => String(p.external_id) === String(ext)) || state.products[0];
      return esc((found && found.image_url) || '/static/logo.png');
    };
    const catImgMap = {
      'MATERIAL DE VIDRIO': '2186',
      'MATERIAL PLÁSTICO': '190',
      QUÍMICA: '158',
      'MEDIOS DE CULTIVO': '142',
    };

    const faq = [
      ['¿Cuánto tardan en responder?', 'El presupuesto formal en PDF lo descargás al instante con número único. Cuando enviás el pedido por WhatsApp, te respondemos en el día hábil con confirmación de stock, importe final y envío.'],
      ['¿Trabajan con licitaciones y sector público?', 'Sí. Participamos en licitaciones de hospitales, universidades y organismos públicos y te enviamos la documentación para alta de proveedor.'],
      ['¿Facturan A o B?', 'Sí, emitimos Factura A o B según tu condición frente al IVA. También podemos facturar a nombre de otra entidad pagadora (ministerio, cooperadora o fundación).'],
      ['¿Por qué los precios están en dólares?', 'Muchos insumos y reactivos son importados. Mostramos precios en USD + IVA y referencia en pesos al dólar vendedor BNA del día. El importe final queda fijo en la factura.'],
      ['¿Se cobra en la web?', 'No. En la web armás el pedido, descargás el presupuesto PDF y lo enviás por WhatsApp. El equipo confirma stock y te envía la factura con los datos de transferencia o Mercado Pago.'],
      ['¿Cómo funcionan los productos controlados (SEDRONAR/RENPRE)?', 'Los productos controlados se identifican claramente en catálogo, carrito y pedido. Te solicitamos la constancia de inscripción vigente; mientras tanto, los productos comunes del mismo pedido pueden avanzar normalmente.'],
      ['¿Hacen envíos a todo el país?', `Sí, por Andreani o tu transporte habitual; el costo se coordina por WhatsApp. Envío sin cargo desde ${usd(cfg.free_shipping_min_usd)} + IVA.`],
    ];

    return `
      ${showBand ? `
      <section class="hero2">
        <div class="hx">
          <span class="eyebrow"><i></i>Precios del día · Dólar BNA $ ${num2(cfg.exchange_rate.rate_ars)}</span>
          <h1>Insumos de laboratorio, <em>cotizados al instante.</em></h1>
          <p>Elegí productos, descargá el presupuesto formal en PDF para tu aprobación interna y envianos el pedido por WhatsApp con un toque. Confirmamos stock, factura y envío por ahí.</p>
          <div class="hchips">
            <span>Precios a la vista</span>
            <span>Presupuesto PDF numerado</span>
            <span>Factura A o B</span>
            <span>Envío gratis desde ${usd(cfg.free_shipping_min_usd)} + IVA</span>
            <span>Precio por volumen −${cfg.volume_discount_pct}%</span>
            <span>Válido ${cfg.budget_validity_days} días</span>
          </div>
          <div class="hbtns">
            <button class="btn primary lg" onclick="document.getElementById('catalogo').scrollIntoView({behavior:'smooth'})">Ver productos y precios ↓</button>
            <a class="btn light lg" target="_blank" rel="noopener" href="${waLink('Hola Distrilab, vengo de la web y quiero hacer una consulta.')}">¿Dudas? WhatsApp</a>
          </div>
          <p class="hsub">¿Revendés o distribuís? <button class="linkbtn" onclick="DL.openDistribModal()">Sumate como distribuidor →</button></p>
          <div class="hstats">
            <div><b>${state.products.length}</b><span>productos con precio</span></div>
            <div><b>${usd(cfg.free_shipping_min_usd)}</b><span>envío gratis + IVA</span></div>
            <div><b>A o B</b><span>empresas y sector público</span></div>
          </div>
        </div>
        <div class="hvis" aria-hidden="true">
          <div class="tile t1"><img src="${imgByExt('2191')}" alt=""></div>
          <div class="tile t2"><img src="${imgByExt('190')}" alt=""></div>
          <div class="tile t3"><img src="${imgByExt('158')}" alt=""></div>
          <div class="qcard">
            <div class="ok"><i>✓</i>Presupuesto PDF listo</div>
            <div class="r"><span>IVA 21% y 10,5%</span><b>Discriminado</b></div>
            <div class="r"><span>Dólar BNA</span><span>$ ${num2(cfg.exchange_rate.rate_ars)}</span></div>
          </div>
        </div>
      </section>
      <section class="how">
        <div><span class="k">1</span><p style="margin:0"><b>Elegí y mirá el precio</b><span>USD + IVA y referencia en pesos al dólar BNA</span></p></div>
        <div><span class="k">2</span><p style="margin:0"><b>Descargá el presupuesto PDF</b><span>Numerado y válido ${cfg.budget_validity_days} días para aprobación interna</span></p></div>
        <div><span class="k">3</span><p style="margin:0"><b>Enviá el pedido por WhatsApp</b><span>Queda guardado y se arma el mensaje completo</span></p></div>
        <div><span class="k">4</span><p style="margin:0"><b>Confirmamos y despachamos</b><span>Stock, factura A/B, pago y envío coordinado</span></p></div>
      </section>
      <section class="cattiles">
        ${state.categories.slice(0, 4).map((c) => `
          <button class="ctile" data-cat="${esc(c.name)}" onclick="DL.filter('cat',this.dataset.cat)">
            <b>${esc(cap(c.name))}</b>
            <span>${c.product_count} productos</span>
            <img src="${imgByExt(catImgMap[c.name] || '2191')}" alt="">
            <span class="arr">→</span>
          </button>`).join('')}
      </section>` : ''}

      <div class="sechead" id="catalogo">
        <h2>${title} <span class="muted small">(${list.length})</span></h2>
        ${f.q || f.cat || f.special ? '<button class="btn sm" onclick="DL.filter(null)">Ver todo</button>' : ''}
      </div>
      ${subs.length ? `<div class="subchips"><button class="chip ${!f.sub ? 'on' : ''}" onclick="DL.setSub(null)">Todas</button>${subs.map((s) => `<button class="chip ${f.sub === s ? 'on' : ''}" data-sub="${esc(s)}" onclick="DL.setSub(this.dataset.sub)">${esc(s)}</button>`).join('')}</div>` : ''}
      ${list.length ? `<div class="grid">${list.map(productCard).join('')}</div>` : `
        <div class="empty panel">
          <b style="color:var(--text);font-size:1.05rem">No encontramos ese producto.</b>
          <p>Probá con otra palabra o código, consultanos por WhatsApp o dejanos tu pedido por escrito y te lo cotizamos.</p>
          <div class="hbtns" style="justify-content:center">
            <a class="btn green" target="_blank" rel="noopener" href="${waLink('Hola, busco ' + (f.q || 'un insumo') + ' y no lo encontré en el catálogo web.')}">Pedilo por WhatsApp</a>
            <button class="btn" onclick="DL.openVolumeModal(null)">Dejar consulta por escrito</button>
          </div>
        </div>`}

      ${showBand ? `
      <section class="pub" id="sector-publico">
        <div>
          <span class="eyebrow dark">Sector público</span>
          <h2>Compras para hospitales, universidades y organismos</h2>
          <p>Descargá el presupuesto formal en PDF con número único para tu circuito administrativo y enviá el pedido con expediente u orden de compra. Facturamos a la entidad pagadora.</p>
          <div class="hbtns">
            <button class="btn primary" onclick="document.getElementById('catalogo').scrollIntoView({behavior:'smooth'})">Armar presupuesto</button>
            <button class="btn" onclick="DL.openVolumeModal(null)">Cotización por licitación</button>
          </div>
        </div>
        <ul>
          <li><b>Presupuesto PDF con número</b><span>Válido ${cfg.budget_validity_days} días, IVA 21% y 10,5% discriminado.</span></li>
          <li><b>Factura a otra entidad</b><span>Ministerio, cooperadora o fundación.</span></li>
          <li><b>Alta de proveedor</b><span>Enviamos toda la documentación requerida.</span></li>
          <li><b>Expediente y OC</b><span>Incluidos en el presupuesto y el pedido.</span></li>
        </ul>
      </section>
      <section class="faq" id="preguntas">
        <div>
          <span class="eyebrow dark">Preguntas frecuentes</span>
          <h2>Lo que más nos consultan</h2>
          <p class="muted">¿Tenés otra duda? <a target="_blank" rel="noopener" href="${waLink('Hola Distrilab, tengo una consulta.')}">Escribinos por WhatsApp</a>.</p>
        </div>
        <div>${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>
      </section>` : ''}`;
  }

  function shipProgressHtml(p) {
    const pct = p.free_shipping_min_usd > 0 ? Math.min(100, (p.net_usd / p.free_shipping_min_usd) * 100) : 100;
    return p.free_shipping_qualified
      ? `<div class="ship done"><b>Tenés envío gratis.</b> Superaste ${usd(p.free_shipping_min_usd)} + IVA.<div class="bar"><i style="width:100%"></i></div></div>`
      : `<div class="ship">Te faltan <b>${usd(p.free_shipping_missing_usd)}</b> + IVA para el envío gratis. También podés enviar el pedido abonando el flete.<div class="bar"><i style="width:${pct}%"></i></div></div>`;
  }

  function volProgressHtml(p) {
    if (!state.config || state.config.volume_discount_pct <= 0) return '';
    const pct = p.volume_discount_min_usd > 0 ? Math.min(100, (p.subtotal_list_usd / p.volume_discount_min_usd) * 100) : 100;
    return p.volume_discount_applied
      ? `<div class="ship done"><b>Precio por volumen aplicado:</b> −${p.volume_discount_pct}% en todo el pedido (ahorro ${usd(p.volume_discount_usd)} s/IVA).</div>`
      : `<div class="ship">Te faltan <b>${usd(p.volume_discount_missing_usd)}</b> + IVA para activar el <b>precio por volumen</b> (−${state.config.volume_discount_pct}%).<div class="bar"><i style="width:${pct}%"></i></div></div>`;
  }

  function totalsHtml(p, extraShip = '') {
    const ivaRows = Object.entries(p.iva_breakdown || {})
      .sort((a, b) => Number(b[0]) - Number(a[0]))
      .map(([k, info]) => `<span>IVA ${String(k).replace('.', ',')}% <span class="muted small">s/ ${usd(info.net_usd)}</span></span><span class="num right">${usd(info.iva_usd)}</span>`)
      .join('');
    return `<div class="tot">
      ${p.volume_discount_applied ? `<span>Subtotal lista s/IVA</span><span class="num right">${usd(p.subtotal_list_usd)}</span><span style="color:var(--green)">Descuento volumen (−${p.volume_discount_pct}%)</span><span class="num right" style="color:var(--green)">−${usd(p.volume_discount_usd)}</span>` : ''}
      <span>Subtotal neto sin IVA</span><span class="num right">${usd(p.net_usd)}</span>
      ${ivaRows}
      <span class="big">Total</span><span class="big num right">${usd(p.total_usd)}</span>
      <span class="muted">Equivalente estimado</span><span class="muted num right">${ars(p.total_ars_ref)}</span>
      ${extraShip}
    </div>`;
  }

  function renderDrawer() {
    const p = state.pricing;
    const cfg = state.config;
    const hasPricing = p && p.lines && p.lines.length > 0;
    const hasRawCart = state.cart.length > 0;

    let bodyHtml = '';
    if (hasPricing) {
      bodyHtml = `
        ${shipProgressHtml(p)}
        ${volProgressHtml(p)}
        ${p.lines.map((l, idx) => `
          <div class="line">
            <img src="${esc(l.image_url || '/static/logo.png')}" alt="">
            <div>
              <div class="nm">${esc(l.product_name)}</div>
              <div class="small muted">${esc(l.variant_label)} · <span class="mono">${esc(l.sku)}</span></div>
              <div class="small">
                ${l.volume_applied ? `<s class="muted">${usd(l.list_unit_usd)}</s> ` : ''}${usd(l.unit_usd)} + IVA ${String(l.iva_rate).replace('.', ',')}%
                ${l.is_controlled ? '<span class="tag ctl">SEDRONAR/RENPRE</span>' : ''}
                ${l.stock_status === 'confirm' ? '<span class="avail confirm">A confirmar</span>' : ''}
              </div>
              <div class="ctrls">
                <div class="stepper">
                  <button onclick="DL.cartStep(${idx},-1)" aria-label="Menos">−</button>
                  <input type="number" min="1" value="${l.quantity}" onchange="DL.cartSet(${idx},this.value)" aria-label="Cantidad">
                  <button onclick="DL.cartStep(${idx},1)" aria-label="Más">+</button>
                </div>
                <button class="linkbtn" onclick="DL.cartDel(${idx})">Quitar</button>
              </div>
            </div>
            <div class="right num"><b>${usd(l.subtotal_usd)}</b><div class="small muted">+ IVA</div></div>
          </div>`).join('')}
        ${p.has_controlled_items ? '<div class="warn" style="margin-top:10px">Incluye productos controlados (SEDRONAR/RENPRE): se separan en el pedido y solicitamos constancia vigente. Los productos comunes pueden avanzar normalmente.</div>' : ''}
        ${p.lines.some((l) => l.stock_status === 'confirm') ? '<div class="alert" style="margin-top:8px">Hay productos <b>a confirmar</b>: te avisamos el plazo exacto al revisar el pedido.</div>' : ''}
        ${cfg ? `<div class="note" style="margin-top:8px">${esc(cfg.ars_reference_note)}</div>` : ''}`;
    } else if (hasRawCart) {
      bodyHtml = `
        <div class="alert err" style="margin-bottom:12px"><b>Atención:</b> ${esc(state.pricingError || 'Uno o más artículos ya no están disponibles o superan el stock.')} Quitá el artículo afectado o vaciá el carrito para continuar.</div>
        ${state.cart.map((c, idx) => {
          const prod = getProd(c.product_id);
          return `<div class="line">
            <img src="${esc((prod && prod.image_url) || '/static/logo.png')}" alt="">
            <div><div class="nm">${esc((prod && prod.name) || `Producto #${c.product_id} (no disponible)`)}</div><div class="small muted">Cantidad: ${c.quantity}</div>
            <div class="ctrls"><button class="btn sm danger" onclick="DL.cartDel(${idx})">Quitar</button></div></div>
            <div></div>
          </div>`;
        }).join('')}
        <button class="btn block danger" style="margin-top:12px" onclick="DL.clearCart()">Vaciar carrito</button>`;
    } else {
      bodyHtml = `
        <div class="empty">
          Todavía no agregaste productos.<br>Elegí una categoría o buscá por nombre/código y agregá al carrito.<br><br>
          <button class="btn primary" onclick="DL.closeCart()">Ver catálogo</button>
        </div>
        ${cfg ? `<div class="benef">
          <div><b>Envío sin cargo</b><span>desde ${usd(cfg.free_shipping_min_usd)} + IVA</span></div>
          <div><b>Precio por volumen</b><span>−${cfg.volume_discount_pct}% desde ${usd(cfg.volume_discount_min_usd)} + IVA</span></div>
          <div><b>Factura A o B</b><span>empresas y sector público</span></div>
        </div>` : ''}`;
    }

    document.getElementById('drawer').innerHTML = `
      <div class="dh">
        <h2>Tu pedido</h2>
        <div style="display:flex;gap:6px;align-items:center">
          ${hasRawCart ? '<button class="linkbtn" onclick="DL.clearCart()" style="color:var(--text-muted)">Vaciar</button>' : ''}
          <button class="btn ghost" onclick="DL.closeCart()" aria-label="Cerrar">✕</button>
        </div>
      </div>
      <div class="db">${bodyHtml}</div>
      ${hasPricing ? `
      <div class="df">
        ${totalsHtml(p)}
        <button class="btn block sm" onclick="DL.generateBudgetPdf(false)">Descargar presupuesto oficial (PDF)</button>
        <button class="btn wa block" onclick="DL.goCheckout()">${WA_ICO} Continuar y enviar por WhatsApp</button>
      </div>` : ''}`;
  }

  function viewCheckout() {
    const p = state.pricing;
    const cfg = state.config;
    if (!p || !p.lines || !p.lines.length) {
      return `<div class="panel empty">Tu carrito está vacío. <a href="#/">Volver al catálogo</a></div>`;
    }
    const b = loadRememberedBuyer();
    const common = p.lines.filter((l) => !l.is_controlled);
    const controlled = p.lines.filter((l) => l.is_controlled);

    return `
      <div class="sechead"><h2>Enviar pedido por WhatsApp</h2><a href="#/" class="small">← Seguir comprando</a></div>
      <div class="two">
        <div>
          <section class="panel">
            <h2><span class="n">1</span>Tu pedido (${p.lines.length} ítem${p.lines.length > 1 ? 's' : ''})</h2>
            ${p.has_controlled_items ? `<div class="warn" style="margin-bottom:12px"><b>Separación automática SEDRONAR/RENPRE:</b> ${common.length} producto(s) común(es) y ${controlled.length} producto(s) controlado(s). Los productos comunes pueden avanzar mientras se valida la constancia de habilitación.</div>` : ''}
            ${p.lines.map((l) => `
              <div class="wl">
                <img src="${esc(l.image_url || '/static/logo.png')}" alt="">
                <div>
                  <b>${esc(l.product_name)}</b> ${l.is_controlled ? '<span class="tag ctl">SEDRONAR/RENPRE</span>' : ''}
                  <div class="small muted">${esc(fmtQtyLabel(l.quantity, l.variant_label))} · <span class="mono">${esc(l.sku)}</span> · IVA ${String(l.iva_rate).replace('.', ',')}%</div>
                </div>
                <span class="num"><b>${usd(l.subtotal_usd)}</b><span class="small muted"> + IVA</span></span>
              </div>`).join('')}
            <div class="small" style="margin-top:10px"><button class="linkbtn" onclick="DL.openCart()">Editar cantidades</button> · <a href="#/">Sumar más productos</a></div>
            <div class="search ckq" style="margin-top:12px">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
              <input id="ck_q" type="search" placeholder="Buscá y sumá otro producto rápido…" oninput="DL.ckSearch(this.value)" autocomplete="off">
            </div>
            <div id="ck_res" class="ckres"></div>
          </section>

          <section class="panel">
            <h2><span class="n">2</span>Datos del solicitante y entrega</h2>
            <div class="fg">
              <label class="f">Tipo de cliente<select id="w_type" onchange="DL.updateWaPreview()">
                <option value="empresa" ${b.customer_type === 'empresa' ? 'selected' : ''}>Empresa / Laboratorio / Clínica</option>
                <option value="publico" ${b.customer_type === 'publico' ? 'selected' : ''}>Organismo público / Hospital / Universidad</option>
                <option value="particular" ${b.customer_type === 'particular' ? 'selected' : ''}>Particular</option>
              </select></label>
              <label class="f">Nombre y apellido<input type="text" id="w_name" value="${esc(b.full_name || '')}" oninput="DL.updateWaPreview()" placeholder="Ej.: Mariela Sosa"></label>
              <label class="f">Institución o razón social<input type="text" id="w_org" value="${esc(b.organization || '')}" oninput="DL.updateWaPreview()" placeholder="Ej.: Hospital Regional / Laboratorio SRL"></label>
              <label class="f">CUIT / DNI<input type="text" id="w_cuit" value="${esc(b.cuit_dni || '')}" oninput="DL.updateWaPreview()" placeholder="30-12345678-9"></label>
              <label class="f">Correo electrónico<input type="email" id="w_email" value="${esc(b.email || '')}" oninput="DL.updateWaPreview()" placeholder="compras@institucion.gob.ar"></label>
              <label class="f">Teléfono / WhatsApp<input type="tel" id="w_phone" value="${esc(b.phone || '')}" oninput="DL.updateWaPreview()" placeholder="+54 9 358 ..."></label>
              <label class="f">Condición frente al IVA<select id="w_iva" onchange="DL.updateWaPreview()">
                ${['Responsable inscripto', 'Monotributista', 'Exento', 'Consumidor final'].map((x) => `<option ${b.iva_condition === x ? 'selected' : ''}>${x}</option>`).join('')}
              </select></label>
              <label class="f">Expediente / Orden de compra (opcional)<input type="text" id="w_exp" value="${esc(b.expediente_oc || '')}" oninput="DL.updateWaPreview()" placeholder="Ej.: Exp. 0425-118/26"></label>
              <label class="f">Localidad<input type="text" id="w_city" value="${esc(b.city || '')}" oninput="DL.updateWaPreview()" placeholder="Ej.: Río Cuarto"></label>
              <label class="f">Provincia y CP<div style="display:flex;gap:8px"><input type="text" id="w_prov" value="${esc(b.province || 'Córdoba')}" oninput="DL.updateWaPreview()" placeholder="Provincia"><input type="text" id="w_cp" value="${esc(b.postal_code || '')}" oninput="DL.updateWaPreview()" placeholder="CP" style="max-width:110px"></div></label>
              <label class="f">Modalidad de entrega<select id="w_ship" onchange="DL.updateWaPreview()">${WA_SHIP_OPTIONS.map((x) => `<option ${b.delivery_mode === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
              <label class="f">Dirección de entrega (opcional)<input type="text" id="w_addr" value="${esc(b.delivery_address || '')}" oninput="DL.updateWaPreview()" placeholder="Calle, altura, laboratorio / sector"></label>
              <label class="chk full small"><input type="checkbox" id="w_billOther" ${b.bill_other_entity ? 'checked' : ''} onchange="document.getElementById('w_billBox').classList.toggle('hidden',!this.checked)"> Facturar a nombre de otra entidad (ej.: Ministerio, Cooperadora)</label>
              <div id="w_billBox" class="fg full ${b.bill_other_entity ? '' : 'hidden'}">
                <label class="f">Razón social a facturar<input type="text" id="w_billName" value="${esc(b.bill_entity_name || '')}"></label>
                <label class="f">CUIT a facturar<input type="text" id="w_billCuit" value="${esc(b.bill_entity_cuit || '')}"></label>
              </div>
              <label class="f full">Notas para el pedido (horario, transporte habitual, observaciones)<textarea id="w_notes" rows="2" oninput="DL.updateWaPreview()" placeholder="Ej.: Vía Cargo, entregar de 8 a 14 h…"></textarea></label>
              <label class="f full">¿No encontraste algún producto? Escribilo acá y lo cotizamos junto al pedido<textarea id="w_missing" rows="2" oninput="DL.updateWaPreview()" placeholder="Ej.: 500 tubos con EDTA, marca preferida…"></textarea></label>
            </div>
            <input type="text" id="w_hp" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
            <label class="chk small" style="margin-top:12px"><input type="checkbox" id="w_remember" checked> Recordar mis datos en este dispositivo para el próximo pedido</label>
          </section>
        </div>

        <aside class="sticky">
          <section class="panel">
            <h2>Vista previa del pedido</h2>
            ${shipProgressHtml(p)}
            <div class="wabub" id="waPrev"></div>
            ${totalsHtml(p, `<span>Envío</span><span class="right">${p.free_shipping_qualified ? 'Sin cargo' : 'A cotizar'}</span>`)}
            <div class="note" style="margin-top:10px">${esc(cfg.ars_reference_note)}</div>
            <button class="btn wa block lg" id="btnSendOrder" style="margin-top:14px" onclick="DL.submitOrder()">${WA_ICO} Guardar pedido y enviar por WhatsApp</button>
            <button class="btn block" style="margin-top:8px" onclick="DL.generateBudgetPdf(true)">Descargar presupuesto oficial (PDF)</button>
            <div class="small muted" style="margin-top:10px">El pedido y su presupuesto se registran primero en Distrilab antes de abrir WhatsApp. No se cobra en la web.</div>
          </section>
          <section class="panel">
            <h2>Qué sigue</h2>
            <ol class="circ">
              <li class="ok"><i>✓</i><span><b>Elegís productos y ves precios</b></span></li>
              <li class="ok"><i>✓</i><span><b>Presupuesto PDF numerado</b></span></li>
              <li class="now"><i>3</i><span><b>Enviás el pedido por WhatsApp</b></span></li>
              <li><i>4</i><span><b>Confirmamos stock, factura y envío</b></span></li>
            </ol>
          </section>
        </aside>
      </div>`;
  }

  function readCheckoutForm() {
    const g = (id) => (document.getElementById(id)?.value || '').trim();
    const customer = {
      customer_type: g('w_type') || 'empresa',
      full_name: g('w_name'),
      organization: g('w_org'),
      cuit_dni: g('w_cuit'),
      email: g('w_email'),
      phone: g('w_phone'),
      iva_condition: g('w_iva') || 'Responsable inscripto',
      expediente_oc: g('w_exp'),
      city: g('w_city'),
      province: g('w_prov'),
      postal_code: g('w_cp'),
      delivery_address: g('w_addr'),
      bill_other_entity: !!document.getElementById('w_billOther')?.checked,
      bill_entity_name: g('w_billName'),
      bill_entity_cuit: g('w_billCuit'),
    };
    return {
      customer,
      delivery_mode: g('w_ship') || WA_SHIP_OPTIONS[0],
      notes: g('w_notes'),
      missing_products_note: g('w_missing'),
      honeypot: g('w_hp'),
      remember: !!document.getElementById('w_remember')?.checked,
    };
  }

  function updateWaPreview() {
    const el = document.getElementById('waPrev');
    const p = state.pricing;
    if (!el || !p) return;
    const f = readCheckoutForm();
    const c = f.customer;
    const common = p.lines.filter((l) => !l.is_controlled);
    const controlled = p.lines.filter((l) => l.is_controlled);
    const fmt = (l) => `• ${l.quantity} × ${l.product_name} — ${l.variant_label} (cód. ${l.sku}) · ${usd(l.unit_usd)} + IVA c/u`;
    const L = [];
    if (controlled.length) {
      L.push('Hola Distrilab, quiero hacer este pedido. Incluye productos que requieren habilitación (SEDRONAR/RENPRE).', '');
      if (common.length) {
        L.push('Productos comunes:');
        common.forEach((l) => L.push(fmt(l)));
        L.push('');
      }
      L.push('Productos que requieren habilitación:');
      controlled.forEach((l) => L.push(fmt(l)));
    } else {
      L.push('Hola Distrilab, quiero hacer este pedido:', '');
      p.lines.forEach((l) => L.push(fmt(l)));
    }
    L.push('');
    L.push(`Subtotal: ${usd(p.net_usd)} + IVA${p.volume_discount_applied ? ` (precio por volumen −${p.volume_discount_pct}%)` : ''}`);
    L.push(`Total con IVA: ${usd(p.total_usd)} (≈ ${ars(p.total_ars_ref)} al dólar BNA $ ${num2(p.exchange_rate_ars)})`);
    L.push(`Envío: ${p.free_shipping_qualified ? 'sin cargo (supera el mínimo)' : 'a cotizar'}`);
    L.push('Presupuesto N.º (se asigna al confirmar)');
    const loc = [c.city, c.province, c.postal_code ? `(${c.postal_code})` : ''].filter(Boolean).join(', ').replace(', (', ' (');
    const d = [
      ['Nombre', c.full_name],
      ['Institución / razón social', c.organization],
      ['CUIT', c.cuit_dni],
      ['Localidad y CP', loc],
      ['Entrega', f.delivery_mode],
      ['Expediente / OC', c.expediente_oc],
      ['Notas', f.notes],
      ['Productos que no encontré', f.missing_products_note],
    ].filter((x) => x[1]);
    if (d.length) {
      L.push('');
      d.forEach(([k, v]) => L.push(`${k}: ${v}`));
    }
    L.push('');
    if (controlled.length) {
      L.push(`Les mando por este chat la constancia de inscripción vigente (SEDRONAR/RENPRE).${common.length ? ' Mientras tanto, pueden avanzar con los productos comunes.' : ''}`);
    } else {
      L.push('¿Me confirman stock, importe final y envío? Gracias.');
    }
    el.textContent = L.join('\n');
  }

  async function viewSent(orderNum) {
    let o = state.lastOrder && (state.lastOrder.number === orderNum || state.lastOrder.budget_number === orderNum) ? state.lastOrder : null;
    if (!o) {
      try {
        o = await req(`/api/orders/${encodeURIComponent(orderNum)}`);
      } catch {
        return `<div class="panel empty">Pedido no encontrado. <a href="#/">Volver al catálogo</a></div>`;
      }
    }
    return `<div style="max-width:760px;margin:10px auto">
      <section class="panel" style="text-align:center;padding:34px 28px">
        <div class="okic">${WA_ICO}</div>
        <h2 style="justify-content:center;font-size:1.55rem">Pedido ${esc(o.number)} registrado correctamente</h2>
        <p class="muted">Presupuesto asociado: <b>${esc(o.budget_number)}</b> · Total: <b>${usd(o.total_usd)}</b> (≈ ${ars(o.total_ars_ref)}).<br>Tocá <b>Enviar</b> en WhatsApp para iniciar el chat con nuestro equipo.</p>
        <div class="hbtns" style="justify-content:center;margin-top:16px">
          <a class="btn wa lg" target="_blank" rel="noopener" href="${esc(o.whatsapp_url)}">${WA_ICO} Abrir WhatsApp con mi pedido</a>
          <a class="btn primary lg" target="_blank" rel="noopener" href="${esc(o.pdf_url)}">Descargar Presupuesto PDF</a>
        </div>
        ${o.has_controlled_items ? `
          <div class="warn" style="text-align:left;margin-top:20px">
            <b>Productos controlados SEDRONAR / RENPRE:</b> además de enviarla por WhatsApp, si querés podés adjuntar tu constancia de inscripción vigente acá mismo para agilizar la validación. ${o.has_common_items ? 'Los productos comunes de tu pedido pueden avanzar mientras tanto.' : ''}
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center">
              <input type="file" id="ctrlDocFile" accept=".pdf,image/png,image/jpeg,image/webp" style="max-width:300px;background:#fff">
              <button class="btn sm primary" onclick="DL.uploadControlledDoc('${esc(o.number)}')">Subir constancia</button>
            </div>
            <div id="ctrlDocMsg" class="small" style="margin-top:6px"></div>
          </div>` : ''}
        <div style="text-align:left;margin-top:20px">
          <div class="small muted" style="margin-bottom:6px">Mensaje generado:</div>
          <div class="wabub">${esc(o.whatsapp_message)}</div>
        </div>
        <div style="margin-top:16px"><a href="#/">← Volver al catálogo</a></div>
      </section>
    </div>`;
  }

  async function renderRoute() {
    const [r, a, b] = route();
    const view = document.getElementById('view');
    if (r === 'admin') {
      renderHeader();
      await window.ADMIN.render(a || 'dashboard', b || null);
      return;
    }
    if (!state.config) {
      await refreshCatalog();
    }
    if (r === 'checkout') {
      view.innerHTML = viewCheckout();
      updateWaPreview();
    } else if (r === 'enviado' && a) {
      view.innerHTML = await viewSent(a);
    } else {
      view.innerHTML = viewCatalog();
      if (state.filter.hl) {
        const el = document.getElementById('card-' + state.filter.hl);
        if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
    renderHeader();
    renderDrawer();
  }

  // ---- Interactive Actions ----
  function filter(kind, val) {
    state.filter = { cat: null, sub: null, special: null, q: '', hl: null };
    if (kind === 'cat') state.filter.cat = val;
    else if (kind) state.filter.special = kind;
    const qEl = document.getElementById('q');
    if (qEl) qEl.value = '';
    if (location.hash.length > 2) location.hash = '#/';
    else renderRoute();
    window.scrollTo(0, 0);
  }

  function setSub(s) {
    state.filter.sub = s;
    renderRoute();
  }

  function search(q) {
    state.filter = { cat: null, sub: null, special: null, q: (q || '').trim(), hl: null };
    document.getElementById('sugg').classList.remove('open');
    if (location.hash.length > 2) location.hash = '#/';
    else renderRoute();
  }

  function goProduct(id) {
    const p = getProd(id);
    if (!p) return;
    state.filter = { cat: p.category, sub: null, special: null, q: '', hl: p.id };
    document.getElementById('q').value = '';
    if (location.hash.length > 2) location.hash = '#/';
    else renderRoute();
    setTimeout(() => { state.filter.hl = null; }, 100);
  }

  function step(id, delta) {
    const el = document.getElementById(id);
    if (el) el.value = Math.max(1, (parseInt(el.value, 10) || 1) + delta);
  }

  function onVariantChange(pid) {
    const p = getProd(pid);
    if (!p) return;
    const vid = Number(document.getElementById(`v-${pid}`).value);
    const v = p.variants.find((x) => x.id === vid) || p.variants[0];
    document.getElementById(`pr-${pid}`).innerHTML = cardPriceHtml(p, v);
  }

  async function addToCart(pid, customVid = null, customQty = null) {
    const p = getProd(pid);
    if (!p) return;
    const vsel = document.getElementById(`v-${pid}`);
    const vid = customVid ? Number(customVid) : vsel ? Number(vsel.value) : p.variants[0].id;
    const qEl = document.getElementById(`q-${pid}`);
    const qty = customQty ? Number(customQty) : Math.max(1, parseInt(qEl?.value, 10) || 1);
    const existing = state.cart.find((c) => c.product_id === p.id && c.variant_id === vid);
    if (existing) existing.quantity += qty;
    else state.cart.push({ product_id: p.id, variant_id: vid, quantity: qty });
    saveCartSession();
    await syncPricing();
    const btn = document.querySelector(`#card-${p.id} .addb`);
    if (btn) {
      btn.textContent = `✓ En pedido (${inCartQty(p.id)})`;
      btn.classList.add('inc');
    }
    toast(`Agregado: ${qty} × ${p.name.slice(0, 42)}${p.name.length > 42 ? '…' : ''}`);
  }

  async function cartStep(idx, delta) {
    if (!state.cart[idx]) return;
    state.cart[idx].quantity = Math.max(1, state.cart[idx].quantity + delta);
    saveCartSession();
    // Immediate optimistic update of displayed stepper & badge so rapid clicks never feel lost
    const inputs = document.querySelectorAll('#drawer .stepper input');
    if (inputs[idx]) inputs[idx].value = state.cart[idx].quantity;
    document.getElementById('cartCount').textContent = state.cart.reduce((a, c) => a + c.quantity, 0);
    syncCardButtons();
    await syncPricing();
    if (route()[0] === 'checkout') renderRoute();
  }

  async function cartSet(idx, val) {
    if (!state.cart[idx]) return;
    state.cart[idx].quantity = Math.max(1, parseInt(val, 10) || 1);
    saveCartSession();
    await syncPricing();
    if (route()[0] === 'checkout') renderRoute();
  }

  async function cartDel(idx) {
    state.cart.splice(idx, 1);
    saveCartSession();
    await syncPricing();
    if (route()[0] === 'checkout') renderRoute();
  }

  async function clearCart() {
    state.cart = [];
    state.pricing = null;
    state.pricingError = null;
    saveCartSession();
    syncCardButtons();
    renderHeader();
    renderDrawer();
    if (route()[0] === 'checkout') renderRoute();
    toast('Carrito vaciado');
  }

  function openCart() {
    renderDrawer();
    document.getElementById('drawer').classList.add('open');
    document.getElementById('overlay').classList.add('open');
  }

  function closeCart() {
    document.getElementById('drawer').classList.remove('open');
    document.getElementById('overlay').classList.remove('open');
  }

  function goCheckout() {
    closeCart();
    location.hash = '#/checkout';
  }

  async function generateBudgetPdf(withForm) {
    if (!state.cart.length) return;
    const body = { items: state.cart };
    if (withForm && document.getElementById('w_name')) {
      const f = readCheckoutForm();
      body.customer = f.customer;
      body.delivery_mode = f.delivery_mode;
      body.notes = f.notes;
      body.missing_products_note = f.missing_products_note;
    }
    try {
      toast('Generando presupuesto PDF…');
      const b = await req('/api/budgets', { method: 'POST', body });
      openModal(
        `Presupuesto oficial ${b.number}`,
        `<div class="alert ok" style="margin-bottom:14px"><b>Presupuesto ${esc(b.number)} emitido y guardado.</b> Válido hasta ${fdate(b.valid_until, false)}. Cotización congelada: $ ${num2(b.exchange_rate_ars)} (${esc(b.exchange_rate_source)}).</div>
         <div class="table-wrap"><table class="t"><thead><tr><th>Código</th><th>Producto</th><th>Presentación</th><th class="right">Cant.</th><th class="right">Unit. US$</th><th class="right">IVA</th><th class="right">Total US$</th></tr></thead><tbody>
           ${b.items.map((it) => `<tr><td class="mono">${esc(it.sku)}</td><td>${esc(it.product_name)}${it.is_controlled ? ' <span class="tag ctl">SEDRONAR</span>' : ''}</td><td>${esc(it.variant_label)}</td><td class="right">${it.quantity}</td><td class="right num">${num2(it.unit_usd)}</td><td class="right">${String(it.iva_rate).replace('.', ',')}%</td><td class="right num"><b>${num2(it.total_usd)}</b></td></tr>`).join('')}
         </tbody></table></div>
         <div class="tot" style="max-width:340px;margin:14px 0 0 auto">
           <span>Subtotal neto s/IVA</span><span class="right num">${usd(b.net_usd)}</span>
           <span>IVA total</span><span class="right num">${usd(b.iva_total_usd)}</span>
           <span class="big">Total USD</span><span class="big right num">${usd(b.total_usd)}</span>
           <span class="muted">Referencia ARS</span><span class="muted right num">${ars(b.total_ars_ref)}</span>
         </div>`,
        b.pdf_url
      );
    } catch (err) {
      toast(err.message);
    }
  }

  async function submitOrder() {
    if (state.submitting || !state.cart.length) return;
    state.submitting = true;
    const btn = document.getElementById('btnSendOrder');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Guardando pedido…';
    }
    const f = readCheckoutForm();
    saveRememberedBuyer(Object.assign({}, f.customer, { delivery_mode: f.delivery_mode }), f.remember);

    try {
      const order = await req('/api/orders', {
        method: 'POST',
        body: {
          items: state.cart,
          customer: f.customer,
          delivery_mode: f.delivery_mode,
          notes: f.notes,
          missing_products_note: f.missing_products_note,
          idempotency_key: state.idempotencyKey,
          honeypot: f.honeypot,
        },
      });
      state.lastOrder = order;
      state.cart = [];
      state.pricing = null;
      state.idempotencyKey = genKey();
      saveCartSession();
      window.open(order.whatsapp_url, '_blank', 'noopener');
      location.hash = '#/enviado/' + order.number;
      window.scrollTo(0, 0);
    } catch (err) {
      toast(err.message);
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `${WA_ICO} Guardar pedido y enviar por WhatsApp`;
      }
    } finally {
      state.submitting = false;
    }
  }

  async function uploadControlledDoc(orderNum) {
    const file = document.getElementById('ctrlDocFile')?.files[0];
    if (!file) {
      toast('Seleccioná un archivo PDF o imagen');
      return;
    }
    const fd = new FormData();
    fd.append('document_type', 'Inscripción SEDRONAR / RENPRE');
    fd.append('file', file);
    try {
      const res = await req(`/api/orders/${encodeURIComponent(orderNum)}/documents`, { method: 'POST', body: fd });
      document.getElementById('ctrlDocMsg').innerHTML = `<span style="color:var(--green)">✓ Archivo "${esc(res.file_name)}" recibido y en revisión por el equipo de Distrilab.</span>`;
      toast('Constancia enviada correctamente');
    } catch (err) {
      toast(err.message);
    }
  }

  function ckSearch(q) {
    const box = document.getElementById('ck_res');
    if (!box) return;
    if ((q || '').trim().length < 2) {
      box.innerHTML = '';
      return;
    }
    const res = state.products.filter((p) => p.stock_status !== 'out' && matches(p, q)).slice(0, 5);
    box.innerHTML = res.length
      ? res
          .map(
            (p) => `<button onclick="DL.addToCart(${p.id},${p.variants[0].id},1).then(()=>DL.renderRoute())">
              <img src="${esc(p.image_url || '/static/logo.png')}" alt="">
              <span><b>${esc(p.name)}</b><br><span class="small muted">${esc(p.variants[0].label)} · ${usd(p.variants[0].price_usd)} + IVA</span></span>
              <span class="btn sm green">Sumar</span>
            </button>`
          )
          .join('')
      : '<div class="small muted" style="padding:8px">No encontrado: podés escribirlo en el campo de productos adicionales abajo.</div>';
  }

  function openFicha(pid) {
    const p = getProd(pid);
    if (!p) return;
    const rate = state.config.exchange_rate.rate_ars;
    const volPct = state.config.volume_discount_pct || 0;
    const v0 = p.variants[0];
    openModal(
      'Ficha del producto',
      `<div class="ficha">
        <div class="fim"><img src="${esc(p.image_url || '/static/logo.png')}" alt="${esc(p.name)}" onerror="this.onerror=null;this.src='/static/logo.png'"></div>
        <div>
          <div class="meta" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <span class="mono" id="f_sku">${esc(v0.sku || p.sku)}</span>
            ${availPill(p.stock_status)}
            ${p.is_controlled ? '<span class="tag ctl">Requiere habilitación SEDRONAR/RENPRE</span>' : ''}
          </div>
          <h2 style="margin:8px 0 4px;letter-spacing:-.02em">${esc(p.name)}</h2>
          <div class="small muted">${esc(cap(p.category))}${p.subcategory ? ' · ' + esc(p.subcategory) : ''} · Entrega ${esc(p.lead_time)} · IVA ${String(p.iva_rate).replace('.', ',')}%</div>
          ${p.description ? `<p class="small" style="margin:10px 0">${esc(p.description)}</p>` : ''}
          <div class="table-wrap" style="margin-top:12px">
            <table class="t"><thead><tr><th>Presentación</th><th>Código</th><th class="right">US$ s/IVA</th><th class="right">Volumen</th><th class="right">Con IVA</th></tr></thead><tbody>
              ${p.variants.map((v) => {
                const volU = r2(v.price_usd * (1 - volPct / 100));
                const fin = r2(v.price_usd * (1 + p.iva_rate / 100));
                return `<tr><td>${esc(v.label)}</td><td class="mono">${esc(v.sku)}</td><td class="right num"><b>${usd(v.price_usd)}</b></td><td class="right num" style="color:var(--green)">${usd(volU)}</td><td class="right num">${usd(fin)}</td></tr>`;
              }).join('')}
            </tbody></table>
          </div>
          <div class="small muted" id="f_ars" style="margin-top:8px">Referencia en pesos (${esc(v0.label)}): ≈ ${ars(v0.price_usd * (1 + p.iva_rate / 100) * rate)} con IVA al dólar BNA ($ ${num2(rate)}). Descuento por volumen desde ${usd(state.config.volume_discount_min_usd)} + IVA.</div>
          ${p.is_controlled ? `<div class="warn" style="margin-top:10px">${esc(state.config.controlled_policy_text)}</div>` : ''}
          ${p.stock_status === 'out'
            ? `<button class="btn block" style="margin-top:14px" onclick="DL.openVolumeModal(${p.id})">Consultar reposición</button>`
            : `<div class="qtyrow" style="margin-top:14px">
                ${p.variants.length > 1 ? `<select id="fv" onchange="DL.onFichaVariantChange(${p.id})">${p.variants.map((v) => `<option value="${v.id}">${esc(v.label)}</option>`).join('')}</select>` : `<input type="hidden" id="fv" value="${v0.id}">`}
                <div class="stepper"><button onclick="DL.step('fq',-1)" aria-label="Menos">−</button><input id="fq" type="number" min="1" value="1" aria-label="Cantidad"><button onclick="DL.step('fq',1)" aria-label="Más">+</button></div>
                <button class="btn green" onclick="DL.addToCart(${p.id},document.getElementById('fv').value,document.getElementById('fq').value);API.closeModal()">Agregar al pedido</button>
              </div>`}
          <div style="margin-top:10px;display:flex;gap:14px;flex-wrap:wrap">
            <button class="linkbtn" onclick="DL.openVolumeModal(${p.id},document.getElementById('fv')?document.getElementById('fv').value:null)">Pedir precio por volumen</button>
            <a class="linkbtn" id="f_wa" target="_blank" rel="noopener" href="${waLink(`Hola Distrilab, consulto por ${p.name} — ${v0.label} (cód. ${v0.sku || p.sku}).`)}">Consultar por WhatsApp</a>
          </div>
        </div>
      </div>`
    );
  }

  function onFichaVariantChange(pid) {
    const p = getProd(pid);
    const fv = document.getElementById('fv');
    if (!p || !fv) return;
    const v = p.variants.find((x) => String(x.id) === String(fv.value)) || p.variants[0];
    const rate = state.config.exchange_rate.rate_ars;
    const skuEl = document.getElementById('f_sku');
    if (skuEl) skuEl.textContent = v.sku || p.sku;
    const arsEl = document.getElementById('f_ars');
    if (arsEl) arsEl.textContent = `Referencia en pesos (${v.label}): ≈ ${ars(v.price_usd * (1 + p.iva_rate / 100) * rate)} con IVA al dólar BNA ($ ${num2(rate)}). Descuento por volumen desde ${usd(state.config.volume_discount_min_usd)} + IVA.`;
    const waEl = document.getElementById('f_wa');
    if (waEl) waEl.href = waLink(`Hola Distrilab, consulto por ${p.name} — ${v.label} (cód. ${v.sku || p.sku}).`);
  }

  function openVolumeModal(pid, selectedVid = null) {
    const p = pid ? getProd(pid) : null;
    openModal(
      p ? 'Cotización por volumen / reposición' : 'Consulta o cotización por volumen / licitación',
      `<form onsubmit="DL.submitQuote(event,${p ? p.id : 'null'},'volumen')">
        <div class="fg">
          ${p ? `<div class="full"><b>${esc(p.name)}</b> <span class="mono">${esc(p.sku)}</span></div>
                 <label class="f">Presentación<select id="vq_vid">${p.variants.map((v) => `<option value="${v.id}" ${selectedVid && String(v.id) === String(selectedVid) ? 'selected' : ''}>${esc(v.label)} · lista ${usd(v.price_usd)}</option>`).join('')}</select></label>`
              : `<label class="f full">Producto o insumo que buscás *<input type="text" id="vq_prod" required placeholder="Nombre, presentación o especificación"></label>`}
          <label class="f">Cantidad estimada *<input type="number" id="vq_qty" min="1" required value="10"></label>
          <label class="f">Nombre y apellido<input type="text" id="vq_name"></label>
          <label class="f">Correo o WhatsApp *<input type="text" id="vq_contact" required placeholder="correo@institucion.com o +54 9..."></label>
          <label class="f">Institución / Empresa<input type="text" id="vq_org"></label>
          <label class="f full">Comentarios (frecuencia, marca, licitación, plazo)<textarea id="vq_note" rows="2"></textarea></label>
        </div>
        <div style="margin-top:14px;display:flex;gap:8px"><button type="submit" class="btn primary">Enviar solicitud</button><button type="button" class="btn" onclick="API.closeModal()">Cancelar</button></div>
      </form>`
    );
  }

  function openDistribModal() {
    openModal(
      'Sumate como distribuidor',
      `<p class="muted small" style="margin-top:0">Si revendés insumos de laboratorio, dejanos tus datos y te enviamos condiciones comerciales y lista para distribuidores.</p>
      <form onsubmit="DL.submitQuote(event,null,'distribuidor')">
        <div class="fg">
          <label class="f">Razón social *<input type="text" id="vq_org" required></label>
          <label class="f">CUIT *<input type="text" id="vq_cuit" required></label>
          <label class="f">Nombre y apellido *<input type="text" id="vq_name" required></label>
          <label class="f">Email o WhatsApp *<input type="text" id="vq_contact" required></label>
          <label class="f full">Provincia, zona y tipo de clientes que atendés<textarea id="vq_note" rows="2"></textarea></label>
        </div>
        <div style="margin-top:14px;display:flex;gap:8px"><button type="submit" class="btn primary">Enviar solicitud</button><button type="button" class="btn" onclick="API.closeModal()">Cancelar</button></div>
      </form>`
    );
  }

  async function submitQuote(e, pid, qtype) {
    e.preventDefault();
    const g = (id) => (document.getElementById(id)?.value || '').trim();
    try {
      const res = await req('/api/quotes', {
        method: 'POST',
        body: {
          quote_type: qtype,
          product_id: pid,
          variant_id: document.getElementById('vq_vid') ? Number(document.getElementById('vq_vid').value) : null,
          product_name_free: g('vq_prod'),
          quantity: Number(g('vq_qty') || 0),
          contact_name: g('vq_name'),
          contact_info: g('vq_contact'),
          organization: g('vq_org'),
          cuit: g('vq_cuit'),
          notes: g('vq_note'),
        },
      });
      closeModal();
      toast(`Solicitud ${res.number} registrada. Te respondemos a la brevedad.`);
    } catch (err) {
      toast(err.message);
    }
  }

  function openLegal(kind) {
    const cfg = state.config || {};
    if (kind === 'cookies') {
      document.getElementById('cookies').classList.add('show');
      return;
    }
    if (kind === 'arrep') {
      openModal(
        'Botón de arrepentimiento',
        `<p class="muted small" style="margin-top:0">Podés revocar la aceptación de una compra dentro de los 10 días corridos desde la recepción del producto (Ley 24.240, art. 34 y Res. 424/2020).</p>
         <form onsubmit="DL.submitRegret(event)">
           <div class="fg">
             <label class="f">Número de pedido o presupuesto *<input type="text" id="ar_num" required placeholder="DL-000001 o P-000001"></label>
             <label class="f">Email de contacto *<input type="email" id="ar_email" required></label>
             <label class="f full">Motivo (opcional)<textarea id="ar_reason" rows="2"></textarea></label>
           </div>
           <div style="margin-top:14px"><button type="submit" class="btn primary">Registrar solicitud de arrepentimiento</button></div>
         </form>`
      );
      return;
    }
    openModal(
      'Términos y condiciones',
      `<div class="legaltxt">
        <h3>Precios y moneda</h3><p>Los precios están expresados en dólares estadounidenses (USD) sin IVA. ${esc(cfg.ars_reference_note || '')}</p>
        <h3>Presupuestos</h3><p>Validez de ${cfg.budget_validity_days || 15} días corridos. ${esc(cfg.budget_conditions || '')}</p>
        <h3>Productos controlados (SEDRONAR / RENPRE)</h3><p>${esc(cfg.controlled_policy_text || '')}</p>
        <h3>Envíos</h3><p>${esc(cfg.shipping_rules_text || '')} ${esc(cfg.free_shipping_exclusions || '')}</p>
        <h3>Protección de datos personales</h3><p>Los datos proporcionados se utilizan exclusivamente para presupuestar, facturar y entregar tus pedidos conforme Ley 25.326.</p>
      </div>`
    );
  }

  async function submitRegret(e) {
    e.preventDefault();
    try {
      const res = await req('/api/regret', {
        method: 'POST',
        body: {
          order_number: document.getElementById('ar_num').value.trim(),
          email: document.getElementById('ar_email').value.trim(),
          reason: document.getElementById('ar_reason').value.trim(),
        },
      });
      closeModal();
      toast(`Solicitud registrada. Código de trámite: ${res.code}`);
    } catch (err) {
      toast(err.message);
    }
  }

  function setCookies(choice) {
    localStorage.setItem('dl_cookie_pref', choice);
    document.getElementById('cookies').classList.remove('show');
    toast(choice === 'all' ? 'Preferencias de cookies guardadas' : 'Solo cookies esenciales activas');
  }

  function setupSearch() {
    const q = document.getElementById('q');
    const box = document.getElementById('sugg');
    let act = -1;
    const show = () => {
      const v = q.value.trim();
      act = -1;
      if (v.length < 2) {
        box.classList.remove('open');
        return;
      }
      const res = state.products.filter((p) => matches(p, v)).slice(0, 6);
      box.innerHTML = res.length
        ? res
            .map(
              (p) => `<button data-id="${p.id}">
                <img src="${esc(p.image_url || '/static/logo.png')}" alt="">
                <span><span class="small">${esc(p.name)}</span><br><span class="mono">${esc(p.sku)}</span> · <span class="small">${usd(p.variants[0].price_usd)} + IVA</span></span>
              </button>`
            )
            .join('') + `<button data-all="1"><span class="small">Ver todos los resultados para “${esc(v)}”</span></button>`
        : `<div class="empty small">Sin resultados. <a href="javascript:void(0)" onclick="DL.openVolumeModal(null)">Consultanos por este producto</a></div>`;
      box.classList.add('open');
    };
    q.addEventListener('input', show);
    q.addEventListener('focus', show);
    q.addEventListener('keydown', (e) => {
      const items = [...box.querySelectorAll('button')];
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        act = (act + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach((b, i) => b.classList.toggle('act', i === act));
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (act >= 0 && items[act]) items[act].click();
        else search(q.value);
      }
      if (e.key === 'Escape') box.classList.remove('open');
    });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      box.classList.remove('open');
      if (b.dataset.all) search(q.value);
      else goProduct(Number(b.dataset.id));
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.search')) box.classList.remove('open');
    });
  }

  async function init() {
    loadDevicePrefs();
    setupSearch();
    document.getElementById('openCart').onclick = openCart;
    document.getElementById('overlay').onclick = closeCart;
    document.getElementById('mClose').onclick = closeModal;
    document.getElementById('modal').addEventListener('click', (e) => {
      if (e.target.id === 'modal') closeModal();
    });
    window.addEventListener('hashchange', () => {
      closeCart();
      renderRoute();
      window.scrollTo(0, 0);
    });
    if (!localStorage.getItem('dl_cookie_pref')) {
      setTimeout(() => document.getElementById('cookies').classList.add('show'), 700);
    }
    try {
      await refreshCatalog();
      await renderRoute();
    } catch (err) {
      document.getElementById('view').innerHTML = `<div class="panel"><div class="alert err">Error cargando Distrilab: ${esc(err.message)}</div></div>`;
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    refreshCatalog,
    renderRoute,
    filter,
    setSub,
    search,
    goProduct,
    step,
    onVariantChange,
    addToCart,
    cartStep,
    cartSet,
    cartDel,
    clearCart,
    openCart,
    closeCart,
    goCheckout,
    generateBudgetPdf,
    submitOrder,
    uploadControlledDoc,
    ckSearch,
    updateWaPreview,
    openFicha,
    onFichaVariantChange,
    openVolumeModal,
    openDistribModal,
    submitQuote,
    openLegal,
    submitRegret,
    setCookies,
  };
})();
