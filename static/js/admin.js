'use strict';

window.ADMIN = (() => {
  const { esc, usd, ars, num2, fdate, req, setToken, toast, openModal, closeModal, STOCK_LABELS, ORDER_STATUSES, CONTROLLED_STATUSES, ITEM_STATUSES, stBadge } = window.API;

  let currentUser = null;
  let adminState = {
    dashboard: null,
    orders: [],
    orderFilter: 'Todos',
    orderSearch: '',
    orderControlledOnly: false,
    products: [],
    prodSearch: '',
    prodCat: '',
    categories: [],
    config: null,
    rates: [],
    quotes: [],
    regrets: [],
    waEvents: null,
    users: [],
    roles: [],
    auditLogs: [],
  };

  async function ensureAuth() {
    if (currentUser) return currentUser;
    try {
      currentUser = await req('/api/auth/me');
      return currentUser;
    } catch {
      currentUser = null;
      return null;
    }
  }

  function hasPerm(p) {
    if (!currentUser) return false;
    const perms = currentUser.permissions || [];
    return perms.includes('*') || perms.includes(p);
  }

  function renderLogin() {
    return `<div style="max-width:440px;margin:28px auto">
      <section class="panel">
        <span class="eyebrow dark">Acceso restringido</span>
        <h2 style="margin-top:12px;font-size:1.45rem">Panel administrativo Distrilab</h2>
        <p class="small muted" style="margin-top:-8px">Ingresá con tu usuario del equipo para gestionar catálogo, dólar BNA, pedidos, productos controlados y configuración comercial.</p>
        <form id="adminLoginForm" onsubmit="ADMIN.login(event)">
          <div class="fg" style="grid-template-columns:1fr">
            <label class="f">Correo electrónico *<input type="email" id="al_email" required placeholder="admin@distrilab.com.ar" autocomplete="username"></label>
            <label class="f">Contraseña *<input type="password" id="al_pass" required autocomplete="current-password"></label>
          </div>
          <div id="al_err" style="margin-top:10px"></div>
          <button class="btn primary block lg" style="margin-top:14px" type="submit" id="al_btn">Ingresar al panel</button>
        </form>
      </section>
    </div>`;
  }

  async function login(e) {
    e.preventDefault();
    const email = document.getElementById('al_email').value.trim();
    const password = document.getElementById('al_pass').value;
    const btn = document.getElementById('al_btn');
    btn.disabled = true;
    btn.textContent = 'Ingresando…';
    document.getElementById('al_err').innerHTML = '';
    try {
      const res = await req('/api/auth/login', { method: 'POST', body: { email, password } });
      setToken(res.access_token);
      currentUser = res.user;
      toast(`Bienvenido, ${currentUser.full_name}`);
      window.DL.renderRoute();
    } catch (err) {
      document.getElementById('al_err').innerHTML = `<div class="alert err">${esc(err.message)}</div>`;
      btn.disabled = false;
      btn.textContent = 'Ingresar al panel';
    }
  }

  async function logout() {
    try {
      await req('/api/auth/logout', { method: 'POST' });
    } catch { /* ignore */ }
    setToken('');
    currentUser = null;
    toast('Sesión cerrada');
    window.DL.renderRoute();
  }

  async function render(tab = 'dashboard', arg = null) {
    const view = document.getElementById('view');
    view.innerHTML = '<div class="panel empty">Verificando sesión del panel…</div>';
    const user = await ensureAuth();
    if (!user) {
      view.innerHTML = renderLogin();
      return;
    }

    const activeTab = tab || 'dashboard';
    const tabs = [
      ['dashboard', 'Dashboard', true],
      ['pedidos', 'Pedidos', hasPerm('orders:read')],
      ['productos', 'Productos y categorías', hasPerm('products:read')],
      ['config', 'Dólar y configuración', hasPerm('config:read')],
      ['cotizaciones', 'Cotizaciones', hasPerm('quotes:read')],
      ['whatsapp', 'WhatsApp API', hasPerm('whatsapp:read')],
      ['usuarios', 'Usuarios y auditoría', hasPerm('users:read') || hasPerm('audit:read')],
    ].filter((t) => t[2]);

    const headerHtml = `
      <div class="admin-bar">
        <div>
          <h2 style="margin:0;font-size:1.55rem;letter-spacing:-.02em">Panel Distrilab</h2>
          <div class="small muted">${esc(user.full_name)} · ${esc(user.email)} · <b>${esc(user.role_name)}</b></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn sm" onclick="ADMIN.openChangePassword()">Cambiar contraseña</button>
          <button class="btn sm danger" onclick="ADMIN.logout()">Cerrar sesión</button>
        </div>
      </div>
      <div class="tabs">${tabs.map(([k, lbl]) => `<a href="#/admin/${k}" class="${activeTab === k || (activeTab === 'pedido' && k === 'pedidos') ? 'on' : ''}">${lbl}</a>`).join('')}</div>`;

    view.innerHTML = headerHtml + '<div class="panel empty">Cargando módulo…</div>';

    try {
      let bodyHtml = '';
      if (activeTab === 'dashboard') bodyHtml = await renderDashboard();
      else if (activeTab === 'pedidos') bodyHtml = await renderOrders();
      else if (activeTab === 'pedido' && arg) bodyHtml = await renderOrderDetail(arg);
      else if (activeTab === 'productos') bodyHtml = await renderProducts();
      else if (activeTab === 'config') bodyHtml = await renderConfig();
      else if (activeTab === 'cotizaciones') bodyHtml = await renderQuotes();
      else if (activeTab === 'whatsapp') bodyHtml = await renderWhatsApp();
      else if (activeTab === 'usuarios') bodyHtml = await renderUsersAndAudit();
      else bodyHtml = await renderDashboard();
      view.innerHTML = headerHtml + bodyHtml;
    } catch (err) {
      if (err.status === 401) {
        currentUser = null;
        setToken('');
        view.innerHTML = renderLogin();
        return;
      }
      view.innerHTML = headerHtml + `<div class="panel"><div class="alert err">${esc(err.message)}</div></div>`;
    }
  }

  async function renderDashboard() {
    const d = await req('/api/admin/dashboard');
    adminState.dashboard = d;
    const k = d.kpis;
    return `
      <div class="kpis">
        <div class="kpi dark"><b>${k.orders_recibido}</b><span>Pedidos recibidos por responder</span></div>
        <div class="kpi"><b>${k.controlled_pending}</b><span>Controlados SEDRONAR pendientes</span></div>
        <div class="kpi"><b>${k.pending_quotes}</b><span>Cotizaciones por volumen pendientes</span></div>
        <div class="kpi"><b>${k.active_products}</b><span>Productos activos (${k.out_of_stock_products} sin stock)</span></div>
      </div>
      <div class="two" style="grid-template-columns:1.4fr 1fr">
        <section class="panel">
          <div class="admin-bar" style="margin-bottom:10px">
            <h2 style="margin:0">Pedidos recientes (${k.orders_total})</h2>
            <a class="btn sm" href="#/admin/pedidos">Ver todos →</a>
          </div>
          <div class="table-wrap">
            <table class="t">
              <thead><tr><th>Pedido / Presup.</th><th>Cliente</th><th class="right">Total US$</th><th>Estado</th><th>Controlados</th></tr></thead>
              <tbody>
                ${d.recent_orders.length ? d.recent_orders.map((o) => `
                  <tr class="click" onclick="location.hash='#/admin/pedido/${esc(o.number)}'">
                    <td><b>${esc(o.number)}</b><div class="small muted">${esc(o.budget_number)} · ${fdate(o.created_at)}</div></td>
                    <td>${esc((o.customer_snapshot && (o.customer_snapshot.organization || o.customer_snapshot.full_name)) || 'Sin datos')}</td>
                    <td class="right num"><b>${usd(o.total_usd)}</b></td>
                    <td>${stBadge(o.status)}</td>
                    <td>${stBadge(o.controlled_status)}</td>
                  </tr>`).join('') : '<tr><td colspan="5" class="muted">Todavía no hay pedidos registrados.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
        <section class="panel">
          <h2>Estado del sistema</h2>
          <div class="msg">
            <div class="h"><span>Dólar BNA activo (${esc(d.exchange_rate.mode)})</span><span>${fdate(d.exchange_rate.fetched_at)}</span></div>
            <b style="font-size:1.35rem" class="num">$ ${num2(d.exchange_rate.rate_ars)}</b>
            <div class="small muted">${esc(d.exchange_rate.source)}</div>
          </div>
          <div class="msg">
            <div class="h"><span>WhatsApp Business Cloud API (Meta)</span><span>${d.whatsapp_api.configured ? stBadge('sent') : stBadge('pending_credentials')}</span></div>
            <div class="small muted">${d.whatsapp_api.configured ? 'Credenciales activas para respuestas automáticas.' : 'Integración lista en backend. Pendiente cargar credenciales Meta de Distrilab en Railway.'}</div>
            <div class="small muted" style="margin-top:4px">Eventos pendientes: ${d.whatsapp_api.pending_events} · Fallidos: ${d.whatsapp_api.failed_events}</div>
          </div>
          <div class="msg">
            <div class="h"><span>Resumen comercial</span><span>PostgreSQL</span></div>
            <div class="small">Presupuestos emitidos: <b>${k.budgets_issued}</b> · Confirmados: <b>${k.orders_confirmado}</b> · Facturados: <b>${k.orders_facturado}</b> · Pagados: <b>${k.orders_pagado}</b> · Despachados: <b>${k.orders_despachado}</b> · Arrepentimientos abiertos: <b>${k.pending_regrets}</b></div>
          </div>
        </section>
      </div>`;
  }

  async function renderOrders() {
    const params = new URLSearchParams();
    if (adminState.orderFilter && adminState.orderFilter !== 'Todos') params.set('status', adminState.orderFilter);
    if (adminState.orderSearch) params.set('q', adminState.orderSearch);
    if (adminState.orderControlledOnly) params.set('controlled_only', 'true');
    const list = await req('/api/admin/orders?' + params.toString());
    adminState.orders = list;

    return `
      <section class="panel">
        <div class="admin-bar">
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;flex:1">
            <input type="text" id="ao_q" value="${esc(adminState.orderSearch)}" placeholder="Buscar por N.º pedido, presupuesto, localidad o nota…" style="max-width:340px" onkeydown="if(event.key==='Enter')ADMIN.filterOrders()">
            <button class="btn sm primary" onclick="ADMIN.filterOrders()">Buscar</button>
            <label class="chk small"><input type="checkbox" id="ao_ctl" ${adminState.orderControlledOnly ? 'checked' : ''} onchange="ADMIN.filterOrders()"> Solo con productos controlados</label>
          </div>
        </div>
        <div class="subchips">
          ${['Todos', ...ORDER_STATUSES].map((s) => `<button class="chip ${adminState.orderFilter === s ? 'on' : ''}" onclick="ADMIN.setOrderFilter('${s}')">${s}</button>`).join('')}
        </div>
        <div class="table-wrap">
          <table class="t">
            <thead><tr><th>Pedido / Presup.</th><th>Fecha</th><th>Cliente / Institución</th><th>Ítems</th><th class="right">Total US$</th><th>Estado</th><th>Controlados</th><th>Acciones</th></tr></thead>
            <tbody>
              ${list.length ? list.map((o) => {
                const c = o.customer_snapshot || {};
                return `<tr>
                  <td><a href="#/admin/pedido/${esc(o.number)}"><b>${esc(o.number)}</b></a><div class="small muted">${esc(o.budget_number)}</div></td>
                  <td class="small">${fdate(o.created_at)}</td>
                  <td><b>${esc(c.organization || c.full_name || 'Sin datos')}</b><div class="small muted">${esc(c.full_name || '')} ${c.cuit_dni ? '· CUIT ' + esc(c.cuit_dni) : ''}</div></td>
                  <td>${o.items.length} ${o.has_controlled_items ? '<span class="tag ctl">SEDRONAR</span>' : ''}</td>
                  <td class="right num"><b>${usd(o.total_usd)}</b><div class="small muted">${ars(o.total_ars_ref)}</div></td>
                  <td>${stBadge(o.status)}</td>
                  <td>${stBadge(o.controlled_status)}</td>
                  <td style="white-space:nowrap">
                    <a class="btn sm primary" href="#/admin/pedido/${esc(o.number)}">Gestionar</a>
                    <a class="btn sm" target="_blank" rel="noopener" href="${esc(o.pdf_url)}">PDF</a>
                  </td>
                </tr>`;
              }).join('') : '<tr><td colspan="8" class="muted">No hay pedidos que coincidan con el filtro.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>`;
  }

  async function renderOrderDetail(num) {
    const o = await req(`/api/admin/orders/${encodeURIComponent(num)}`);
    const c = o.customer_snapshot || {};
    const common = o.items.filter((i) => !i.is_controlled);
    const controlled = o.items.filter((i) => i.is_controlled);

    return `
      <div class="admin-bar">
        <div>
          <a href="#/admin/pedidos" class="small">← Volver a pedidos</a>
          <h2 style="margin:4px 0 0">${esc(o.number)} <span class="small muted">· Presupuesto ${esc(o.budget_number)} · ${fdate(o.created_at)}</span></h2>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <a class="btn sm" target="_blank" rel="noopener" href="${esc(o.pdf_url)}">Descargar presupuesto PDF</a>
          <a class="btn sm wa" target="_blank" rel="noopener" href="${esc(o.whatsapp_url)}">Abrir WhatsApp</a>
        </div>
      </div>
      <div class="two">
        <div>
          <section class="panel">
            <h2>Artículos del pedido</h2>
            ${o.has_controlled_items ? `<div class="warn" style="margin-bottom:12px"><b>Pedido con productos controlados SEDRONAR/RENPRE</b> (${controlled.length} controlado/s, ${common.length} común/es). Los productos comunes pueden avanzar de forma independiente mientras se valida la constancia.</div>` : ''}
            <div class="table-wrap">
              <table class="t">
                <thead><tr><th>Producto</th><th class="right">Cant.</th><th class="right">Conf.</th><th class="right">Unit. US$</th><th>Estado artículo</th></tr></thead>
                <tbody>
                  ${o.items.map((it) => `<tr>
                    <td><b>${esc(it.product_name)}</b><div class="small muted">${esc(it.variant_label)} · <span class="mono">${esc(it.sku)}</span> · IVA ${String(it.iva_rate).replace('.', ',')}%</div>${it.is_controlled ? '<span class="tag ctl">Controlado SEDRONAR/RENPRE</span>' : ''}</td>
                    <td class="right">${it.quantity}</td>
                    <td class="right"><input type="number" min="0" value="${it.confirmed_quantity}" style="width:72px" onchange="ADMIN.updateOrderItem('${esc(o.number)}',${it.id},{confirmed_quantity:Number(this.value)})"></td>
                    <td class="right num">${num2(it.unit_usd)}</td>
                    <td><select onchange="ADMIN.updateOrderItem('${esc(o.number)}',${it.id},{item_status:this.value})">${ITEM_STATUSES.map((s) => `<option ${it.item_status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
                  </tr>`).join('')}
                </tbody>
              </table>
            </div>
            <div class="tot" style="margin-top:14px;max-width:380px;margin-left:auto">
              <span>Subtotal neto s/IVA</span><span class="right num">${usd(o.net_usd)}</span>
              ${Object.entries(o.iva_breakdown || {}).map(([r, info]) => `<span>IVA ${String(r).replace('.', ',')}%</span><span class="right num">${usd(info.iva_usd)}</span>`).join('')}
              <span class="big">Total USD</span><span class="big right num">${usd(o.total_usd)}</span>
              <span class="muted">Ref. ARS (BNA $ ${num2(o.exchange_rate_ars)})</span><span class="muted right num">${ars(o.total_ars_ref)}</span>
            </div>
          </section>

          <section class="panel">
            <h2>Documentación SEDRONAR / RENPRE (${o.documents.length})</h2>
            ${o.documents.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Tipo</th><th>Archivo</th><th>Fecha</th><th>Estado</th><th>Acción</th></tr></thead><tbody>
              ${o.documents.map((doc) => `<tr>
                <td>${esc(doc.document_type)}</td>
                <td>${esc(doc.file_name)}</td>
                <td class="small">${fdate(doc.uploaded_at)}</td>
                <td>${stBadge(doc.status)}<div class="small muted">${esc(doc.review_notes || '')}</div></td>
                <td style="white-space:nowrap">
                  <button class="btn sm green" onclick="ADMIN.reviewDoc(${doc.id},'Aprobada','${esc(o.number)}')">Aprobar</button>
                  <button class="btn sm danger" onclick="ADMIN.reviewDoc(${doc.id},'Rechazada','${esc(o.number)}')">Rechazar</button>
                </td>
              </tr>`).join('')}
            </tbody></table></div>` : '<div class="small muted">No hay constancias adjuntadas desde la web (pueden enviarse por WhatsApp y aprobarse manualmente en el estado de controlados).</div>'}
          </section>

          <section class="panel">
            <h2>Mensaje de WhatsApp y respuesta automática acordada</h2>
            <div class="small muted" style="margin-bottom:6px">Mensaje armado para el cliente:</div>
            <div class="wabub">${esc(o.whatsapp_message)}</div>
            <div class="small muted" style="margin-bottom:6px">Respuesta automática (${o.auto_reply_type === 'controlled' ? 'Pedido con controlados → solicitar permiso' : 'Pedido normal → proceder con la venta'}):</div>
            <div class="wabub" id="autoReplyText">${esc(o.auto_reply_preview)}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn sm wa" onclick="ADMIN.dispatchAutoReply('${esc(o.number)}')">Registrar / Enviar respuesta vía Meta API</button>
              <button class="btn sm" onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('autoReplyText').textContent);API.toast('Respuesta copiada al portapapeles')">Copiar texto de respuesta</button>
            </div>
          </section>
        </div>

        <aside class="sticky">
          <section class="panel">
            <h2>Gestión del pedido</h2>
            <div class="fg" style="grid-template-columns:1fr">
              <label class="f">Estado del pedido<select id="od_status">${ORDER_STATUSES.map((s) => `<option ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
              <label class="f">Estado productos controlados<select id="od_ctrl">${CONTROLLED_STATUSES.map((s) => `<option ${o.controlled_status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
              <label class="chk small"><input type="checkbox" id="od_common" ${o.common_items_can_proceed ? 'checked' : ''}> Permitir avanzar con productos comunes independientemente</label>
              <label class="f">N.º de factura<input type="text" id="od_inv" value="${esc(o.invoice_number || '')}" placeholder="Ej.: A-0003-00001234"></label>
              <label class="f">Medio de pago<select id="od_pay"><option value="">—</option><option ${o.payment_method === 'Transferencia' ? 'selected' : ''}>Transferencia</option><option ${o.payment_method === 'Mercado Pago' ? 'selected' : ''}>Mercado Pago</option><option ${o.payment_method === 'Orden de compra / Tesorería' ? 'selected' : ''}>Orden de compra / Tesorería</option></select></label>
              <label class="f">Costo de flete confirmado (ARS)<input type="number" step="0.01" id="od_ship" value="${o.shipping_cost_ars != null ? o.shipping_cost_ars : ''}"></label>
              <label class="f">Seguimiento / Guía de despacho<input type="text" id="od_track" value="${esc(o.tracking_number || '')}" placeholder="Ej.: Andreani / Vía Cargo"></label>
              <label class="f">Notas internas del equipo<textarea id="od_notes" rows="3">${esc(o.internal_notes || '')}</textarea></label>
              <label class="f">Registrar nota en historial<input type="text" id="od_hnote" placeholder="Ej.: Se validó constancia SEDRONAR y se envió factura"></label>
            </div>
            <button class="btn primary block" style="margin-top:12px" onclick="ADMIN.saveOrder('${esc(o.number)}')">Guardar cambios del pedido</button>
          </section>

          <section class="panel">
            <h2>Datos del cliente</h2>
            <div class="small">
              <b>${esc(c.organization || c.full_name || 'Sin especificar')}</b><br>
              ${c.full_name ? esc(c.full_name) + '<br>' : ''}
              ${c.email ? esc(c.email) + ' · ' : ''}${esc(c.phone || '')}<br>
              ${c.cuit_dni ? 'CUIT/DNI: ' + esc(c.cuit_dni) + ' · ' + esc(c.iva_condition || '') + '<br>' : ''}
              ${c.expediente_oc ? 'Expediente / OC: ' + esc(c.expediente_oc) + '<br>' : ''}
              ${c.bill_other_entity ? '<b>Facturar a:</b> ' + esc(c.bill_entity_name) + ' (' + esc(c.bill_entity_cuit) + ')<br>' : ''}
              <b>Entrega:</b> ${esc(o.delivery_mode)} · ${esc([o.delivery_address, o.delivery_city, o.delivery_province, o.delivery_postal_code].filter(Boolean).join(', ') || 'Sin dirección')}<br>
              ${o.customer_notes ? '<b>Notas cliente:</b> ' + esc(o.customer_notes) + '<br>' : ''}
              ${o.missing_products_note ? '<b>Productos no listados:</b> ' + esc(o.missing_products_note) : ''}
            </div>
          </section>

          <section class="panel">
            <h2>Historial (${o.history.length})</h2>
            ${o.history.map((h) => `<div class="msg"><div class="h"><b>${esc(h.actor_name)}</b><span>${fdate(h.created_at)}</span></div><div>${esc(h.note)}</div></div>`).join('')}
          </section>
        </aside>
      </div>`;
  }

  async function renderProducts() {
    const [prods, cats] = await Promise.all([
      req('/api/admin/products?' + new URLSearchParams(Object.assign({}, adminState.prodSearch ? { q: adminState.prodSearch } : {}, adminState.prodCat ? { category_id: adminState.prodCat } : {})).toString()),
      req('/api/admin/categories'),
    ]);
    adminState.products = prods;
    adminState.categories = cats;

    return `
      <section class="panel">
        <div class="admin-bar">
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;flex:1">
            <input type="text" id="ap_q" value="${esc(adminState.prodSearch)}" placeholder="Buscar por nombre o código SKU…" style="max-width:280px" onkeydown="if(event.key==='Enter')ADMIN.filterProducts()">
            <select id="ap_cat" style="max-width:220px" onchange="ADMIN.filterProducts()">
              <option value="">Todas las categorías</option>
              ${cats.map((c) => `<option value="${c.id}" ${String(adminState.prodCat) === String(c.id) ? 'selected' : ''}>${esc(c.name)} (${c.product_count})</option>`).join('')}
            </select>
            <button class="btn sm" onclick="ADMIN.filterProducts()">Filtrar</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn sm" onclick="ADMIN.openCategoryModal()">Gestionar categorías</button>
            <button class="btn sm primary" onclick="ADMIN.openProductModal(null)">+ Nuevo producto</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="t">
            <thead><tr><th>SKU</th><th>Producto</th><th>Presentaciones (US$ s/IVA)</th><th>IVA</th><th>Disponibilidad</th><th>Controlado</th><th>Flags</th><th>Acciones</th></tr></thead>
            <tbody>
              ${prods.map((p) => `<tr style="${p.is_active ? '' : 'opacity:.55'}">
                <td class="mono">${esc(p.sku)}</td>
                <td><b>${esc(p.name)}</b><div class="small muted">${esc(p.category)}${p.subcategory ? ' · ' + esc(p.subcategory) : ''} · ${esc(p.lead_time)}</div></td>
                <td class="small">${p.variants.map((v) => `${esc(v.label)}: <b>${usd(v.price_usd)}</b>`).join('<br>')}</td>
                <td>${String(p.iva_rate).replace('.', ',')}%</td>
                <td>
                  <select style="min-width:125px" onchange="ADMIN.quickProductPatch(${p.id},{stock_status:this.value})">
                    ${Object.keys(STOCK_LABELS).map((k) => `<option value="${k}" ${p.stock_status === k ? 'selected' : ''}>${STOCK_LABELS[k]}</option>`).join('')}
                  </select>
                </td>
                <td><input type="checkbox" ${p.is_controlled ? 'checked' : ''} onchange="ADMIN.quickProductPatch(${p.id},{is_controlled:this.checked})" title="Producto controlado SEDRONAR/RENPRE"></td>
                <td class="small">${p.is_new ? '<span class="tag">Nuevo</span> ' : ''}${p.is_offer ? '<span class="tag off">Oferta</span> ' : ''}${!p.is_active ? '<span class="st r">Inactivo</span>' : ''}</td>
                <td style="white-space:nowrap">
                  <button class="btn sm" onclick="ADMIN.openProductModal(${p.id})">Editar</button>
                  <button class="btn sm ${p.is_active ? 'danger' : 'green'}" onclick="ADMIN.toggleProductActive(${p.id},${!p.is_active})">${p.is_active ? 'Desactivar' : 'Activar'}</button>
                </td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </section>`;
  }

  async function renderConfig() {
    const [cfg, rates] = await Promise.all([req('/api/admin/config'), req('/api/admin/exchange-rates?limit=15')]);
    adminState.config = cfg;
    adminState.rates = rates;
    const r = cfg.exchange_rate;

    return `
      <div class="two" style="grid-template-columns:1fr 1fr">
        <section class="panel">
          <h2>Cotización dólar vendedor BNA</h2>
          <div style="font-size:2rem;font-weight:800" class="num">$ ${num2(r.rate_ars)}</div>
          <div class="small muted">${esc(r.source)} · ${fdate(r.fetched_at)} · modo <b>${esc(r.mode)}</b></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
            <button class="btn primary" onclick="ADMIN.syncBna()">Actualizar desde Banco Nación ahora</button>
          </div>
          <div class="fg" style="margin-top:14px">
            <label class="f">Tasa manual autorizada (ARS)<input type="number" step="0.01" id="ac_manRate" placeholder="Ej.: 1660.00"></label>
            <label class="f">Motivo / nota<input type="text" id="ac_manNote" placeholder="Contingencia o ajuste comercial"></label>
          </div>
          <button class="btn" style="margin-top:10px" onclick="ADMIN.setManualRate()">Aplicar tasa manual</button>
          <p class="small muted" style="margin-top:10px">Un cambio en el dólar no modifica presupuestos ni pedidos ya emitidos.</p>
          <div class="table-wrap" style="margin-top:12px">
            <table class="t">
              <thead><tr><th>Fecha</th><th class="right">Tasa ARS</th><th>Fuente</th><th>Estado</th></tr></thead>
              <tbody>
                ${rates.map((x) => `<tr><td class="small">${fdate(x.fetched_at)}</td><td class="right num"><b>${num2(x.rate_ars)}</b></td><td class="small">${esc(x.source)}</td><td>${x.is_active ? stBadge('OK') : (x.sync_status === 'failed' ? stBadge('failed') : '<span class="small muted">Histórico</span>')}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel">
          <h2>Reglas comerciales y datos del negocio</h2>
          <div class="fg">
            <label class="f">Envío gratis mínimo (US$ s/IVA)<input type="number" step="0.01" id="cf_free" value="${cfg.free_shipping_min_usd}"></label>
            <label class="f">Validez del presupuesto (días)<input type="number" id="cf_val" value="${cfg.budget_validity_days}"></label>
            <label class="f">Descuento volumen mínimo (US$ s/IVA)<input type="number" step="0.01" id="cf_vmin" value="${cfg.volume_discount_min_usd}"></label>
            <label class="f">Descuento volumen (%)<input type="number" step="0.01" id="cf_vpct" value="${cfg.volume_discount_pct}"></label>
            <label class="f">WhatsApp pedidos (solo dígitos)<input type="text" id="cf_wa" value="${esc(cfg.whatsapp_number)}"></label>
            <label class="f">WhatsApp visible<input type="text" id="cf_wad" value="${esc(cfg.whatsapp_display)}"></label>
            <label class="f">Email comercial<input type="email" id="cf_mail" value="${esc(cfg.business_email)}"></label>
            <label class="f">CUIT Distrilab<input type="text" id="cf_cuit" value="${esc(cfg.business_cuit)}"></label>
            <label class="f full">Dirección<input type="text" id="cf_addr" value="${esc(cfg.business_address)}"></label>
            <label class="f full">Horarios de atención<input type="text" id="cf_hrs" value="${esc(cfg.business_hours)}"></label>
            <label class="f full">Zonas de envío gratis (una por línea)<textarea id="cf_zones" rows="2">${esc((cfg.free_shipping_zones || []).join('\n'))}</textarea></label>
            <label class="f full">Exclusiones de envío gratis<textarea id="cf_excl" rows="2">${esc(cfg.free_shipping_exclusions)}</textarea></label>
            <label class="f full">Condiciones del presupuesto PDF<textarea id="cf_cond" rows="3">${esc(cfg.budget_conditions)}</textarea></label>
            <label class="f full">Nota sobre referencia en pesos<textarea id="cf_arsnote" rows="2">${esc(cfg.ars_reference_note)}</textarea></label>
          </div>
          <button class="btn primary block" style="margin-top:14px" onclick="ADMIN.saveConfig()">Guardar configuración comercial</button>
        </section>
      </div>`;
  }

  async function renderQuotes() {
    const [quotes, regrets] = await Promise.all([
      req('/api/admin/quotes'),
      hasPerm('orders:read') ? req('/api/admin/regret-requests') : Promise.resolve([]),
    ]);
    adminState.quotes = quotes;
    adminState.regrets = regrets;

    return `
      <section class="panel">
        <h2>Solicitudes de cotización por volumen, licitaciones y distribuidores (${quotes.length})</h2>
        <div class="table-wrap">
          <table class="t">
            <thead><tr><th>N.º</th><th>Tipo</th><th>Fecha</th><th>Producto / Cantidad</th><th>Contacto</th><th>Estado / Respuesta</th></tr></thead>
            <tbody>
              ${quotes.length ? quotes.map((q) => `<tr>
                <td><b>${esc(q.number)}</b></td>
                <td>${stBadge(q.quote_type)}</td>
                <td class="small">${fdate(q.created_at)}</td>
                <td><b>${esc(q.product_name || 'Consulta general')}</b><div class="small muted">Cantidad: ${q.quantity || '—'}</div></td>
                <td class="small"><b>${esc(q.contact_name || q.organization || '')}</b><br>${esc(q.contact_info)}<div class="muted">${esc(q.notes || '')}</div></td>
                <td>
                  ${stBadge(q.status)}
                  ${q.admin_response ? `<div class="small" style="margin-top:4px">${esc(q.admin_response)}</div>` : ''}
                  <div style="display:flex;gap:6px;margin-top:6px">
                    <input type="text" id="qr_${q.id}" placeholder="Registrar respuesta comercial…" style="min-width:190px">
                    <button class="btn sm primary" onclick="ADMIN.replyQuote(${q.id})">Guardar</button>
                  </div>
                </td>
              </tr>`).join('') : '<tr><td colspan="6" class="muted">No hay solicitudes registradas.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
      <section class="panel">
        <h2>Solicitudes de botón de arrepentimiento (${regrets.length})</h2>
        <div class="table-wrap">
          <table class="t">
            <thead><tr><th>Código</th><th>Pedido</th><th>Email</th><th>Motivo</th><th>Fecha</th><th>Estado</th></tr></thead>
            <tbody>
              ${regrets.length ? regrets.map((r) => `<tr><td><b>${esc(r.code)}</b></td><td>${esc(r.order_number)}</td><td>${esc(r.email)}</td><td class="small">${esc(r.reason || '—')}</td><td class="small">${fdate(r.created_at)}</td><td>${stBadge(r.status)}</td></tr>`).join('') : '<tr><td colspan="6" class="muted">Sin solicitudes de arrepentimiento.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>`;
  }

  async function renderWhatsApp() {
    const data = await req('/api/admin/whatsapp/events');
    adminState.waEvents = data;
    return `
      <section class="panel">
        <h2>Integración WhatsApp Business Cloud API (Meta)</h2>
        <div class="${data.configured ? 'alert ok' : 'alert'}" style="margin-bottom:14px">
          ${data.configured
            ? '<b>Conectado a Meta Cloud API:</b> las respuestas automáticas para pedidos normales y con productos controlados están activas.'
            : '<b>Integración implementada y lista para activar:</b> faltan las credenciales externas de Meta (<code>WHATSAPP_API_ENABLED=true</code>, <code>WHATSAPP_PHONE_NUMBER_ID</code>, <code>WHATSAPP_ACCESS_TOKEN</code>, <code>WHATSAPP_VERIFY_TOKEN</code>, <code>WHATSAPP_APP_SECRET</code>). Webhook listo en <code>/api/webhooks/whatsapp</code>.'}
        </div>
        <div class="table-wrap">
          <table class="t">
            <thead><tr><th>Fecha</th><th>Dirección</th><th>Pedido</th><th>Tipo</th><th>Teléfono</th><th>Estado</th><th>Mensaje / Error</th><th></th></tr></thead>
            <tbody>
              ${data.events.length ? data.events.map((e) => `<tr>
                <td class="small">${fdate(e.created_at)}</td>
                <td class="small">${esc(e.direction)}</td>
                <td><b>${esc(e.order_number || '—')}</b><div class="small muted">${esc(e.budget_number || '')}</div></td>
                <td class="small">${esc(e.message_type)}</td>
                <td class="mono">${esc(e.phone_number || '—')}</td>
                <td>${stBadge(e.status)}<div class="small muted">Intentos: ${e.attempts}</div></td>
                <td class="small">${esc((e.message_text || '').slice(0, 140))}${e.last_error ? `<div style="color:var(--red)">${esc(e.last_error)}</div>` : ''}</td>
                <td>${['failed', 'pending_credentials'].includes(e.status) && hasPerm('whatsapp:write') ? `<button class="btn sm" onclick="ADMIN.retryWa(${e.id})">Reintentar</button>` : ''}</td>
              </tr>`).join('') : '<tr><td colspan="8" class="muted">Todavía no se registraron eventos de WhatsApp.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>`;
  }

  async function renderUsersAndAudit() {
    const [users, roles, logs] = await Promise.all([
      hasPerm('users:read') ? req('/api/admin/users') : Promise.resolve([]),
      hasPerm('users:read') ? req('/api/admin/roles') : Promise.resolve([]),
      hasPerm('audit:read') ? req('/api/admin/audit-logs?limit=80') : Promise.resolve([]),
    ]);
    adminState.users = users;
    adminState.roles = roles;
    adminState.auditLogs = logs;

    return `
      ${hasPerm('users:read') ? `
      <section class="panel">
        <div class="admin-bar">
          <h2 style="margin:0">Usuarios y permisos del panel (${users.length})</h2>
          ${hasPerm('users:write') ? '<button class="btn sm primary" onclick="ADMIN.openUserModal()">+ Nuevo usuario</button>' : ''}
        </div>
        <div class="table-wrap">
          <table class="t">
            <thead><tr><th>Nombre</th><th>Email</th><th>Rol</th><th>Estado</th><th>Último ingreso</th><th></th></tr></thead>
            <tbody>
              ${users.map((u) => `<tr>
                <td><b>${esc(u.full_name)}</b></td>
                <td>${esc(u.email)}</td>
                <td>${stBadge(u.role_name)}</td>
                <td>${u.is_active ? stBadge('OK') : stBadge('Cancelado')}</td>
                <td class="small">${fdate(u.last_login_at)}</td>
                <td>${hasPerm('users:write') && u.id !== currentUser.id ? `<button class="btn sm" onclick="ADMIN.toggleUser(${u.id},${!u.is_active})">${u.is_active ? 'Desactivar' : 'Activar'}</button>` : ''}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </section>` : ''}
      ${hasPerm('audit:read') ? `
      <section class="panel">
        <h2>Registro de auditoría administrativa</h2>
        <div class="table-wrap">
          <table class="t">
            <thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Entidad</th><th>Detalle</th><th>IP</th></tr></thead>
            <tbody>
              ${logs.map((l) => `<tr><td class="small">${fdate(l.created_at)}</td><td class="small">${esc(l.user_email)}</td><td class="mono">${esc(l.action)}</td><td class="small">${esc(l.entity_type)} #${esc(l.entity_id || '')}</td><td class="small muted">${esc(JSON.stringify(l.details || {}))}</td><td class="mono">${esc(l.ip_address || '')}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </section>` : ''}`;
  }

  // ---- Action Handlers ----
  function setOrderFilter(s) {
    adminState.orderFilter = s;
    render('pedidos');
  }
  function filterOrders() {
    adminState.orderSearch = (document.getElementById('ao_q')?.value || '').trim();
    adminState.orderControlledOnly = !!document.getElementById('ao_ctl')?.checked;
    render('pedidos');
  }
  function filterProducts() {
    adminState.prodSearch = (document.getElementById('ap_q')?.value || '').trim();
    adminState.prodCat = document.getElementById('ap_cat')?.value || '';
    render('productos');
  }

  async function saveOrder(num) {
    const shipRaw = document.getElementById('od_ship').value.trim();
    const payload = {
      status: document.getElementById('od_status').value,
      controlled_status: document.getElementById('od_ctrl').value,
      common_items_can_proceed: document.getElementById('od_common').checked,
      invoice_number: document.getElementById('od_inv').value.trim() || null,
      payment_method: document.getElementById('od_pay').value || null,
      shipping_cost_ars: shipRaw !== '' ? Number(shipRaw) : null,
      tracking_number: document.getElementById('od_track').value.trim() || null,
      internal_notes: document.getElementById('od_notes').value,
      history_note: document.getElementById('od_hnote').value.trim() || null,
    };
    try {
      await req(`/api/admin/orders/${encodeURIComponent(num)}`, { method: 'PATCH', body: payload });
      toast('Pedido actualizado');
      render('pedido', num);
    } catch (e) {
      toast(e.message);
    }
  }

  async function updateOrderItem(num, itemId, patch) {
    try {
      await req(`/api/admin/orders/${encodeURIComponent(num)}/items/${itemId}`, { method: 'PATCH', body: patch });
      toast('Artículo actualizado');
    } catch (e) {
      toast(e.message);
    }
  }

  async function reviewDoc(docId, status, orderNum) {
    const notes = prompt(`Nota de revisión para estado "${status}" (opcional):`, '') ?? '';
    try {
      await req(`/api/admin/documents/${docId}`, { method: 'PATCH', body: { status, review_notes: notes } });
      toast(`Documentación marcada como ${status}`);
      render('pedido', orderNum);
    } catch (e) {
      toast(e.message);
    }
  }

  async function dispatchAutoReply(num) {
    try {
      const res = await req(`/api/admin/orders/${encodeURIComponent(num)}/whatsapp-auto-reply`, { method: 'POST' });
      toast(res.duplicate ? 'La respuesta automática ya fue registrada para este pedido.' : `Respuesta registrada (${res.status})`);
      render('pedido', num);
    } catch (e) {
      toast(e.message);
    }
  }

  async function quickProductPatch(pid, patch) {
    try {
      await req(`/api/admin/products/${pid}`, { method: 'PUT', body: patch });
      toast('Producto actualizado');
      window.DL.refreshCatalog();
    } catch (e) {
      toast(e.message);
    }
  }

  async function toggleProductActive(pid, active) {
    try {
      if (!active) await req(`/api/admin/products/${pid}`, { method: 'DELETE' });
      else await req(`/api/admin/products/${pid}`, { method: 'PUT', body: { is_active: true } });
      toast(active ? 'Producto activado' : 'Producto desactivado');
      window.DL.refreshCatalog();
      render('productos');
    } catch (e) {
      toast(e.message);
    }
  }

  function openProductModal(pid) {
    const p = pid ? adminState.products.find((x) => x.id === pid) : null;
    const cats = adminState.categories;
    const variants = p ? p.variants : [{ id: null, label: 'Unidad', sku: '', price_usd: 0 }];

    const varRowHtml = (v, idx) => `
      <div class="variant-row" data-vrow="${idx}">
        <input type="hidden" class="v_id" value="${v.id || ''}">
        <input type="text" class="v_lbl" value="${esc(v.label)}" placeholder="Presentación (ej. 50 mL)">
        <input type="text" class="v_sku" value="${esc(v.sku || '')}" placeholder="SKU variante">
        <input type="number" step="0.01" min="0" class="v_usd" value="${v.price_usd}" placeholder="US$">
        <button type="button" class="btn sm danger" onclick="this.closest('.variant-row').remove()">✕</button>
      </div>`;

    openModal(
      p ? `Editar producto · ${p.sku}` : 'Nuevo producto',
      `<form onsubmit="ADMIN.saveProduct(event,${p ? p.id : 'null'})">
        <div class="fg">
          <label class="f">Código SKU *<input type="text" id="pm_sku" required value="${esc(p ? p.sku : '')}"></label>
          <label class="f">Categoría *<select id="pm_cat">${cats.map((c) => `<option value="${c.id}" ${p && p.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
          <label class="f full">Nombre del producto *<input type="text" id="pm_name" required value="${esc(p ? p.name : '')}"></label>
          <label class="f">Subcategoría<input type="text" id="pm_sub" value="${esc(p ? p.subcategory : '')}"></label>
          <label class="f">Plazo de entrega<input type="text" id="pm_lead" value="${esc(p ? p.lead_time : '24–48 h hábiles')}"></label>
          <label class="f">IVA *<select id="pm_iva">${[21, 10.5, 0].map((x) => `<option value="${x}" ${p && Number(p.iva_rate) === x ? 'selected' : ''}>${String(x).replace('.', ',')}%</option>`).join('')}</select></label>
          <label class="f">Disponibilidad *<select id="pm_stock">${Object.keys(STOCK_LABELS).map((k) => `<option value="${k}" ${p && p.stock_status === k ? 'selected' : ''}>${STOCK_LABELS[k]}</option>`).join('')}</select></label>
          <label class="f">Stock numérico (opcional)<input type="number" min="0" id="pm_sqty" value="${p && p.stock_qty != null ? p.stock_qty : ''}"></label>
          <label class="f">Precio lista anterior oferta US$ (opcional)<input type="number" step="0.01" min="0" id="pm_cmp" value="${p && p.offer_compare_usd != null ? p.offer_compare_usd : ''}"></label>
          <label class="f full">URL de imagen<input type="text" id="pm_img" value="${esc(p ? p.image_url : '')}" placeholder="https://... o subir imagen abajo"></label>
          ${p ? `<label class="f full">Subir nueva imagen (PNG/JPG/WEBP)<input type="file" id="pm_file" accept="image/png,image/jpeg,image/webp" onchange="ADMIN.uploadProductImage(${p.id})"></label>` : ''}
          <label class="f full">Descripción técnica<textarea id="pm_desc" rows="2">${esc(p ? p.description : '')}</textarea></label>
          <div class="full" style="display:flex;gap:16px;flex-wrap:wrap">
            <label class="chk"><input type="checkbox" id="pm_ctl" ${p && p.is_controlled ? 'checked' : ''}> Producto controlado (SEDRONAR/RENPRE)</label>
            <label class="chk"><input type="checkbox" id="pm_new" ${p && p.is_new ? 'checked' : ''}> Novedad</label>
            <label class="chk"><input type="checkbox" id="pm_off" ${p && p.is_offer ? 'checked' : ''}> Oferta</label>
            <label class="chk"><input type="checkbox" id="pm_act" ${!p || p.is_active ? 'checked' : ''}> Activo</label>
          </div>
        </div>
        <h3 style="margin:16px 0 8px;font-size:.95rem">Presentaciones y precios (US$ sin IVA)</h3>
        <div id="pm_vars">${variants.map(varRowHtml).join('')}</div>
        <button type="button" class="btn sm" onclick="ADMIN.addVariantRow()">+ Agregar presentación</button>
        <div style="display:flex;gap:8px;margin-top:16px">
          <button type="submit" class="btn primary">Guardar producto</button>
          <button type="button" class="btn" onclick="API.closeModal()">Cancelar</button>
        </div>
      </form>`
    );
  }

  function addVariantRow() {
    const box = document.getElementById('pm_vars');
    const div = document.createElement('div');
    div.className = 'variant-row';
    div.innerHTML = `<input type="hidden" class="v_id" value=""><input type="text" class="v_lbl" placeholder="Presentación"><input type="text" class="v_sku" placeholder="SKU variante"><input type="number" step="0.01" min="0" class="v_usd" value="0" placeholder="US$"><button type="button" class="btn sm danger" onclick="this.closest('.variant-row').remove()">✕</button>`;
    box.appendChild(div);
  }

  async function saveProduct(e, pid) {
    e.preventDefault();
    const vRows = [...document.querySelectorAll('#pm_vars .variant-row')].map((row, idx) => ({
      id: row.querySelector('.v_id').value ? Number(row.querySelector('.v_id').value) : null,
      label: row.querySelector('.v_lbl').value.trim(),
      sku: row.querySelector('.v_sku').value.trim(),
      price_usd: Number(row.querySelector('.v_usd').value || 0),
      sort_order: idx,
      is_active: true,
    })).filter((v) => v.label);

    if (!vRows.length) {
      toast('Agregá al menos una presentación.');
      return;
    }

    const sqty = document.getElementById('pm_sqty').value.trim();
    const cmp = document.getElementById('pm_cmp').value.trim();
    const body = {
      sku: document.getElementById('pm_sku').value.trim(),
      name: document.getElementById('pm_name').value.trim(),
      category_id: Number(document.getElementById('pm_cat').value),
      subcategory: document.getElementById('pm_sub').value.trim(),
      description: document.getElementById('pm_desc').value.trim(),
      image_url: document.getElementById('pm_img').value.trim(),
      iva_rate: Number(document.getElementById('pm_iva').value),
      stock_status: document.getElementById('pm_stock').value,
      stock_qty: sqty !== '' ? Number(sqty) : null,
      lead_time: document.getElementById('pm_lead').value.trim(),
      is_controlled: document.getElementById('pm_ctl').checked,
      is_new: document.getElementById('pm_new').checked,
      is_offer: document.getElementById('pm_off').checked,
      offer_compare_usd: cmp !== '' ? Number(cmp) : null,
      is_active: document.getElementById('pm_act').checked,
      variants: vRows,
    };

    try {
      if (pid) await req(`/api/admin/products/${pid}`, { method: 'PUT', body });
      else await req('/api/admin/products', { method: 'POST', body });
      closeModal();
      toast(pid ? 'Producto actualizado' : 'Producto creado');
      window.DL.refreshCatalog();
      render('productos');
    } catch (err) {
      toast(err.message);
    }
  }

  async function uploadProductImage(pid) {
    const file = document.getElementById('pm_file').files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await req(`/api/admin/products/${pid}/upload-image`, { method: 'POST', body: fd });
      document.getElementById('pm_img').value = res.url;
      toast('Imagen subida correctamente');
    } catch (err) {
      toast(err.message);
    }
  }

  function openCategoryModal() {
    openModal(
      'Gestión de categorías',
      `<div class="fg" style="margin-bottom:14px">
        <label class="f">Nueva categoría<input type="text" id="cm_name" placeholder="Ej.: EQUIPAMIENTO"></label>
        <label class="f">&nbsp;<button class="btn primary" onclick="ADMIN.createCategory()">Crear categoría</button></label>
      </div>
      <table class="t"><thead><tr><th>Nombre</th><th>Productos</th><th>Orden</th><th></th></tr></thead><tbody>
        ${adminState.categories.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td>${c.product_count}</td><td>${c.sort_order}</td><td>${c.product_count === 0 ? `<button class="btn sm danger" onclick="ADMIN.deleteCategory(${c.id})">Eliminar</button>` : '<span class="small muted">En uso</span>'}</td></tr>`).join('')}
      </tbody></table>`
    );
  }

  async function createCategory() {
    const name = document.getElementById('cm_name').value.trim();
    if (!name) return;
    try {
      await req('/api/admin/categories', { method: 'POST', body: { name } });
      closeModal();
      toast('Categoría creada');
      render('productos');
    } catch (e) {
      toast(e.message);
    }
  }

  async function deleteCategory(id) {
    try {
      await req(`/api/admin/categories/${id}`, { method: 'DELETE' });
      closeModal();
      toast('Categoría eliminada');
      render('productos');
    } catch (e) {
      toast(e.message);
    }
  }

  async function syncBna() {
    try {
      const res = await req('/api/admin/exchange-rates/sync', { method: 'POST' });
      toast(res.ok ? `Cotización BNA actualizada: $ ${num2(res.active_rate.rate_ars)}` : `Fallo BNA: ${res.error}`);
      window.DL.refreshCatalog();
      render('config');
    } catch (e) {
      toast(e.message);
    }
  }

  async function setManualRate() {
    const val = Number(document.getElementById('ac_manRate').value);
    const notes = document.getElementById('ac_manNote').value.trim();
    if (!val || val <= 0) {
      toast('Ingresá una cotización válida');
      return;
    }
    try {
      await req('/api/admin/exchange-rates/manual', { method: 'POST', body: { rate_ars: val, notes } });
      toast('Tasa manual aplicada');
      window.DL.refreshCatalog();
      render('config');
    } catch (e) {
      toast(e.message);
    }
  }

  async function saveConfig() {
    const zones = document.getElementById('cf_zones').value.split('\n').map((s) => s.trim()).filter(Boolean);
    const body = {
      free_shipping_min_usd: Number(document.getElementById('cf_free').value),
      budget_validity_days: Number(document.getElementById('cf_val').value),
      volume_discount_min_usd: Number(document.getElementById('cf_vmin').value),
      volume_discount_pct: Number(document.getElementById('cf_vpct').value),
      whatsapp_number: document.getElementById('cf_wa').value.trim(),
      whatsapp_display: document.getElementById('cf_wad').value.trim(),
      business_email: document.getElementById('cf_mail').value.trim(),
      business_cuit: document.getElementById('cf_cuit').value.trim(),
      business_address: document.getElementById('cf_addr').value.trim(),
      business_hours: document.getElementById('cf_hrs').value.trim(),
      free_shipping_zones: zones,
      free_shipping_exclusions: document.getElementById('cf_excl').value.trim(),
      budget_conditions: document.getElementById('cf_cond').value.trim(),
      ars_reference_note: document.getElementById('cf_arsnote').value.trim(),
    };
    try {
      await req('/api/admin/config', { method: 'PUT', body });
      toast('Configuración comercial guardada');
      window.DL.refreshCatalog();
      render('config');
    } catch (e) {
      toast(e.message);
    }
  }

  async function replyQuote(id) {
    const resp = document.getElementById(`qr_${id}`).value.trim();
    if (!resp) {
      toast('Escribí una respuesta');
      return;
    }
    try {
      await req(`/api/admin/quotes/${id}`, { method: 'PATCH', body: { status: 'Respondida', admin_response: resp } });
      toast('Respuesta registrada');
      render('cotizaciones');
    } catch (e) {
      toast(e.message);
    }
  }

  async function retryWa(id) {
    try {
      const res = await req(`/api/admin/whatsapp/events/${id}/retry`, { method: 'POST' });
      toast(`Estado tras reintento: ${res.status}`);
      render('whatsapp');
    } catch (e) {
      toast(e.message);
    }
  }

  function openUserModal() {
    openModal(
      'Nuevo usuario del panel',
      `<form onsubmit="ADMIN.createUser(event)">
        <div class="fg">
          <label class="f">Nombre completo *<input type="text" id="nu_name" required></label>
          <label class="f">Correo electrónico *<input type="email" id="nu_email" required></label>
          <label class="f">Rol *<select id="nu_role">${adminState.roles.map((r) => `<option value="${esc(r.code)}">${esc(r.name)}</option>`).join('')}</select></label>
          <label class="f">Contraseña inicial (mín. 8) *<input type="password" id="nu_pass" minlength="8" required></label>
        </div>
        <div style="margin-top:14px;display:flex;gap:8px"><button type="submit" class="btn primary">Crear usuario</button><button type="button" class="btn" onclick="API.closeModal()">Cancelar</button></div>
      </form>`
    );
  }

  async function createUser(e) {
    e.preventDefault();
    try {
      await req('/api/admin/users', {
        method: 'POST',
        body: {
          full_name: document.getElementById('nu_name').value.trim(),
          email: document.getElementById('nu_email').value.trim(),
          role_code: document.getElementById('nu_role').value,
          password: document.getElementById('nu_pass').value,
        },
      });
      closeModal();
      toast('Usuario creado');
      render('usuarios');
    } catch (err) {
      toast(err.message);
    }
  }

  async function toggleUser(id, active) {
    try {
      await req(`/api/admin/users/${id}`, { method: 'PATCH', body: { is_active: active } });
      toast(active ? 'Usuario activado' : 'Usuario desactivado');
      render('usuarios');
    } catch (e) {
      toast(e.message);
    }
  }

  function openChangePassword() {
    openModal(
      'Cambiar mi contraseña',
      `<form onsubmit="ADMIN.changePassword(event)">
        <div class="fg" style="grid-template-columns:1fr">
          <label class="f">Contraseña actual *<input type="password" id="cp_old" required></label>
          <label class="f">Nueva contraseña (mín. 8 caracteres) *<input type="password" id="cp_new" minlength="8" required></label>
        </div>
        <div style="margin-top:14px"><button type="submit" class="btn primary">Actualizar contraseña</button></div>
      </form>`
    );
  }

  async function changePassword(e) {
    e.preventDefault();
    try {
      await req('/api/auth/change-password', {
        method: 'POST',
        body: {
          current_password: document.getElementById('cp_old').value,
          new_password: document.getElementById('cp_new').value,
        },
      });
      closeModal();
      toast('Contraseña actualizada');
    } catch (err) {
      toast(err.message);
    }
  }

  return {
    render,
    login,
    logout,
    setOrderFilter,
    filterOrders,
    filterProducts,
    saveOrder,
    updateOrderItem,
    reviewDoc,
    dispatchAutoReply,
    quickProductPatch,
    toggleProductActive,
    openProductModal,
    addVariantRow,
    saveProduct,
    uploadProductImage,
    openCategoryModal,
    createCategory,
    deleteCategory,
    syncBna,
    setManualRate,
    saveConfig,
    replyQuote,
    retryWa,
    openUserModal,
    createUser,
    toggleUser,
    openChangePassword,
    changePassword,
  };
})();
