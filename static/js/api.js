'use strict';

window.API = (() => {
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const nf2 = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nf0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
  const usd = (n) => 'US$ ' + nf2.format(Number(n || 0));
  const ars = (n) => '$ ' + nf0.format(Math.round(Number(n || 0)));
  const num2 = (n) => nf2.format(Number(n || 0));
  const fdate = (iso, time = true) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleDateString('es-AR') + (time ? ' ' + d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '');
  };
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '');

  let authToken = sessionStorage.getItem('dl_admin_jwt') || '';

  function setToken(t) {
    authToken = t || '';
    if (authToken) sessionStorage.setItem('dl_admin_jwt', authToken);
    else sessionStorage.removeItem('dl_admin_jwt');
  }

  function getToken() {
    return authToken;
  }

  async function req(url, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
    let body = opts.body;
    if (body && !(body instanceof FormData) && typeof body === 'object') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers,
      body,
      credentials: 'same-origin',
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { detail: text };
    }
    if (!res.ok) {
      const err = new Error((data && data.detail) || `Error HTTP ${res.status}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 3000);
  }

  function openModal(title, html, pdfUrl = null) {
    document.getElementById('mTitle').textContent = title;
    document.getElementById('doc').innerHTML = html;
    const pdfBtn = document.getElementById('mPdfLink');
    if (pdfUrl) {
      pdfBtn.href = pdfUrl;
      pdfBtn.classList.remove('hidden');
    } else {
      pdfBtn.classList.add('hidden');
    }
    document.getElementById('modal').classList.add('open');
  }

  function closeModal() {
    document.getElementById('modal').classList.remove('open');
  }

  const STOCK_LABELS = { ok: 'Disponible', confirm: 'A confirmar', out: 'Sin stock' };
  const ORDER_STATUSES = ['Recibido', 'Confirmado', 'Facturado', 'Pagado', 'Despachado', 'Cancelado'];
  const CONTROLLED_STATUSES = [
    'No aplica',
    'Pendiente documentación',
    'En revisión',
    'Aprobada',
    'Rechazada',
    'Parcial (comunes avanzan)',
  ];
  const ITEM_STATUSES = [
    'OK',
    'A confirmar',
    'Faltante',
    'Requiere habilitación',
    'Habilitación aprobada',
    'Habilitación rechazada',
  ];

  function stCls(s) {
    return (
      {
        Recibido: '',
        Confirmado: 'g',
        Facturado: 'a',
        Pagado: 'g',
        Despachado: 'g',
        Cancelado: 'r',
        'Pendiente documentación': 'p',
        'En revisión': 'a',
        'Parcial (comunes avanzan)': 'p',
        Aprobada: 'g',
        Rechazada: 'r',
        'No aplica': 'n',
        OK: 'g',
        'A confirmar': 'a',
        Faltante: 'r',
        'Requiere habilitación': 'p',
        'Habilitación aprobada': 'g',
        'Habilitación rechazada': 'r',
        Pendiente: 'a',
        'En gestión': 'a',
        Respondida: 'g',
        Cerrada: 'n',
        sent: 'g',
        delivered: 'g',
        received: 'g',
        pending_credentials: 'a',
        failed: 'r',
        queued: 'n',
      }[s] || ''
    );
  }

  const stBadge = (s) => `<span class="st ${stCls(s)}">${esc(s)}</span>`;

  return {
    esc,
    usd,
    ars,
    num2,
    fdate,
    cap,
    req,
    setToken,
    getToken,
    toast,
    openModal,
    closeModal,
    STOCK_LABELS,
    ORDER_STATUSES,
    CONTROLLED_STATUSES,
    ITEM_STATUSES,
    stBadge,
  };
})();
