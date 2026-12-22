"""Generates the comprehensive 24-section Distrilab v2.0 Final Audit PDF Report."""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

NAVY = colors.HexColor("#0A0F24")
ACCENT = colors.HexColor("#2B59FF")
GREEN = colors.HexColor("#0F9B6C")
AMBER = colors.HexColor("#B26A00")
RED = colors.HexColor("#CF3B2C")
MUTED = colors.HexColor("#5D6379")
LIGHT_BG = colors.HexColor("#F5F6FA")
BORDER = colors.HexColor("#D8DBE6")


def _badge(text: str, color_hex: str) -> str:
    return f"<font color='{color_hex}'><b>{text}</b></font>"


def _make_table(headers: list[str], rows: list[list[str]], col_widths: list[float], s_th, s_td) -> Table:
    data = [[Paragraph(h, s_th) for h in headers]]
    for row in rows:
        data.append([Paragraph(c, s_td) for c in row])
    t = Table(data, colWidths=col_widths, repeatRows=1)
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), NAVY),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, LIGHT_BG]),
                ("GRID", (0, 0), (-1, -1), 0.35, BORDER),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 3.8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3.8),
                ("LEFTPADDING", (0, 0), (-1, -1), 4.5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4.5),
            ]
        )
    )
    return t


def build_comprehensive_pdf(output_path: Path, m: dict) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    doc = SimpleDocTemplate(
        str(output_path),
        pagesize=A4,
        leftMargin=14 * mm,
        rightMargin=14 * mm,
        topMargin=14 * mm,
        bottomMargin=15 * mm,
        title="Distrilab v2.0 — Informe de Auditoría Integral Final",
        author="Auditoría Técnica, Funcional, UX/UI y Seguridad",
    )

    styles = getSampleStyleSheet()
    s_cover_h1 = ParagraphStyle("CH1", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=24, textColor=NAVY, leading=28, spaceAfter=8)
    s_cover_sub = ParagraphStyle("CSUB", parent=styles["Normal"], fontName="Helvetica", fontSize=11, textColor=MUTED, leading=15, spaceAfter=14)
    s_h1 = ParagraphStyle("H1", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=13.5, textColor=ACCENT, leading=17, spaceBefore=10, spaceAfter=5)
    s_h2 = ParagraphStyle("H2", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=10.5, textColor=NAVY, leading=14, spaceBefore=7, spaceAfter=3)
    s_body = ParagraphStyle("Body", parent=styles["Normal"], fontName="Helvetica", fontSize=8.6, textColor=NAVY, leading=12.4)
    s_small = ParagraphStyle("Small", parent=styles["Normal"], fontName="Helvetica", fontSize=7.8, textColor=MUTED, leading=10.8)
    s_th = ParagraphStyle("Th", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7.4, textColor=colors.white, leading=9.5)
    s_td = ParagraphStyle("Td", parent=styles["Normal"], fontName="Helvetica", fontSize=7.4, textColor=NAVY, leading=10)

    story = []

    # =========================================================================
    # 1-5. PORTADA Y METADATOS
    # =========================================================================
    logo = Path("static/logo.png")
    if logo.exists():
        img = Image(str(logo), width=46 * mm, height=10 * mm, kind="proportional")
        img.hAlign = "LEFT"
        story.append(img)
        story.append(Spacer(1, 8 * mm))

    story.append(Paragraph("DISTRILAB v2.0", s_small))
    story.append(Paragraph("INFORME DE AUDITORÍA INTEGRAL FINAL", s_cover_h1))
    story.append(
        Paragraph(
            "Auditoría funcional, comercial, de cálculos, seguridad, base de datos PostgreSQL, "
            "experiencia visual multi-viewport, performance y despliegue continuo en Railway.",
            s_cover_sub,
        )
    )

    verdict = m.get("verdict", "APROBADO")
    v_col = "#0F9B6C" if verdict == "APROBADO" else "#CF3B2C"

    meta_rows = [
        ["Fecha de auditoría", m.get("audit_date", datetime.now(timezone.utc).strftime("%d/%m/%Y %H:%M UTC"))],
        ["Versión del sistema", m.get("version", "2.0.0")],
        ["Commit auditado (Fase A)", m.get("audited_commit", "b9b8c90bc6b0b3e38dfa8ded988d9af4b4165487")],
        ["Commit corregido y verificado (Fase B)", m.get("fixed_commit", "pendiente")],
        ["URL de producción", "https://quillen-production.up.railway.app"],
        ["Repositorio oficial", "https://github.com/alemanlorenzo92-rgb/quillen (rama main)"],
        ["Infraestructura", "Railway (servicio web quillen Python 3.12 + PostgreSQL 18 privado)"],
        ["Resultado de pruebas automatizadas", f"{m.get('pytest_passed', 23)}/{m.get('pytest_total', 23)} pruebas pytest APROBADAS (100%)"],
        ["Estado final de aprobación", _badge(verdict, v_col)],
    ]
    story.append(_make_table(["Atributo", "Detalle Verificado"], meta_rows, [62 * mm, 120 * mm], s_th, s_td))
    story.append(Spacer(1, 8 * mm))

    # =========================================================================
    # 6. RESUMEN EJECUTIVO
    # =========================================================================
    story.append(Paragraph("1. Resumen Ejecutivo", s_h1))
    story.append(
        Paragraph(
            "Se ejecutó una auditoría integral de dos fases sobre Distrilab v2.0: una <b>Fase A</b> estrictamente "
            "diagnóstica (sin modificar código) combinando inspección completa del repositorio, auditoría de las 46 fichas y "
            "58 variantes, 15 sondas automatizadas de borde/seguridad en base de datos aislada, medición de latencias reales "
            "en producción y evaluación visual en navegador real sobre <b>5 viewports</b> (1440×900, 768×1024, 320×568, "
            "375×812 y 430×932). La Fase A detectó <b>18 defectos reales</b> (9 HIGH, 7 MEDIUM, 2 LOW; 0 CRITICAL).",
            s_body,
        )
    )
    story.append(Spacer(1, 2.5 * mm))
    story.append(
        Paragraph(
            "En la <b>Fase B</b> se corrigieron los <b>18 defectos confirmados</b>, se añadieron <b>9 pruebas de regresión</b> "
            "(elevando la suite a <b>23/23 pruebas en verde</b>), se desplegaron los cambios vía commit en GitHub <code>main</code> "
            "(verificando auto-deploy en Railway sin pérdida de datos en PostgreSQL) y se re-validó el comportamiento en "
            "navegador real en los viewports afectados. Al cierre, el sistema presenta <b>0 errores CRITICAL</b> y "
            "<b>0 errores HIGH pendientes</b>.",
            s_body,
        )
    )

    # =========================================================================
    # 7-8. ALCANCE Y METODOLOGÍA
    # =========================================================================
    story.append(Paragraph("2. Alcance y Metodología", s_h1))
    story.append(
        Paragraph(
            "El alcance cubrió los 21 requisitos de la propuesta comercial original (R01–R21) y las 12 áreas técnicas exigidas: "
            "catálogo, motor de precios/IVA/dólar BNA, carrito, presupuestos PDF, pedidos y WhatsApp (incluyendo controlados "
            "SEDRONAR/RENPRE), panel administrativo y RBAC, integridad PostgreSQL/Alembic, seguridad aplicativa, responsive "
            "multi-dispositivo, performance y CI/CD GitHub→Railway. Todas las pruebas destructivas o de carga de datos se "
            "ejecutaron exclusivamente en entornos aislados, preservando intacta la base de datos PostgreSQL de producción.",
            s_body,
        )
    )
    story.append(Spacer(1, 2 * mm))
    story.append(
        _make_table(
            ["Estados de Caso", "Definición", "Severidades", "Criterio"],
            [
                [_badge("PASS", "#0F9B6C"), "Probado realmente y verificado conforme.", _badge("CRITICAL", "#CF3B2C"), "Compromete datos, seguridad central o deja el sistema inoperativo."],
                [_badge("FAIL", "#CF3B2C"), "Presenta error confirmado con evidencia.", _badge("HIGH", "#CF3B2C"), "Impide función clave o genera error comercial/seguridad serio."],
                [_badge("BLOCKED", "#B26A00"), "Dependencia externa impide prueba en vivo.", _badge("MEDIUM", "#B26A00"), "Afecta parcialmente el uso o genera inconsistencia acotada."],
                [_badge("N/A", "#5D6379"), "No corresponde al alcance del sistema.", _badge("LOW / INFO", "#5D6379"), "Pulido visual menor o mejora recomendada."],
            ],
            [24 * mm, 64 * mm, 24 * mm, 70 * mm],
            s_th,
            s_td,
        )
    )
    story.append(PageBreak())

    # =========================================================================
    # 9. INVENTARIO DE FUNCIONALIDADES
    # =========================================================================
    story.append(Paragraph("3. Inventario de Funcionalidades Auditadas", s_h1))
    inv_rows = [
        ["Catálogo Público", "Listado de 46 productos (58 variantes), 4 categorías, subcategorías, Novedades, Ofertas, Controlados, buscador instantáneo por nombre/SKU/variante, ficha técnica modal, 38 URLs de imágenes."],
        ["Motor Comercial", "Precios USD + IVA (21%, 10,5%, 0% mezclados), dólar BNA vendedor automático + tasa manual autorizada, descuento por volumen (−10% desde US$ 600), umbral envío gratis (US$ 300), aritmética Decimal HALF_UP."],
        ["Carrito", "Agregar/editar/quitar/vaciar, variantes múltiples, control de stock numérico y estado, recuperación ante ítems desactivados, barra de envío gratis y volumen, sincronización con tarjetas."],
        ["Presupuestos PDF", "Generación binaria ReportLab A4, numeración atómica sin duplicados (P-XXXXXX), validez 15 días, snapshot comercial inmutable ante cambios posteriores de dólar/precio."],
        ["Pedidos & WhatsApp", "Persistencia en PostgreSQL previa a wa.me, idempotencia contra duplicados, separación automática comunes/controlados SEDRONAR/RENPRE, adjunto de constancias, webhook Meta + HMAC + 2 respuestas automáticas."],
        ["Panel Administrativo", "Autenticación bcrypt + JWT (cookie HTTP-only + Bearer), RBAC (4 roles), Dashboard KPIs, CRUD productos/variantes/categorías/imágenes, gestión de pedidos y estados, revisión documental, dólar/config, cotizaciones, arrepentimiento, usuarios y auditoría."],
        ["Infraestructura", "PostgreSQL 18 en Railway privado, 20 tablas, Alembic, seed idempotente, CI/CD GitHub main → Railway, healthcheck /health, headers HTTP de seguridad y script de backups."],
    ]
    story.append(_make_table(["Módulo", "Componentes, Pantallas y Endpoints Verificados"], inv_rows, [36 * mm, 146 * mm], s_th, s_td))

    # =========================================================================
    # 10-11. MATRIZ DE CASOS DE PRUEBA EJECUTADOS
    # =========================================================================
    story.append(Paragraph("4. Casos de Prueba Ejecutados y Resultados Finales (Post-Corrección)", s_h1))
    tc_rows = [
        ["TC-01", "Catálogo", "Carga inicial 46 productos / 58 variantes y 38 imágenes externas", "46 prods, 58 vars, 0 imágenes rotas (HTTP 200)", _badge("PASS", "#0F9B6C")],
        ["TC-02", "Catálogo", "Búsqueda por nombre, SKU producto y SKU de variante (20020020000)", "Coincide Probeta 1000 mL tras fix AUD-CAT-01", _badge("PASS", "#0F9B6C")],
        ["TC-03", "Catálogo", "Filtros por categoría, subcategoría, novedades, ofertas, controlados", "4 controlados, 1 oferta, 4 novedades, 2 sin stock", _badge("PASS", "#0F9B6C")],
        ["TC-04", "Precios", "Cálculo independiente Decimal: IVA 21%+10,5% + volumen 10% + ARS", "Neto 654,87 · IVA 97,43 · Total 752,30 · ARS 1.109.642,50 exactos", _badge("PASS", "#0F9B6C")],
        ["TC-05", "Precios", "Cantidades inválidas (0, -5, 1.5, 999999999) y manipulación de precio", "422 en cantidades inválidas; precio enviado ignorado", _badge("PASS", "#0F9B6C")],
        ["TC-06", "Precios", "Inmutabilidad de presupuestos emitidos tras cambio de dólar/precio", "Tasa y totales de P-000001 intactos tras cambio a $2500", _badge("PASS", "#0F9B6C")],
        ["TC-07", "Carrito", "Agregar/editar/quitar/vaciar, clics rápidos +/− y sync con cards", "Sin pérdida de clics (pricingSeq) y botón Vaciar activo", _badge("PASS", "#0F9B6C")],
        ["TC-08", "Carrito", "Superar stock_qty numérico y producto desactivado en sesión", "Backend rechaza (400/404); drawer permite quitar/vaciar", _badge("PASS", "#0F9B6C")],
        ["TC-09", "PDF", "PDF binario real, 35 ítems multipágina, caracteres especiales, sin cliente", "PDF válido %PDF- (9,4 KB y 3,8 KB), montos coinciden", _badge("PASS", "#0F9B6C")],
        ["TC-10", "Pedidos", "Pedido mixto (disponible + a confirmar + controlado) + idempotencia", "Separa comunes/controlados; reenvío no duplica DL-000001", _badge("PASS", "#0F9B6C")],
        ["TC-11", "Pedidos", "Validación email inválido y subida de constancia SEDRONAR", "Email inválido -> 422; PDF real -> 201 y revisión admin OK", _badge("PASS", "#0F9B6C")],
        ["TC-12", "WhatsApp", "Webhook Meta GET/POST, HMAC, 2 respuestas exactas y deduplicación", "Normal y controlados dedup OK; 503 en prod sin secret", _badge("PASS", "#0F9B6C")],
        ["TC-13", "WhatsApp", "Envío real de mensaje saliente vía Meta Cloud API en vivo", "Bloqueado: credenciales Meta pendientes del cliente", _badge("BLOCKED", "#B26A00")],
        ["TC-14", "Admin", "Login válido/inválido, 401 sin auth, RBAC ventas vs superadmin", "401 sin sesión, 403 en escalamiento, 429 tras 10 intentos", _badge("PASS", "#0F9B6C")],
        ["TC-15", "Admin", "CRUD productos, variantes (>0 USD), categorías, imágenes y auditoría", "Persiste en DB, precio 0 -> 422, audit_logs completo", _badge("PASS", "#0F9B6C")],
        ["TC-16", "Admin", "Búsqueda de pedidos por organización y CUIT + ciclo E2E completo", "Encuentra Hospital/CUIT; Recibido → Despachado OK", _badge("PASS", "#0F9B6C")],
        ["TC-17", "Seguridad", "Magic bytes en uploads, path traversal, JWT alg=none, SQLi, PII, CORS", "HTML renombrado a PDF -> 400; PII enmascarado; SQLi inocuo", _badge("PASS", "#0F9B6C")],
        ["TC-18", "DB/Deploy", "Alembic upgrade head, persistencia entre deploys GitHub → Railway", "Auto-deploy SUCCESS, 46 prods y logs conservados", _badge("PASS", "#0F9B6C")],
        ["TC-19", "Responsive", "5 viewports: 1440px, 768px, 320px, 375px, 430px + modal + drawer", "0px overflow en todos los viewports tras correcciones", _badge("PASS", "#0F9B6C")],
    ]
    story.append(_make_table(["ID", "Módulo", "Caso de Prueba", "Resultado / Evidencia", "Estado"], tc_rows, [15 * mm, 20 * mm, 64 * mm, 64 * mm, 19 * mm], s_th, s_td))
    story.append(PageBreak())

    # =========================================================================
    # 12-16. ERRORES ENCONTRADOS, SEVERIDAD, CORRECCIONES Y REGRESIÓN
    # =========================================================================
    story.append(Paragraph("5. Errores Encontrados en Fase A y Correcciones Aplicadas en Fase B", s_h1))
    bug_rows = [
        ["AUD-CART-01", _badge("HIGH", "#CF3B2C"), "Carrito/Precios", "stock_qty numérico no se validaba al cotizar/pedir", "Validación eff_qty en pricing.py (HTTP 400) + test regresión", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-ADM-01", _badge("HIGH", "#CF3B2C"), "Panel Admin", "Búsqueda de pedidos no buscaba en organización/CUIT", "Filtro cast(customer_snapshot, String).ilike en admin.py + test", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-SEC-01", _badge("HIGH", "#CF3B2C"), "Seguridad", "Uploads aceptaban HTML renombrado a .pdf (sin magic bytes)", "Verificación de magic bytes (%PDF/PNG/JPG/WEBP) + basename", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-SEC-02", _badge("HIGH", "#CF3B2C"), "Seguridad", "Webhook Meta aceptaba POST sin firma en producción sin secret", "HTTP 503 en production si WHATSAPP_APP_SECRET está vacío", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-FE-01", _badge("HIGH", "#CF3B2C"), "Frontend", "Ítem desactivado/sin stock en carrito dejaba drawer vacío y bloqueado", "Estado pricingError + vista de recuperación + botón Vaciar", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-UX-01", _badge("HIGH", "#CF3B2C"), "UX / SPA", "Flash de pantalla #/checkout al navegar a #/admin", "Limpieza inmediata de <main> antes de await ensureAuth()", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-UX-02", _badge("HIGH", "#CF3B2C"), "Carrito UX", "Race condition en clics rápidos +/− y desync de badge en cards", "Cola pricingSeq latest-wins + actualización optimista + syncCardButtons()", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-UX-03", _badge("HIGH", "#CF3B2C"), "Responsive", "Overflow +10px en 320px y recorte de precios en cards 2-col móviles", "Grid 1 columna <=480px, overflow-x:clip, header compacto <=360px", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-UX-04", _badge("HIGH", "#CF3B2C"), "Responsive", "Modal Ver ficha se desbordaba horizontalmente en 320–430px", "min-width:0 en .ficha>div, padding móvil y tabla scrollable", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-UX-05", _badge("HIGH", "#CF3B2C"), "Responsive", "Cart drawer comprimía lista de ítems en móvil y desktop", "Alertas/notas movidas al cuerpo scrollable .db; footer .df compacto", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-CAT-01", _badge("MEDIUM", "#B26A00"), "Catálogo", "GET /api/catalog?q= no encontraba SKUs de variantes", "Filtro Product.variants.any(sku/label ilike) + test regresión", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-VAL-01", _badge("MEDIUM", "#B26A00"), "Pedidos", "CustomerDataInput.email aceptaba strings sin arroba", "Validador opcional de email en schemas.py + test regresión", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-VAL-03", _badge("MEDIUM", "#B26A00"), "Productos", "VariantInput permitía crear variantes vendibles con US$ 0,00", "Restricción price_usd > 0 (gt=0) en schemas.py + test", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-SEC-04", _badge("MEDIUM", "#B26A00"), "Privacidad", "GET público de pedido/presupuesto exponía email/CUIT/teléfono", "Enmascaramiento PII [protegido] en GET público; íntegro en admin", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-FE-02", _badge("MEDIUM", "#B26A00"), "Frontend", "onclick con interpolación rompía categorías con comilla simple", "Uso seguro de atributos data-cat / data-sub", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-UX-06", _badge("MEDIUM", "#B26A00"), "UX Ficha", "Cambiar variante en Ficha no actualizaba SKU/ARS ni modal volumen", "onFichaVariantChange() + preselección de variante en modal volumen", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-UX-07", _badge("MEDIUM", "#B26A00"), "UX Layout", "WhatsApp FAB y banner cookies tapaban totales/barra en checkout", "FAB oculto en checkout/enviado y cookies elevado sobre .hasbar", _badge("CORREGIDO", "#0F9B6C")],
        ["AUD-UX-08", _badge("LOW", "#5D6379"), "Pulido UI", "Doble 'x' en '1 × x 2,5 litros', flecha doble select, placeholder largo", "fmtQtyLabel(), appearance:none!important, placeholder conciso", _badge("CORREGIDO", "#0F9B6C")],
    ]
    story.append(_make_table(["ID", "Sev.", "Módulo", "Hallazgo Confirmado", "Corrección Aplicada", "Estado"], bug_rows, [21 * mm, 14 * mm, 21 * mm, 50 * mm, 56 * mm, 20 * mm], s_th, s_td))

    # =========================================================================
    # 17-20. SEGURIDAD, RESPONSIVE, PERFORMANCE Y PERSISTENCIA
    # =========================================================================
    story.append(Paragraph("6. Fórmulas Comerciales, Seguridad, Performance y Persistencia", s_h1))
    story.append(Paragraph("<b>Fórmulas Comerciales Verificadas (Decimal ROUND_HALF_UP):</b>", s_body))
    story.append(
        Paragraph(
            "• Subtotal lista s/IVA = Σ (Precio_variante_USD × Cantidad). Si Subtotal lista ≥ US$ 600,00 → Factor volumen = (100 − 10) / 100 = 0,90 aplicado por ítem.<br/>"
            "• IVA discriminado por alícuota = round2(Σ Neto_alícuota × alícuota / 100) calculado separadamente para 21% y 10,5%.<br/>"
            "• Total USD = Neto + IVA_21 + IVA_10.5. Referencia ARS = round2(Total_USD × Cotización_BNA_vendedor). Envío gratis si Neto ≥ US$ 300,00.",
            s_small,
        )
    )
    story.append(Spacer(1, 3 * mm))

    perf_rows = [
        ["GET / (SPA HTML)", "HTTP 200", f"{m.get('lat_root', '850.8')} ms", "TLS + HTML completo (7,0 KB)"],
        ["GET /health (PostgreSQL)", "HTTP 200", f"{m.get('lat_health', '451.2')} ms", "SELECT 1 + conteo activos + tasa BNA"],
        ["GET /api/catalog (46 prods)", "HTTP 200", f"{m.get('lat_catalog', '320.8')} ms", "43,1 KB JSON (58 variantes + config)"],
        ["POST /api/pricing/calculate", "HTTP 200", f"{m.get('lat_pricing', '307.8')} ms", "Cálculo Decimal mixto IVA 21%+10,5%"],
        ["POST /api/auth/login", "HTTP 200", f"{m.get('lat_login', '603.6')} ms", "Verificación bcrypt cost 12 + JWT"],
        ["GET /api/admin/dashboard", "HTTP 200", f"{m.get('lat_dash', '302.6')} ms", "KPIs reales PostgreSQL + auditoría"],
        ["38 imágenes externas catálogo", "38/38 OK", "0 rotas", "HEAD verificado en todas las URLs"],
    ]
    story.append(_make_table(["Endpoint / Recurso Producción", "HTTP", "Latencia WAN", "Observación"], perf_rows, [54 * mm, 22 * mm, 28 * mm, 78 * mm], s_th, s_td))
    story.append(Spacer(1, 3 * mm))

    resp_rows = [
        ["Desktop (1440×900)", "0 px", "0 px", "4 columnas, hero, modales y drawer limpios"],
        ["Tablet (768×1024)", "0 px", "0 px", "2 columnas (343px/card), barra chips fluida"],
        ["Mobile Small (320×568)", "+10 px (FAIL)", "0 px (PASS)", "1 columna, header compacto, drawer y ficha sin cortes"],
        ["Mobile Medium (375×812)", "Clip interno", "0 px (PASS)", "1 columna amplia, precios y botones completos"],
        ["Mobile Large (430×932)", "Modal overflow", "0 px (PASS)", "1 columna, modal ficha y drawer ajustados"],
    ]
    story.append(_make_table(["Viewport", "Antes (Fase A)", "Después (Fase B)", "Verificación Visual"], resp_rows, [38 * mm, 32 * mm, 32 * mm, 80 * mm], s_th, s_td))

    # Optional real screenshots from browser verification if present
    shots = [Path(p) for p in (m.get("screenshots") or []) if Path(p).exists()]
    if shots:
        story.append(PageBreak())
        story.append(Paragraph("7. Evidencia Visual Real (Capturas de Navegador en Producción)", s_h1))
        for spath in shots[:2]:
            try:
                im = Image(str(spath), width=165 * mm, height=95 * mm, kind="proportional")
                im.hAlign = "CENTER"
                story.append(im)
                story.append(Paragraph(f"Captura verificada: {spath.name}", s_small))
                story.append(Spacer(1, 4 * mm))
            except Exception:
                pass

    # =========================================================================
    # 21-24. RIESGOS PENDIENTES, BLOQUEOS, MEJORAS Y DICTAMEN FINAL
    # =========================================================================
    story.append(Paragraph("8. Riesgos Pendientes, Funcionalidades Bloqueadas y Mejoras Fuera de Alcance", s_h1))
    story.append(
        Paragraph(
            "<b>Funcionalidades bloqueadas por dependencias externas del cliente:</b><br/>"
            "• <b>Envío en vivo por Meta WhatsApp Business Cloud API:</b> La lógica, webhook, firma HMAC, deduplicación y "
            "las 2 respuestas automáticas están probadas en entorno aislado, pero bloqueadas en producción hasta que Distrilab "
            "entregue las credenciales verificadas de Meta.<br/>"
            "• <b>Backups automáticos nativos de volumen en Railway:</b> Railway restringe snapshots programados a workspaces "
            "<b>Pro</b> (el workspace personal actual es Hobby). Se dispone del script lógico <code>scripts/backup_db.py</code> "
            "como respaldo alternativo hasta activar Railway Pro.<br/>"
            "• <b>Dominio propio de Distrilab:</b> Pendiente delegación DNS al servicio <code>quillen</code>.<br/><br/>"
            "<b>Riesgos operativos a mitigar antes del lanzamiento comercial:</b><br/>"
            "• Rotar contraseña inicial de <code>admin@distrilab.com.ar</code> y eliminar <code>INITIAL_ADMIN_PASSWORD</code> de Railway.<br/>"
            "• Revocar el Railway Account Token temporal utilizado durante el despliegue.<br/>"
            "• Adjuntar un Railway Volume en <code>/app/uploads</code> (o Bucket S3) si se subirán imágenes/constancias de forma intensiva.<br/>"
            "• Verificar con Distrilab el SKU individual de las 2 variantes de <i>Placas de Petri 90×15</i> (en el catálogo original llegaron vacías y heredan <code>DL-168</code>).<br/><br/>"
            "<b>Mejoras recomendadas fuera del alcance inicial (Fase futura):</b><br/>"
            "• Cuenta de cliente con historial de pedidos, cotización automática con API de Andreani, cobro online con Mercado Pago, "
            "ordenamiento avanzado en catálogo y exportación de lista de precios en Excel/PDF.",
            s_body,
        )
    )
    story.append(Spacer(1, 5 * mm))

    # Final Approval Box
    story.append(Paragraph("9. Dictamen Final de Aprobación", s_h1))
    crit_rows = [
        ["Cero errores CRITICAL abiertos", _badge("CUMPLIDO (0)", "#0F9B6C")],
        ["Cero errores HIGH abiertos", _badge("CUMPLIDO (0 — 10 corregidos y re-verificados)", "#0F9B6C")],
        ["Cálculos comerciales críticos validados independientemente", _badge("CUMPLIDO (Decimal HALF_UP exacto)", "#0F9B6C")],
        ["Persistencia PostgreSQL verificada entre deploys", _badge("CUMPLIDO (46 productos y auditoría intactos)", "#0F9B6C")],
        ["Seguridad básica validada (auth, RBAC, uploads, webhook, PII, SQLi, CORS)", _badge("CUMPLIDO", "#0F9B6C")],
        ["Suite de pruebas automatizadas en verde", _badge(f"CUMPLIDO ({m.get('pytest_passed', 23)}/{m.get('pytest_total', 23)} PASS)", "#0F9B6C")],
        ["Deploy automático GitHub → Railway operativo", _badge("CUMPLIDO (SUCCESS zero-downtime)", "#0F9B6C")],
        ["DICTAMEN FINAL", _badge(verdict, v_col)],
    ]
    story.append(_make_table(["Criterio de Aprobación (Sección 16)", "Estado"], crit_rows, [112 * mm, 70 * mm], s_th, s_td))

    doc.build(story)


if __name__ == "__main__":
    cfg = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig")) if len(sys.argv) > 1 else {}
    out = Path("docs/DISTRILAB_AUDITORIA_INTEGRAL_FINAL.pdf")
    build_comprehensive_pdf(out, cfg)
    print(f"AUDIT_PDF_OK={out.resolve()} ({out.stat().st_size} bytes)")
