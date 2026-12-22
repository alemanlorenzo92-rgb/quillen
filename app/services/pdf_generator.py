"""Real binary PDF generator for formal Distrilab budgets (Presupuestos) using ReportLab."""
from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from io import BytesIO
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.models import Budget
from app.services.pricing import format_ars, format_num_ar, format_usd

NAVY = colors.HexColor("#0A0F24")
ACCENT = colors.HexColor("#2B59FF")
MUTED = colors.HexColor("#5D6379")
LIGHT_BG = colors.HexColor("#F5F6FA")
BORDER = colors.HexColor("#D8DBE6")
VIOLET = colors.HexColor("#6A3DF0")
GREEN = colors.HexColor("#0F9B6C")


def _fmt_date(dt: datetime, with_time: bool = False) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    # Argentina UTC-3 display formatting
    from datetime import timedelta

    ar = dt.astimezone(timezone(timedelta(hours=-3)))
    return ar.strftime("%d/%m/%Y %H:%M") if with_time else ar.strftime("%d/%m/%Y")


def _esc(text: str | None) -> str:
    s = str(text or "")
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def generate_budget_pdf(budget: Budget) -> bytes:
    """Render an authoritative A4 PDF directly from the stored Budget snapshot."""
    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=14 * mm,
        rightMargin=14 * mm,
        topMargin=14 * mm,
        bottomMargin=16 * mm,
        title=f"Presupuesto {budget.number} - Distrilab",
        author="Distrilab",
    )

    styles = getSampleStyleSheet()
    s_title = ParagraphStyle("TitleDL", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=17, textColor=NAVY, leading=20)
    s_sub = ParagraphStyle("SubDL", parent=styles["Normal"], fontName="Helvetica", fontSize=8.5, textColor=MUTED, leading=11.5)
    s_bold = ParagraphStyle("BoldDL", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9, textColor=NAVY, leading=12)
    s_body = ParagraphStyle("BodyDL", parent=styles["Normal"], fontName="Helvetica", fontSize=8.5, textColor=NAVY, leading=11.5)
    s_cell = ParagraphStyle("CellDL", parent=styles["Normal"], fontName="Helvetica", fontSize=7.8, textColor=NAVY, leading=10)
    s_cell_r = ParagraphStyle("CellR", parent=s_cell, alignment=2)
    s_th = ParagraphStyle("ThDL", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7.5, textColor=colors.white, leading=9.5)
    s_th_r = ParagraphStyle("ThR", parent=s_th, alignment=2)
    s_note = ParagraphStyle("NoteDL", parent=styles["Normal"], fontName="Helvetica", fontSize=7.6, textColor=MUTED, leading=10.5)

    biz = budget.business_snapshot or {}
    biz_name = biz.get("business_name", "Distrilab")
    biz_sub = biz.get("business_subtitle", "Insumos y reactivos para laboratorio")
    biz_addr = biz.get("business_address", "Río Cuarto, Córdoba, Argentina")
    biz_email = biz.get("business_email", "infodistrilabinsumos@gmail.com")
    biz_wa = biz.get("whatsapp_display", "+54 9 358 486-7666")
    biz_cuit = biz.get("business_cuit", "")
    biz_hours = biz.get("business_hours", "Lunes a viernes, de 8 a 17 h")

    story = []

    # Header block
    logo_path = Path("static/logo.png")
    left_col_items = []
    if logo_path.exists():
        try:
            img = Image(str(logo_path), width=36 * mm, height=8 * mm, kind="proportional")
            img.hAlign = "LEFT"
            left_col_items.append(img)
            left_col_items.append(Spacer(1, 2 * mm))
        except Exception:
            left_col_items.append(Paragraph(_esc(biz_name.upper()), s_title))
    else:
        left_col_items.append(Paragraph(_esc(biz_name.upper()), s_title))

    cuit_line = f" · CUIT {_esc(biz_cuit)}" if biz_cuit else ""
    left_col_items.append(
        Paragraph(
            f"<b>{_esc(biz_name)}</b> — {_esc(biz_sub)}<br/>"
            f"{_esc(biz_addr)}{cuit_line}<br/>"
            f"Email: {_esc(biz_email)} · WhatsApp: {_esc(biz_wa)} · {_esc(biz_hours)}",
            s_sub,
        )
    )

    right_html = (
        f"<font size='15'><b>PRESUPUESTO</b></font><br/>"
        f"<font size='10' color='#2B59FF'><b>N.º {_esc(budget.number)}</b></font><br/>"
        f"Fecha de emisión: <b>{_fmt_date(budget.issued_at)}</b><br/>"
        f"Válido hasta: <b>{_fmt_date(budget.valid_until)}</b>"
    )
    right_para = Paragraph(right_html, ParagraphStyle("RightHead", parent=s_body, alignment=2, leading=13.5))

    head_tbl = Table([[left_col_items, right_para]], colWidths=[116 * mm, 66 * mm])
    head_tbl.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LINEBELOW", (0, 0), (-1, 0), 1.6, NAVY),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 8),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ]
        )
    )
    story.append(head_tbl)
    story.append(Spacer(1, 5 * mm))

    # Customer / Institution box
    cust = budget.customer_snapshot or {}
    cust_lines = []
    if cust.get("organization") or cust.get("full_name"):
        if cust.get("organization"):
            cust_lines.append(f"<b>Institución / Razón social:</b> {_esc(cust.get('organization'))}")
        if cust.get("full_name"):
            contact_parts = [p for p in [cust.get("full_name"), cust.get("email"), cust.get("phone")] if p]
            cust_lines.append(f"<b>Solicitante:</b> {_esc(' · '.join(contact_parts))}")
        tax_parts = []
        if cust.get("cuit_dni"):
            tax_parts.append(f"CUIT/DNI: {_esc(cust.get('cuit_dni'))}")
        if cust.get("iva_condition"):
            tax_parts.append(f"IVA: {_esc(cust.get('iva_condition'))}")
        if cust.get("expediente_oc"):
            tax_parts.append(f"Exp./OC: {_esc(cust.get('expediente_oc'))}")
        if tax_parts:
            cust_lines.append(" · ".join(tax_parts))
        if cust.get("bill_other_entity") and cust.get("bill_entity_name"):
            cust_lines.append(
                f"<b>Facturar a:</b> {_esc(cust.get('bill_entity_name'))} (CUIT {_esc(cust.get('bill_entity_cuit', '—'))})"
            )
        loc_parts = [p for p in [cust.get("delivery_address") or cust.get("fiscal_address"), cust.get("city"), cust.get("province"), f"CP {cust['postal_code']}" if cust.get("postal_code") else ""] if p]
        if loc_parts:
            cust_lines.append(f"<b>Localidad / Entrega:</b> {_esc(', '.join(loc_parts))}")
        if budget.delivery_mode:
            cust_lines.append(f"<b>Modalidad de entrega:</b> {_esc(budget.delivery_mode)}")
    else:
        cust_lines.append("<b>Cliente / Institución:</b> Presupuesto comercial generado desde catálogo web (datos de facturación a confirmar en pedido).")
        if budget.delivery_mode:
            cust_lines.append(f"<b>Modalidad de entrega:</b> {_esc(budget.delivery_mode)}")

    cust_box = Table([[Paragraph("<br/>".join(cust_lines), s_body)]], colWidths=[182 * mm])
    cust_box.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), LIGHT_BG),
                ("BOX", (0, 0), (-1, -1), 0.5, BORDER),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 9),
            ]
        )
    )
    story.append(cust_box)
    story.append(Spacer(1, 5 * mm))

    # Items Table
    rows = [
        [
            Paragraph("Código", s_th),
            Paragraph("Producto", s_th),
            Paragraph("Presentación", s_th),
            Paragraph("Cant.", s_th_r),
            Paragraph("Unit. US$", s_th_r),
            Paragraph("IVA", s_th_r),
            Paragraph("IVA US$", s_th_r),
            Paragraph("Total US$", s_th_r),
        ]
    ]
    for it in budget.items:
        ctrl_mark = " <font color='#6A3DF0'><b>[SEDRONAR/RENPRE]</b></font>" if it.is_controlled else ""
        iva_str = str(Decimal(str(it.iva_rate)).normalize()).replace(".", ",") + "%"
        rows.append(
            [
                Paragraph(_esc(it.sku), s_cell),
                Paragraph(f"{_esc(it.product_name)}{ctrl_mark}", s_cell),
                Paragraph(_esc(it.variant_label), s_cell),
                Paragraph(str(it.quantity), s_cell_r),
                Paragraph(format_num_ar(it.unit_usd), s_cell_r),
                Paragraph(iva_str, s_cell_r),
                Paragraph(format_num_ar(it.iva_usd), s_cell_r),
                Paragraph(f"<b>{format_num_ar(it.total_usd)}</b>", s_cell_r),
            ]
        )

    items_tbl = Table(
        rows,
        colWidths=[22 * mm, 56 * mm, 29 * mm, 11 * mm, 17 * mm, 12 * mm, 16 * mm, 19 * mm],
        repeatRows=1,
    )
    items_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), NAVY),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, LIGHT_BG]),
                ("GRID", (0, 0), (-1, -1), 0.35, BORDER),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(items_tbl)
    story.append(Spacer(1, 5 * mm))

    # Bottom Summary: Left commercial metadata / Right totals table
    meta_lines = [
        f"<b>Cotización utilizada:</b> $ {format_num_ar(budget.exchange_rate_ars)} por US$ "
        f"({_esc(budget.exchange_rate_source)}) · {_fmt_date(budget.exchange_rate_date, with_time=True)}",
        f"<b>Envío:</b> {'Sin cargo (supera el umbral de ' + format_usd(budget.free_shipping_min_usd_snapshot) + ' + IVA)' if budget.free_shipping_qualified else 'A cotizar aparte en pesos argentinos (envío sin cargo desde ' + format_usd(budget.free_shipping_min_usd_snapshot) + ' + IVA)'}",
    ]
    if budget.volume_discount_applied:
        meta_lines.append(
            f"<b>Descuento por volumen aplicado:</b> −{format_num_ar(budget.volume_discount_pct, 0)}% "
            f"(ahorro {format_usd(budget.volume_discount_usd)} s/IVA)"
        )
    if budget.has_controlled_items:
        meta_lines.append(
            "<font color='#6A3DF0'><b>Productos controlados (SEDRONAR/RENPRE):</b></font> "
            "Los artículos marcados requieren constancia de inscripción vigente antes de facturar. "
            "Los productos comunes del presupuesto pueden avanzar de forma independiente."
        )
    if budget.notes:
        meta_lines.append(f"<b>Notas del solicitante:</b> {_esc(budget.notes)}")
    if budget.missing_products_note:
        meta_lines.append(f"<b>Productos adicionales consultados:</b> {_esc(budget.missing_products_note)}")

    tot_rows = []
    if budget.volume_discount_applied:
        tot_rows.append(["Subtotal lista s/IVA", format_usd(budget.subtotal_list_usd)])
        tot_rows.append([f"Descuento volumen (−{format_num_ar(budget.volume_discount_pct, 0)}%)", f"−{format_usd(budget.volume_discount_usd)}"])
    tot_rows.append(["Subtotal neto s/IVA", format_usd(budget.net_usd)])
    for rate_key, info in sorted((budget.iva_breakdown or {}).items(), key=lambda x: float(x[0]), reverse=True):
        label_rate = str(rate_key).replace(".", ",")
        tot_rows.append([f"IVA {label_rate}% (s/ {format_usd(info['net_usd'])})", format_usd(info["iva_usd"])])
    tot_rows.append(["TOTAL USD (con IVA)", format_usd(budget.total_usd)])
    tot_rows.append(["Referencia en ARS", format_ars(budget.total_ars_ref)])

    tot_cells = []
    for idx, (k, v) in enumerate(tot_rows):
        is_total = k.startswith("TOTAL")
        st_l = s_bold if is_total else s_cell
        st_r = ParagraphStyle("TotR", parent=st_l, alignment=2)
        tot_cells.append([Paragraph(_esc(k), st_l), Paragraph(_esc(v), st_r)])

    tot_tbl = Table(tot_cells, colWidths=[45 * mm, 29 * mm])
    tot_style = [
        ("GRID", (0, 0), (-1, -1), 0.35, BORDER),
        ("TOPPADDING", (0, 0), (-1, -1), 4.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("BACKGROUND", (0, -2), (-1, -2), LIGHT_BG),
        ("LINEABOVE", (0, -2), (-1, -2), 1.0, NAVY),
    ]
    tot_tbl.setStyle(TableStyle(tot_style))

    summary_tbl = Table([[Paragraph("<br/><br/>".join(meta_lines), s_body), tot_tbl]], colWidths=[104 * mm, 78 * mm])
    summary_tbl.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (0, 0), 8),
            ]
        )
    )
    story.append(summary_tbl)
    story.append(Spacer(1, 6 * mm))

    # Commercial Conditions Footer
    cond_parts = [
        f"<b>Condiciones comerciales:</b> {_esc(budget.conditions_snapshot)}",
        _esc(budget.ars_note_snapshot),
    ]
    cond_box = Table([[Paragraph("<br/>".join(cond_parts), s_note)]], colWidths=[182 * mm])
    cond_box.setStyle(
        TableStyle(
            [
                ("LINEABOVE", (0, 0), (-1, 0), 0.6, BORDER),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ]
        )
    )
    story.append(cond_box)

    doc.build(story)
    return buffer.getvalue()
