"""Atomic, duplicate-free document sequence generator using row-level locks."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import DocumentSequence

SEQUENCE_DEFAULTS: dict[str, tuple[str, int]] = {
    "budget": ("P-", 6),
    "order": ("DL-", 6),
    "volume_quote": ("CV-", 4),
    "regret": ("AR-", 5),
}


def ensure_sequences(db: Session) -> None:
    existing = {row.code for row in db.query(DocumentSequence).all()}
    for code, (prefix, pad_len) in SEQUENCE_DEFAULTS.items():
        if code not in existing:
            db.add(DocumentSequence(code=code, prefix=prefix, pad_length=pad_len, last_number=0))
    db.flush()


def next_document_number(db: Session, code: str) -> str:
    """Atomically increment and return the next formatted document number.

    Uses SELECT ... FOR UPDATE on PostgreSQL so concurrent requests can never
    produce duplicate budget or order numbers.
    """
    stmt = select(DocumentSequence).where(DocumentSequence.code == code)
    bind = db.get_bind()
    if bind is not None and bind.dialect.name != "sqlite":
        stmt = stmt.with_for_update()

    seq = db.execute(stmt).scalar_one_or_none()
    if seq is None:
        prefix, pad_len = SEQUENCE_DEFAULTS.get(code, (f"{code.upper()}-", 6))
        seq = DocumentSequence(code=code, prefix=prefix, pad_length=pad_len, last_number=0)
        db.add(seq)
        db.flush()

    seq.last_number += 1
    db.flush()
    return f"{seq.prefix}{str(seq.last_number).zfill(seq.pad_length)}"
