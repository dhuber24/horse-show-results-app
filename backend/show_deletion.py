"""Deleting a show and everything on it."""
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from models import Show


async def load_to_delete(db: AsyncSession, show_id: UUID) -> Show | None:
    """The show with what the session deletes along with it already read."""
    return (
        await db.execute(
            select(Show)
            .options(
                selectinload(Show.classes),
                selectinload(Show.rings),
                selectinload(Show.divisions),
                selectinload(Show.show_secretaries),
                selectinload(Show.show_scribes),
                selectinload(Show.show_entries),
            )
            .where(Show.id == show_id)
        )
    ).scalar_one_or_none()
