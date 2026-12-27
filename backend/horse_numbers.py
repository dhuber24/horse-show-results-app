"""A horse's registration number: what counts as the same one, and whose it is.

A number is one horse's with its association. People write it more than one
way -- APHA prints 01234567 for the horse filed as 1234567, and a typed one can
have spaces, dashes or a small letter -- so two are compared by `number_key`,
by every check and by the unique index (migration 244). It is saved as typed.
"""

from __future__ import annotations

import re
from typing import Optional
from uuid import UUID

from sqlalchemy import literal_column, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from models import HORSE_NUMBER_KEY, Horse, HorseRegistration

#: `number_key` of the number on file, for a query with HorseRegistration in it.
KEY_ON_FILE = literal_column(HORSE_NUMBER_KEY)


def number_key(number: str) -> str:
    """Its letters and digits, in capitals, without leading zeros. A letter in
    front counts: X0123456 and 123456 are two horses. Empty when there is no
    number in it, as in "pending"."""
    plain = re.sub(r"[^A-Za-z0-9]", "", number).upper()
    return re.sub(r"^([A-Z]*)0+", r"\1", plain) if re.search(r"[1-9]", plain) else ""


async def horse_with_number(association_id: UUID, number: str, db: AsyncSession) -> Optional[Horse]:
    """The horse on file under this number with this association, if there is one."""
    key = number_key(number)
    if not key:
        return None
    found = await db.execute(
        select(Horse)
        .options(selectinload(Horse.owner_exhibitor))
        .join(HorseRegistration, HorseRegistration.horse_id == Horse.id)
        .where(HorseRegistration.association_id == association_id, KEY_ON_FILE == key)
        .limit(1)
    )
    return found.scalar_one_or_none()


def owner_of(horse: Horse) -> Optional[str]:
    return horse.owner_exhibitor.full_name if horse.owner_exhibitor else horse.owner_name
