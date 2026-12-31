from fastapi import APIRouter, Depends, HTTPException, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, delete, insert
from sqlalchemy.orm import selectinload
from uuid import UUID
from typing import Optional, Sequence

from database import get_db
from models import Division, Show, Class, Discipline, discipline_divisions
from schemas import DivisionBulkCreate, DivisionCreate, DivisionOut, DivisionRowIn, DivisionUpdate
from routers.shows import _assert_show_access
from routers.classes import _renumber_classes
from division_names import division_label
from grid_names import axis_delete_blocker, rename_grid_classes
from company_show_rules import adopt_company_rules
from whose import asked_for, codes_of, names_on

router = APIRouter(prefix="/shows/{show_id}/divisions", tags=["Divisions"])


async def _get_show_or_404(show_id: UUID, db: AsyncSession):
    show = await db.get(Show, show_id)
    if not show:
        raise HTTPException(404, "Show not found")
    return show


async def _validate_discipline_ids(show_id: UUID, discipline_ids: list[UUID], db: AsyncSession) -> None:
    """Confirm every discipline_id belongs to this show. Raises 422 on mismatch."""
    if not discipline_ids:
        return
    unique_ids = list({d for d in discipline_ids})
    res = await db.execute(
        select(Discipline.id).where(Discipline.show_id == show_id, Discipline.id.in_(unique_ids))
    )
    found = {row[0] for row in res.all()}
    missing = [str(d) for d in unique_ids if d not in found]
    if missing:
        raise HTTPException(422, f"Disciplines not in this show: {', '.join(missing)}")


async def _out(divisions: Sequence[Division], db: AsyncSession) -> list[DivisionOut]:
    """These divisions, each with its classes counted, its events and the code of
    whose it is."""
    if not divisions:
        return []
    ids = [d.id for d in divisions]
    counts = await db.execute(
        select(Class.division_id, func.count()).where(Class.division_id.in_(ids)).group_by(Class.division_id)
    )
    counted = dict(counts.all())
    pairs = await db.execute(
        select(discipline_divisions.c.division_id, discipline_divisions.c.discipline_id)
        .where(discipline_divisions.c.division_id.in_(ids))
    )
    events: dict[UUID, list[UUID]] = {i: [] for i in ids}
    for division_id, discipline_id in pairs.all():
        events[division_id].append(discipline_id)
    codes = await codes_of(db, {d.association_id for d in divisions})
    return [
        DivisionOut(
            id=d.id,
            show_id=d.show_id,
            name=d.name,
            sort_order=d.sort_order,
            class_count=counted.get(d.id, 0),
            discipline_ids=events[d.id],
            # The riders' ages (migration 212). Left out, they read back as
            # None, so a list that fed a form showed every age blank after a
            # save -- and posting that form back would have cleared them.
            age_min=d.age_min,
            age_max=d.age_max,
            label=division_label(d.name, d.age_min, d.age_max),
            association_id=d.association_id,
            association_code=codes.get(d.association_id),
        )
        for d in divisions
    ]


async def _show_divisions(show_id: UUID, db: AsyncSession) -> Sequence[Division]:
    return (await db.execute(select(Division).where(Division.show_id == show_id))).scalars().all()


async def _next_sort_order(show_id: UUID, db: AsyncSession) -> int:
    result = await db.execute(
        select(func.coalesce(func.max(Division.sort_order), 0)).where(Division.show_id == show_id)
    )
    return (result.scalar_one() or 0) + 10


async def _set_memberships(division_id: UUID, discipline_ids: list[UUID], db: AsyncSession) -> None:
    """Replace the membership set for one division. Caller must commit."""
    await db.execute(delete(discipline_divisions).where(discipline_divisions.c.division_id == division_id))
    unique_ids = list({d for d in discipline_ids})
    if unique_ids:
        await db.execute(
            insert(discipline_divisions),
            [{"discipline_id": d, "division_id": division_id} for d in unique_ids],
        )


@router.get("/", response_model=list[DivisionOut])
async def list_divisions(
    show_id: UUID,
    discipline_id: Optional[UUID] = Query(default=None, description="Filter to divisions that belong to this discipline"),
    db: AsyncSession = Depends(get_db),
):
    await _get_show_or_404(show_id, db)
    stmt = (
        select(Division)
        .where(Division.show_id == show_id)
        .order_by(Division.sort_order.nulls_last(), Division.name)
    )
    if discipline_id is not None:
        stmt = stmt.join(
            discipline_divisions, discipline_divisions.c.division_id == Division.id
        ).where(discipline_divisions.c.discipline_id == discipline_id)
    return await _out((await db.execute(stmt)).scalars().all(), db)


@router.post("/", response_model=DivisionOut, status_code=201)
async def create_division(
    show_id: UUID,
    body: DivisionCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    await _validate_discipline_ids(show_id, body.discipline_ids, db)
    association_id = asked_for(show, body)
    names = await names_on(db, show, await _show_divisions(show_id, db))
    held = names.row(association_id, body.name)
    if held is not None:
        raise HTTPException(409, f"“{held.name}” is already on this show.")
    sort_order = body.sort_order if body.sort_order is not None else await _next_sort_order(show_id, db)
    division = Division(
        show_id=show_id, name=names(association_id, body.name.strip()), association_id=association_id,
        sort_order=sort_order, age_min=body.age_min, age_max=body.age_max,
    )
    db.add(division)
    await db.flush()
    await _set_memberships(division.id, body.discipline_ids, db)
    # The company's Show Rules for that association's division of this name (migration 225).
    await adopt_company_rules(db, show, division_ids=[division.id])
    await db.commit()
    return (await _out([division], db))[0]


@router.post("/bulk", response_model=list[DivisionOut], status_code=201)
async def bulk_create_divisions(
    show_id: UUID,
    body: DivisionBulkCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Add these divisions, each told apart from another association's of its name
    (`whose.py`). One that association has already is left as it is: "Jr." and "Jr" are
    one division (`division_key`).

    `names` are typed, or off the organization's list, whose ages and rules each picks
    up. `rows` are picked off an association's own list and bring its ages, with the
    organization's rules for one of the name on its list too."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    await _validate_discipline_ids(show_id, body.discipline_ids, db)
    association_id = asked_for(show, body)
    names = await names_on(db, show, await _show_divisions(show_id, db))
    sort_order = await _next_sort_order(show_id, db)
    created: list[Division] = []
    typed = [DivisionRowIn(name=name) for raw in body.names if (name := raw.strip())]
    for row in [*typed, *body.rows]:
        name = row.name.strip()
        if not name or names.row(association_id, name) is not None:
            continue
        division = Division(
            show_id=show_id, name=names(association_id, name), association_id=association_id, sort_order=sort_order,
            age_min=row.age_min, age_max=row.age_max, age_as_of=row.age_as_of or "date",
        )
        sort_order += 10
        db.add(division)
        names.add(division)
        created.append(division)
    await db.flush()
    for d in created:
        await _set_memberships(d.id, body.discipline_ids, db)
    await adopt_company_rules(db, show, division_ids=[d.id for d in created])
    await db.commit()
    return await _out(created, db)


@router.patch("/{division_id}", response_model=DivisionOut)
async def update_division(
    show_id: UUID,
    division_id: UUID,
    body: DivisionUpdate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    division = await db.get(Division, division_id)
    if not division or division.show_id != show_id:
        raise HTTPException(404, "Division not found")
    if body.name is not None and body.name.strip() != division.name:
        name = body.name.strip()
        if not name:
            raise HTTPException(422, "A division needs a name.")
        # One division per spelling, as the bulk create keeps it: "Jr" is "Jr.".
        show = await _get_show_or_404(show_id, db)
        others = [d for d in await _show_divisions(show_id, db) if d.id != division_id]
        name = (await names_on(db, show, others)).typed(division.association_id, name)
        await rename_grid_classes(db, show_id, old_name=division.name, new_name=name, division_id=division_id)
        division.name = name
    if body.sort_order is not None:
        division.sort_order = body.sort_order
    # The riders' ages (migration 212): a side sent as null is cleared, a side
    # left out stays -- and the pair must still run youngest to oldest.
    sent = body.model_fields_set
    age_min = body.age_min if "age_min" in sent else division.age_min
    age_max = body.age_max if "age_max" in sent else division.age_max
    if age_min is not None and age_max is not None and age_min > age_max:
        raise HTTPException(422, "The youngest age is older than the oldest.")
    division.age_min, division.age_max = age_min, age_max
    if body.discipline_ids is not None:
        await _validate_discipline_ids(show_id, body.discipline_ids, db)
        # Removing a discipline a class still depends on would violate the
        # composite FK on classes(discipline_id, division_id). Block that
        # explicitly so we return 409 instead of a 500 from the DB.
        new_ids = set(body.discipline_ids)
        in_use_res = await db.execute(
            select(Class.discipline_id).where(Class.division_id == division_id).distinct()
        )
        in_use = {row[0] for row in in_use_res.all()}
        orphaned = in_use - new_ids
        if orphaned:
            raise HTTPException(
                409,
                "Cannot drop discipline memberships while classes still pair this division with them.",
            )
        await _set_memberships(division_id, body.discipline_ids, db)
    await db.commit()
    return (await _out([division], db))[0]


@router.delete("/{division_id}", status_code=204)
async def delete_division(
    show_id: UUID,
    division_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    with_classes: bool = Query(False),
    db: AsyncSession = Depends(get_db),
):
    """Remove a division. One with classes is refused unless `with_classes`
    asks for them to go too, and even then not if anybody has entered one: see
    `grid_names.py`."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    division = await db.get(Division, division_id)
    if not division or division.show_id != show_id:
        raise HTTPException(404, "Division not found")
    result = await db.execute(
        select(Class)
        .options(selectinload(Class.entries), selectinload(Class.results))
        .where(Class.division_id == division_id)
    )
    classes = list(result.scalars().all())
    if classes and not with_classes:
        raise HTTPException(409, "Division is assigned to one or more classes — reassign or remove those classes first.")
    # Deleting classes takes what deleting one class takes (`delete_class`).
    if classes and x_user_role not in ("ADMIN", "SHOW_SECRETARY", "SHOW_MANAGER"):
        raise HTTPException(403, "Admin or Show Secretary access required")
    refusal = axis_delete_blocker("division", division.name, classes)
    if refusal:
        raise HTTPException(409, refusal)
    for cls in classes:
        await db.delete(cls)
    await db.flush()
    # Cascade clears discipline_divisions rows via ON DELETE CASCADE on the FK.
    await db.delete(division)
    await db.commit()
    if classes:
        await _renumber_classes(show_id, db)
