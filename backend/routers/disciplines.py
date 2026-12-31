from typing import Sequence

from fastapi import APIRouter, Depends, HTTPException, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from uuid import UUID

from database import get_db
from models import Discipline, Show, Class, StandardDiscipline
from schemas import DisciplineCreate, DisciplineUpdate, DisciplineOut, DisciplineBulkCreate
from routers.shows import _assert_show_access
from routers.classes import _renumber_classes
from grid_names import axis_delete_blocker, rename_grid_classes
from company_show_rules import adopt_company_rules
from whose import asked_for, codes_of, names_on


def _infer_score_type(name: str) -> str:
    """Best-effort discipline → score_type guess for bulk-added discipline names
    that don't match a standard_disciplines row. Mirrors migration 048's heuristic.
    """
    n = name.lower()
    if any(token in n for token in ("barrel", "pole", "stake")):
        return "time"
    if any(
        token in n
        for token in (
            "showmanship",
            "horsemanship",
            "equitation",
            "reining",
            "ranch riding",
            "ranch trail",
            "hunter hack",
            "trail",
        )
    ):
        return "pattern"
    return "placement"

router = APIRouter(prefix="/shows/{show_id}/disciplines", tags=["Disciplines"])


async def _get_show_or_404(show_id: UUID, db: AsyncSession):
    show = await db.get(Show, show_id)
    if not show:
        raise HTTPException(404, "Show not found")
    return show


async def _show_events(show_id: UUID, db: AsyncSession) -> Sequence[Discipline]:
    rows = await db.execute(
        select(Discipline).where(Discipline.show_id == show_id).order_by(Discipline.sort_order.nulls_last(), Discipline.name)
    )
    return rows.scalars().all()


async def _out(events: Sequence[Discipline], db: AsyncSession) -> list[DisciplineOut]:
    """These events, each with its classes counted and the code of whose it is."""
    if not events:
        return []
    counts = await db.execute(
        select(Class.discipline_id, func.count())
        .where(Class.discipline_id.in_([e.id for e in events]))
        .group_by(Class.discipline_id)
    )
    counted = dict(counts.all())
    codes = await codes_of(db, {e.association_id for e in events})
    return [
        DisciplineOut(
            id=e.id,
            show_id=e.show_id,
            name=e.name,
            sort_order=e.sort_order,
            default_score_type=e.default_score_type,
            class_count=counted.get(e.id, 0),
            association_id=e.association_id,
            association_code=codes.get(e.association_id),
        )
        for e in events
    ]


async def _next_sort_order(show_id: UUID, db: AsyncSession) -> int:
    result = await db.execute(
        select(func.coalesce(func.max(Discipline.sort_order), 0)).where(Discipline.show_id == show_id)
    )
    return (result.scalar_one() or 0) + 10


@router.get("/", response_model=list[DisciplineOut])
async def list_disciplines(show_id: UUID, db: AsyncSession = Depends(get_db)):
    await _get_show_or_404(show_id, db)
    return await _out(await _show_events(show_id, db), db)


@router.post("/", response_model=DisciplineOut, status_code=201)
async def create_discipline(
    show_id: UUID,
    body: DisciplineCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    association_id = asked_for(show, body)
    names = await names_on(db, show, await _show_events(show_id, db))
    held = names.row(association_id, body.name)
    if held is not None:
        raise HTTPException(409, f"“{held.name}” is already on this show.")
    sort_order = body.sort_order if body.sort_order is not None else await _next_sort_order(show_id, db)
    discipline = Discipline(
        show_id=show_id,
        name=names(association_id, body.name.strip()),
        association_id=association_id,
        sort_order=sort_order,
        default_score_type=body.default_score_type,
    )
    db.add(discipline)
    await db.flush()
    # The company's Show Rules for that association's event of this name (migration 225).
    await adopt_company_rules(db, show, discipline_ids=[discipline.id])
    await db.commit()
    return (await _out([discipline], db))[0]


@router.post("/bulk", response_model=list[DisciplineOut], status_code=201)
async def bulk_create_disciplines(
    show_id: UUID,
    body: DisciplineBulkCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Add these events, each told apart from another association's of its name
    (`whose.py`). One that association has already is left as it is."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    association_id = asked_for(show, body)
    names = await names_on(db, show, await _show_events(show_id, db))

    # An association's own list says how each of its events is scored.
    scored = {row.name.strip(): row.default_score_type for row in body.rows}
    cleaned = [name for raw in [*body.names, *scored] if (name := raw.strip())]
    std_lookup: dict[str, str] = {}
    if cleaned:
        std_res = await db.execute(
            select(StandardDiscipline.name, StandardDiscipline.default_score_type)
            .where(StandardDiscipline.name.in_(cleaned))
        )
        std_lookup = {row[0]: row[1] for row in std_res.all()}

    sort_order = await _next_sort_order(show_id, db)
    created: list[Discipline] = []
    for name in cleaned:
        if names.row(association_id, name) is not None:
            continue
        score_type = scored.get(name) or std_lookup.get(name) or _infer_score_type(name)
        discipline = Discipline(
            show_id=show_id,
            name=names(association_id, name),
            association_id=association_id,
            sort_order=sort_order,
            default_score_type=score_type,
        )
        sort_order += 10
        db.add(discipline)
        names.add(discipline)
        created.append(discipline)
    await db.flush()
    await adopt_company_rules(db, show, discipline_ids=[d.id for d in created])
    await db.commit()
    return await _out(created, db)


@router.patch("/{discipline_id}", response_model=DisciplineOut)
async def update_discipline(
    show_id: UUID,
    discipline_id: UUID,
    body: DisciplineUpdate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    discipline = await db.get(Discipline, discipline_id)
    if not discipline or discipline.show_id != show_id:
        raise HTTPException(404, "Discipline not found")
    if body.name is not None and body.name.strip() != discipline.name:
        name = body.name.strip()
        if not name:
            raise HTTPException(422, "An event needs a name.")
        show = await _get_show_or_404(show_id, db)
        others = [e for e in await _show_events(show_id, db) if e.id != discipline_id]
        name = (await names_on(db, show, others)).typed(discipline.association_id, name)
        await rename_grid_classes(db, show_id, old_name=discipline.name, new_name=name, discipline_id=discipline_id)
        discipline.name = name
    if body.sort_order is not None:
        discipline.sort_order = body.sort_order
    if body.default_score_type is not None:
        discipline.default_score_type = body.default_score_type
    await db.commit()
    return (await _out([discipline], db))[0]


@router.delete("/{discipline_id}", status_code=204)
async def delete_discipline(
    show_id: UUID,
    discipline_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    with_classes: bool = Query(False),
    db: AsyncSession = Depends(get_db),
):
    """Remove an event. One with classes is refused unless `with_classes` asks
    for them to go too, and even then not if anybody has entered one: see
    `grid_names.py`."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    discipline = await db.get(Discipline, discipline_id)
    if not discipline or discipline.show_id != show_id:
        raise HTTPException(404, "Discipline not found")
    result = await db.execute(
        select(Class)
        .options(selectinload(Class.entries), selectinload(Class.results))
        .where(Class.discipline_id == discipline_id)
    )
    classes = list(result.scalars().all())
    if classes and not with_classes:
        raise HTTPException(409, "Discipline is assigned to one or more classes — reassign or remove those classes first.")
    # Deleting classes takes what deleting one class takes (`delete_class`).
    if classes and x_user_role not in ("ADMIN", "SHOW_SECRETARY", "SHOW_MANAGER"):
        raise HTTPException(403, "Admin or Show Secretary access required")
    refusal = axis_delete_blocker("event", discipline.name, classes)
    if refusal:
        raise HTTPException(409, refusal)
    for cls in classes:
        await db.delete(cls)
    await db.flush()
    await db.delete(discipline)
    await db.commit()
    if classes:
        await _renumber_classes(show_id, db)
