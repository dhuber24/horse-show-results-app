"""How a registry page's search matches: judges, horses, trainers, exhibitor
records, venues and users alike.

Each registry's page asks its router for the first 50 records that match, or of
them all. A router says which columns a word may be found in; the matching itself
is here, so the same words find a record on every page.
"""

import re
import unicodedata

from fastapi import Depends
from sqlalchemy import func, literal_column, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db

# The accents NFD splits off a letter, the same range in Python and in Postgres.
_ACCENTS = "[\\u0300-\\u036f]"


async def registry_db(db: AsyncSession = Depends(get_db)) -> AsyncSession:
    """`get_db` for a registry's search, with Postgres's JIT off until the
    transaction ends.

    A word is looked for in everything a card prints, which looks costly enough
    that past a thousand or two records Postgres compiles the search before it
    runs it. A search that takes 0.3 seconds took four or more (3,000 judges on
    a quarter of a CPU, 2026-12-24)."""
    await db.execute(text("SET LOCAL jit = off"))
    return db


def folded(typed: str) -> str:
    """Lower case with the accents off, so "sao paulo" finds "SÃO PAULO"."""
    return re.sub(_ACCENTS, "", unicodedata.normalize("NFD", typed)).lower()


def _folded_sql(column):
    """`folded`, in the database."""
    return func.lower(func.regexp_replace(func.normalize(column, literal_column("NFD")), _ACCENTS, "", "g"))


def search_words(q: str) -> list[str]:
    """What was typed, a word at a time. Every one has to match, in any order."""
    return folded(q).split()


def has_word(word: str, *columns):
    """The word, already folded, is somewhere in these columns. Matched as
    typed: a "%" or "_" is a character, not a wildcard."""
    return _folded_sql(func.concat_ws(" ", *columns)).contains(word, autoescape=True)


def has_phone(word: str, *columns) -> list:
    """A phone number is found however it is punctuated. Nothing to add when the
    word is not one."""
    digits = re.sub(r"\D", "", word)
    if len(digits) < 3 or not re.fullmatch(r"[\d().+-]+", word):
        return []
    return [func.regexp_replace(column, r"\D", "", "g").contains(digits) for column in columns]


async def spellings_on_file(column, db: AsyncSession) -> list[str]:
    """What a filter offers: each value on file once, whatever its capitals."""
    rows = await db.execute(
        select(func.min(column))
        .where(func.trim(column) != "")
        .group_by(func.lower(column))
        .order_by(func.lower(column))
    )
    return list(rows.scalars().all())
