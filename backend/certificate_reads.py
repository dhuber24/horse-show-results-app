"""A certificate uploaded while a horse is being added (migration 243).

Its pages wait in `certificate_read_files` until Create Horse, which moves them
to the horse's documents in the transaction that makes the horse. So a horse is
never saved without the certificate it was read from, and a page nobody made a
horse from is deleted after a week. Reading is `extraction/certificates`.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from typing import Optional, Sequence
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import delete, exists, func, insert, literal, null, select, update

from models import CertificateRead, CertificateReadFile, HorseDocument

logger = logging.getLogger(__name__)

#: A read that is under way. The rest are `extraction.common`'s STATUS_*.
STATUS_READING = "reading"

#: A certificate is one PDF, or the front and back and a close-up or two.
MAX_PAGES = 4

#: What one exhibitor may have read in a day. Counted here rather than by
#: address: the backend sees every browser as the Next server.
READS_PER_DAY = 20

#: How long pages wait for their horse.
KEEP_UNUSED = timedelta(days=7)
CLEAR_EVERY_SECONDS = 6 * 60 * 60

#: What the read filled in, as the horse was saved with it.
_SAVED_FIELDS = {"name", "sex", "foaling_date", "sire_name", "dam_name", "color_id", "pattern_id"}


async def assert_may_read_another(exhibitor_id: UUID, db) -> None:
    since = datetime.now(timezone.utc) - timedelta(days=1)
    count = await db.scalar(
        select(func.count()).select_from(CertificateRead).where(
            CertificateRead.exhibitor_id == exhibitor_id, CertificateRead.created_at >= since
        )
    )
    if (count or 0) >= READS_PER_DAY:
        raise HTTPException(
            429, "That's the most certificates GaitDesk can read for you in a day. Enter this horse by hand."
        )


async def waiting_reads(read_ids: Sequence[UUID], exhibitor_id: UUID, db) -> list[CertificateRead]:
    """The caller's own uploads that no horse has taken yet, locked so that two
    presses of Create Horse cannot both take one."""
    wanted = list(dict.fromkeys(read_ids))
    if not wanted:
        return []
    rows = (
        await db.execute(
            select(CertificateRead)
            .where(
                CertificateRead.id.in_(wanted),
                CertificateRead.exhibitor_id == exhibitor_id,
                CertificateRead.horse_id.is_(None),
                # Removed, or left a week, and there is nothing to save.
                exists().where(CertificateReadFile.certificate_read_id == CertificateRead.id),
            )
            .with_for_update()
        )
    ).scalars().all()
    if len(rows) != len(wanted):
        raise HTTPException(409, "A certificate you uploaded is no longer here. Remove it and upload it again.")
    return list(rows)


def number_read(read: CertificateRead) -> Optional[str]:
    """The registration number read off it, if one was."""
    values = (read.extracted or {}).get("values") or {}
    return (values.get("registration_number") or {}).get("value")


def saved_values(body, association_id: UUID) -> dict:
    """What the horse was saved with, to hold beside what was read."""
    values = body.model_dump(mode="json", include=_SAVED_FIELDS)
    registration = next((r for r in body.registrations if r.association_id == association_id), None)
    values["registration_number"] = registration.registration_number.strip() if registration else None
    values["registration_type"] = registration.registration_type if registration else None
    return values


async def attach_to_horse(reads: Sequence[CertificateRead], horse_id: UUID, user_id: UUID, body, db) -> None:
    """Move each certificate's pages to the horse's documents. Not committed:
    they land with the horse or not at all."""
    for read in reads:
        # Copied inside the database, so several megabytes of scan do not make
        # the trip to the server and back.
        await db.execute(
            insert(HorseDocument).from_select(
                [
                    "id", "horse_id", "association_id", "document_type", "original_filename",
                    "mime_type", "file_size", "file_data", "uploaded_by_user_id",
                ],
                select(
                    func.gen_random_uuid(),
                    literal(horse_id, HorseDocument.horse_id.type),
                    literal(read.association_id, HorseDocument.association_id.type),
                    literal("REGISTRATION"),
                    CertificateReadFile.original_filename,
                    CertificateReadFile.mime_type,
                    CertificateReadFile.file_size,
                    CertificateReadFile.file_data,
                    literal(user_id, HorseDocument.uploaded_by_user_id.type),
                )
                .where(CertificateReadFile.certificate_read_id == read.id)
                .order_by(CertificateReadFile.page_order),
                include_defaults=False,
            )
        )
        await db.execute(delete(CertificateReadFile).where(CertificateReadFile.certificate_read_id == read.id))
        read.horse_id = horse_id
        read.accepted = saved_values(body, read.association_id)


async def clear_unused(db) -> int:
    """Delete the pages, and empty the reads, that no horse was made from in
    `KEEP_UNUSED`. Returns how many pages went."""
    unused = select(CertificateRead.id).where(
        CertificateRead.horse_id.is_(None),
        CertificateRead.created_at < datetime.now(timezone.utc) - KEEP_UNUSED,
    )
    gone = await db.execute(
        delete(CertificateReadFile)
        .where(CertificateReadFile.certificate_read_id.in_(unused))
        .execution_options(synchronize_session=False)
    )
    await db.execute(
        update(CertificateRead)
        .where(CertificateRead.id.in_(unused))
        .values(extracted=null(), accepted=null())
        .execution_options(synchronize_session=False)
    )
    await db.commit()
    return gone.rowcount


async def clear_unused_loop(session_factory) -> None:
    """Run `clear_unused` now and every `CLEAR_EVERY_SECONDS`, for the life of
    the process. One failure is logged and the loop carries on."""
    while True:
        try:
            async with session_factory() as db:
                gone = await clear_unused(db)
            if gone:
                logger.info("Deleted %d certificate page(s) no horse was made from", gone)
        except Exception:  # noqa: BLE001 -- a bad night must not end the loop
            logger.exception("Clearing unused certificates failed")
        await asyncio.sleep(CLEAR_EVERY_SECONDS)
