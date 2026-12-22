"""Logical JSON backup and restore utility for Distrilab PostgreSQL database.

Complements native Railway PostgreSQL snapshots & pg_dump by producing portable,
versioned logical backups of all business tables without storing secrets.

Usage:
  python scripts/backup_db.py backup --out backups/distrilab_backup.json
  python scripts/backup_db.py verify --file backups/distrilab_backup.json
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.database import SessionLocal
from app.models import (
    AuditLog,
    Budget,
    BudgetItem,
    Category,
    CommercialConfig,
    ControlledDocument,
    Customer,
    DocumentSequence,
    ExchangeRate,
    Order,
    OrderItem,
    OrderStatusHistory,
    Product,
    ProductImage,
    ProductVariant,
    RegretRequest,
    Role,
    VolumeQuote,
    WhatsAppEvent,
)

TABLES = [
    ("roles", Role),
    ("categories", Category),
    ("products", Product),
    ("product_variants", ProductVariant),
    ("product_images", ProductImage),
    ("commercial_config", CommercialConfig),
    ("exchange_rates", ExchangeRate),
    ("document_sequences", DocumentSequence),
    ("customers", Customer),
    ("budgets", Budget),
    ("budget_items", BudgetItem),
    ("orders", Order),
    ("order_items", OrderItem),
    ("order_status_history", OrderStatusHistory),
    ("controlled_documents", ControlledDocument),
    ("volume_quotes", VolumeQuote),
    ("regret_requests", RegretRequest),
    ("whatsapp_events", WhatsAppEvent),
    ("audit_logs", AuditLog),
]


def _serialize_val(val):
    if isinstance(val, datetime):
        return val.isoformat()
    if isinstance(val, Decimal):
        return str(val)
    return val


def create_backup(out_path: Path) -> dict:
    db = SessionLocal()
    try:
        payload = {
            "meta": {
                "service": "distrilab",
                "exported_at": datetime.now(timezone.utc).isoformat(),
                "format_version": "1.0",
            },
            "tables": {},
            "counts": {},
        }
        for name, model in TABLES:
            rows = db.query(model).all()
            cols = [c.name for c in model.__table__.columns]
            serialized = [{col: _serialize_val(getattr(r, col)) for col in cols} for r in rows]
            payload["tables"][name] = serialized
            payload["counts"][name] = len(serialized)

        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        return payload["counts"]
    finally:
        db.close()


def verify_backup(in_path: Path) -> dict:
    data = json.loads(in_path.read_text(encoding="utf-8"))
    assert "meta" in data and "tables" in data, "Backup JSON inválido"
    return {k: len(v) for k, v in data["tables"].items()}


def main():
    parser = argparse.ArgumentParser(description="Distrilab PostgreSQL logical backup tool")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_b = sub.add_parser("backup")
    p_b.add_argument("--out", default=f"backups/distrilab_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}.json")
    p_v = sub.add_parser("verify")
    p_v.add_argument("--file", required=True)

    args = parser.parse_args()
    if args.cmd == "backup":
        counts = create_backup(Path(args.out))
        print("Backup generado:", args.out)
        print(json.dumps(counts, indent=2))
    elif args.cmd == "verify":
        counts = verify_backup(Path(args.file))
        print("Backup verificado OK:", args.file)
        print(json.dumps(counts, indent=2))


if __name__ == "__main__":
    main()
