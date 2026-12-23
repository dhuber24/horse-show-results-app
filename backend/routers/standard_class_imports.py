"""Loading an association's published class-code list.

The associations reissue their approved-class list every year and somebody has
to get it into the app. That used to be two command-line scripts and a CSV
checked into the repo, which meant the person who owns the relationship with
APHA could not do it.

Two endpoints, on purpose. `preview` parses and diffs and writes nothing;
`apply` takes the same file back plus the retirements the admin ticked. The
file is re-uploaded rather than parked in server-side state, so there is no
half-finished import to expire, and the diff the admin approved is the diff
that gets applied because it is recomputed from the same bytes.

Nothing is updated in place. A changed row closes its version and opens a new
one, and a retirement only closes -- see migration 114 for why.

A row is matched across uploads by its code, or -- on a list that gives its
classes no codes (ApHC, NRHA, FQHR, migration 239) -- by its division and name
(`row_key`). So a code-less class renamed by the association is one class
missing and one added, never a "change": there is nothing else to say it is the
same class.
"""
from __future__ import annotations

import json
from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Header, UploadFile
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from dependencies import require_admin, safe_uuid
from imports.class_codes import (
    PDF_PARSERS,
    ParseError,
    ParsedClass,
    duplicate_codes,
    parse_upload,
    row_key,
)
from models import (
    AssociationClassImport,
    AssociationStandardClass,
    AssociationStandardClassVersion,
    Association,
    User,
)
from schemas import (
    AssociationClassImportOut,
    StandardClassCatalogOut,
    StandardClassChangeOut,
    StandardClassImportPreviewOut,
    StandardClassImportResultOut,
    StandardClassRowOut,
)
import standard_classes

#: How a key with no code joins division and name (`row_key`), shown as ": ".
SEPARATOR = "\u241f"

router = APIRouter(
    prefix="/standard-class-imports",
    tags=["Standard Class Imports"],
    dependencies=[Depends(require_admin)],
)

#: Class lists are text. Ten megabytes is far past any of them and still small
#: enough that a mis-picked file fails fast instead of filling a worker.
MAX_UPLOAD_BYTES = 10 * 1024 * 1024

async def _get_association(db: AsyncSession, association_id: UUID) -> Association:
    """The association whose class list this is: a breed association, or a
    club with a list of its own (NRHA, migration 239). The Class Builder offers
    a club's list when the club sanctions the show; only a breed association's
    code is ever written onto a class."""
    association = await db.get(Association, association_id)
    if not association:
        raise HTTPException(404, "Association not found")
    return association


async def _read_upload(file: UploadFile) -> bytes:
    data = await file.read()
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "That file is larger than 10 MB.")
    if not data:
        raise HTTPException(400, "The uploaded file is empty.")
    return data


def _parse(file: UploadFile, data: bytes, association: Association):
    try:
        result = parse_upload(file.filename or "", data, association.code)
    except ParseError as exc:
        raise HTTPException(422, str(exc)) from exc

    dupes = duplicate_codes(result.classes)
    if dupes:
        shown = ", ".join(dupes[:10])
        more = f" (and {len(dupes) - 10} more)" if len(dupes) > 10 else ""
        raise HTTPException(
            422,
            f"The file lists the same class more than once: {shown}{more}. "
            "The catalog holds one entry per code, or per division and name on a "
            "list without codes, so this needs fixing in the file first.",
        )
    return result


def _key(obj) -> str:
    return row_key(obj.code, obj.division, obj.name)


def _row(obj) -> StandardClassRowOut:
    return StandardClassRowOut(
        key=_key(obj),
        code=obj.code,
        name=obj.name,
        division=obj.division,
        sort_order=obj.sort_order or 0,
        notes=getattr(obj, "notes", None),
    )


def _differing_fields(current, incoming: ParsedClass) -> list[str]:
    fields: list[str] = []
    if (current.name or "").strip() != incoming.name.strip():
        fields.append("name")
    if (current.division or "").strip() != incoming.division.strip():
        fields.append("division")
    if (current.sort_order or 0) != incoming.sort_order:
        fields.append("sort_order")
    return fields


async def _current_by_key(db: AsyncSession, association_id: UUID) -> dict[str, object]:
    rows = await standard_classes.list_classes(db, association_id)
    return {_key(row): row for row in rows}


def _diff(current: dict, parsed: list[ParsedClass]):
    added, changed, unchanged = [], [], 0
    for item in parsed:
        existing = current.get(_key(item))
        if existing is None:
            added.append(item)
            continue
        fields = _differing_fields(existing, item)
        if fields:
            changed.append((existing, item, fields))
        else:
            unchanged += 1
    incoming_keys = {_key(c) for c in parsed}
    retired = [row for key, row in current.items() if key not in incoming_keys]
    retired.sort(key=lambda r: (r.division, r.sort_order or 0, r.code or "", r.name))
    return added, changed, retired, unchanged


@router.get("/{association_id}", response_model=StandardClassCatalogOut)
async def get_catalog(association_id: UUID, db: AsyncSession = Depends(get_db)):
    """What the catalog holds now, and when it was last loaded."""
    association = await _get_association(db, association_id)
    active = await db.execute(
        select(func.count())
        .select_from(AssociationStandardClass)
        .where(AssociationStandardClass.breed_association_id == association_id)
    )
    uncoded = await db.execute(
        select(func.count())
        .select_from(AssociationStandardClass)
        .where(AssociationStandardClass.breed_association_id == association_id)
        .where(AssociationStandardClass.code.is_(None))
    )
    divisions = await standard_classes.list_divisions(db, association_id)
    last = await _recent_imports(db, association_id, limit=1)
    return StandardClassCatalogOut(
        breed_association_id=association_id,
        breed_association_code=association.code,
        association_type=association.association_type,
        active_count=active.scalar_one(),
        uncoded_count=uncoded.scalar_one(),
        divisions=divisions,
        pdf_supported=association.code.upper() in PDF_PARSERS,
        last_import=last[0] if last else None,
    )


async def _recent_imports(
    db: AsyncSession, association_id: UUID | None = None, limit: int = 20
) -> list[AssociationClassImportOut]:
    stmt = (
        select(AssociationClassImport, Association.code, User.full_name)
        .join(Association, Association.id == AssociationClassImport.breed_association_id)
        .outerjoin(User, User.id == AssociationClassImport.uploaded_by)
        .order_by(AssociationClassImport.uploaded_at.desc())
        .limit(limit)
    )
    if association_id is not None:
        stmt = stmt.where(AssociationClassImport.breed_association_id == association_id)
    rows = (await db.execute(stmt)).all()
    return [
        AssociationClassImportOut(
            id=imp.id,
            breed_association_id=imp.breed_association_id,
            breed_association_code=code,
            filename=imp.filename,
            source_year=imp.source_year,
            uploaded_at=imp.uploaded_at,
            uploaded_by_name=uploader,
            added_count=imp.added_count,
            changed_count=imp.changed_count,
            retired_count=imp.retired_count,
            unchanged_count=imp.unchanged_count,
        )
        for imp, code, uploader in rows
    ]


@router.get("/{association_id}/history", response_model=list[AssociationClassImportOut])
async def list_imports(association_id: UUID, db: AsyncSession = Depends(get_db)):
    await _get_association(db, association_id)
    return await _recent_imports(db, association_id)


@router.post("/{association_id}/preview", response_model=StandardClassImportPreviewOut)
async def preview_import(
    association_id: UUID,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
):
    """Parse the file and diff it against the catalog. Writes nothing."""
    association = await _get_association(db, association_id)
    data = await _read_upload(file)
    parsed = _parse(file, data, association)

    current = await _current_by_key(db, association_id)
    added, changed, retired, unchanged = _diff(current, parsed.classes)

    return StandardClassImportPreviewOut(
        breed_association_id=association_id,
        breed_association_code=association.code,
        filename=file.filename or "",
        parsed_count=len(parsed.classes),
        unchanged_count=unchanged,
        added=[_row(item) for item in added],
        changed=[
            StandardClassChangeOut(
                key=_key(existing),
                code=existing.code,
                before=_row(existing),
                after=_row(incoming),
                fields=fields,
            )
            for existing, incoming, fields in changed
        ],
        retired=[_row(row) for row in retired],
        warnings=parsed.warnings,
        skipped=parsed.skipped[:50],
    )


@router.post("/{association_id}/apply", response_model=StandardClassImportResultOut)
async def apply_import(
    association_id: UUID,
    file: UploadFile = File(...),
    retire_codes: str = Form(default=""),
    retire_keys: str = Form(default=""),
    source_year: str = Form(default=""),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Apply the file.

    `retire_keys` is the list the admin ticked, as JSON: each row's `key`
    from the preview, its code or (on a list without codes) its division and
    name. `retire_codes`, comma-separated codes, is what the screen sent before
    migration 239 and is still read. A row missing from the file but *not*
    ticked is left alone: the file is this year's approved list, not a
    statement that last year's codes never existed, and a show that ran under
    one still has to render its program.
    """
    association = await _get_association(db, association_id)
    data = await _read_upload(file)
    parsed = _parse(file, data, association)

    year = None
    if source_year.strip():
        if not source_year.strip().isdigit():
            raise HTTPException(400, "Source year must be a year, e.g. 2026.")
        year = int(source_year.strip())

    current = await _current_by_key(db, association_id)
    added, changed, retired, unchanged = _diff(current, parsed.classes)

    requested = {c.strip() for c in retire_codes.split(",") if c.strip()}
    if retire_keys.strip():
        try:
            keys = json.loads(retire_keys)
        except ValueError as exc:
            raise HTTPException(400, "retire_keys must be a JSON list.") from exc
        if not isinstance(keys, list) or not all(isinstance(k, str) for k in keys):
            raise HTTPException(400, "retire_keys must be a JSON list.")
        requested |= {k for k in keys if k}
    retirable = {_key(row): row for row in retired}
    unknown = requested - set(retirable)
    if unknown:
        # The catalog moved between preview and apply, so the diff on screen is
        # not the diff being applied. Refusing beats retiring something the
        # admin never saw.
        shown = sorted(k.replace(SEPARATOR, ": ") for k in unknown)
        raise HTTPException(
            409,
            "These classes are no longer missing from the catalog: "
            f"{', '.join(shown)}. Preview the file again.",
        )
    to_retire = [retirable[key] for key in sorted(requested)]

    today = date.today()
    record = AssociationClassImport(
        breed_association_id=association_id,
        filename=file.filename or "",
        source_year=year,
        uploaded_by=safe_uuid(x_user_id),
        added_count=len(added),
        changed_count=len(changed),
        retired_count=len(to_retire),
        unchanged_count=unchanged,
    )
    db.add(record)
    await db.flush()

    for item in added:
        db.add(
            AssociationStandardClassVersion(
                breed_association_id=association_id,
                code=item.code,
                name=item.name,
                division=item.division,
                sort_order=item.sort_order,
                source_year=year,
                notes=item.notes,
                effective_date=today,
                import_id=record.id,
            )
        )

    # Close then open, in that order: the partial unique index allows one open
    # version per code, so opening first would fail.
    for existing, incoming, _fields in changed:
        await _close(db, association_id, existing, today)
        db.add(
            AssociationStandardClassVersion(
                breed_association_id=association_id,
                code=incoming.code,
                name=incoming.name,
                division=incoming.division,
                sort_order=incoming.sort_order,
                source_year=year,
                notes=incoming.notes,
                effective_date=today,
                import_id=record.id,
            )
        )

    for row in to_retire:
        await _close(db, association_id, row, today)

    await db.commit()

    active = await db.execute(
        select(func.count())
        .select_from(AssociationStandardClass)
        .where(AssociationStandardClass.breed_association_id == association_id)
    )
    return StandardClassImportResultOut(
        import_id=record.id,
        breed_association_code=association.code,
        added_count=len(added),
        changed_count=len(changed),
        retired_count=len(to_retire),
        unchanged_count=unchanged,
        active_count=active.scalar_one(),
    )


async def _close(db: AsyncSession, association_id: UUID, current, on: date) -> None:
    """Close the open version of one class: the view row `current` is.

    `inactive_date` is clamped to the version's own `effective_date` so a row
    opened and superseded on the same day does not violate the date check.
    """
    # The view row's id is its version's id.
    version = await db.get(AssociationStandardClassVersion, current.id)
    if version is not None and version.inactive_date is not None:
        version = None
    if version is None:
        return
    version.inactive_date = max(on, version.effective_date)


@router.get("/{association_id}/history/{code}", response_model=list[StandardClassRowOut])
async def class_history(
    association_id: UUID, code: str, db: AsyncSession = Depends(get_db)
):
    """Every version of one code, oldest first — including retired ones."""
    await _get_association(db, association_id)
    rows = (
        await db.execute(
            select(AssociationStandardClassVersion)
            .where(AssociationStandardClassVersion.breed_association_id == association_id)
            .where(AssociationStandardClassVersion.code == code)
            .order_by(AssociationStandardClassVersion.effective_date)
        )
    ).scalars().all()
    return [_row(row) for row in rows]
