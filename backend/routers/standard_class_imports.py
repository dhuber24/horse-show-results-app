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

**A class can also be corrected, added or taken off by hand** (migration 249,
the owner, 2026-12-27: a misread code had no way to be fixed). `preview` and
`apply` leave a correction standing while the file still says what it
corrected (`class_code_corrections.sort_file`).

A row is matched across uploads by its code, or -- on a list that gives its
classes no codes (ApHC, NRHA, FQHR, migration 239) -- by its division and name
(`row_key`). So a code-less class renamed by the association is one class
missing and one added, never a "change": there is nothing else to say it is the
same class. A list that starts giving codes keeps the classes it words the same
(`_given_codes`).

**A PDF with no reader of its own is read by its layout, and asks**
(`imports/pdf_layout.py`, migration 266). `preview` returns what it read and
what it needs to know, and compares nothing until the admin has answered. The
answers go up with the file, to `preview` and again to `apply`, which saves them
on the import: the association's next PDF is read with them.
"""
from __future__ import annotations

import asyncio
import json
from collections import defaultdict
from datetime import date
from typing import Iterable
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Header, UploadFile
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from dependencies import require_admin, safe_uuid
from imports.class_codes import (
    PDF_PARSERS,
    ParseError,
    ParsedClass,
    ParseResult,
    duplicate_codes,
    parse_upload,
    row_key,
)
from imports.pdf_layout import CodeAnswer, Layout
from models import (
    AssociationClassImport,
    AssociationStandardClass,
    AssociationStandardClassVersion,
    Association,
    User,
)
from schemas import (
    AssociationClassImportOut,
    ClassListAnswers,
    ClassListReadingOut,
    StandardClassCatalogOut,
    StandardClassChangeOut,
    StandardClassCorrection,
    StandardClassImportPreviewOut,
    StandardClassImportResultOut,
    StandardClassKeptOut,
    StandardClassListRowOut,
    StandardClassRowOut,
    StandardClassSavedOut,
    StandardClassUseOut,
    StandardClassUsesOut,
    StandardClassWrite,
)
import class_code_corrections as corrections
from class_catalog_match import ListIndex
from division_names import division_key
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

#: How many of the lines a reader left out are sent to be looked at.
MAX_SKIPPED = 200


async def _get_association(db: AsyncSession, association_id: UUID) -> Association:
    """The association whose class list this is: a breed association, or a
    club with a list of its own (NRHA, migration 239). A show is offered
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


async def _learned_layout(db: AsyncSession, association_id: UUID) -> Layout | None:
    """How the association's last PDF was laid out, as an admin answered."""
    saved = await db.execute(
        select(AssociationClassImport.layout)
        .where(AssociationClassImport.breed_association_id == association_id)
        .where(AssociationClassImport.layout.is_not(None))
        .order_by(AssociationClassImport.uploaded_at.desc())
        .limit(1)
    )
    return Layout.load(saved.scalar_one_or_none())


def _answered(answers: str, divisions: list[str]) -> Layout | None:
    """What the admin has answered on screen. A division already on the list keeps
    its spelling, as one typed on a class does (`_checked`)."""
    if not answers.strip():
        return None
    try:
        said = ClassListAnswers.model_validate_json(answers)
    except ValidationError as exc:
        raise HTTPException(
            422, "GaitDesk could not read your answers about this PDF. Reload the page and upload it again."
        ) from exc
    spelled = {division_key(d): d for d in divisions}

    def division(typed: str | None) -> str | None:
        return typed and spelled.get(division_key(typed), " ".join(typed.split()))

    def code(printed: str, typed: str | None) -> str | None:
        typed = typed and "".join(typed.split())
        return typed if typed is None or typed == printed else typed.upper()

    return Layout(
        code_look=said.code_look,
        dash_in_code=said.dash_in_code,
        headings={h.heading: division(h.division) for h in said.headings},
        lines=said.lines,
        not_headings=said.not_headings,
        codes=[CodeAnswer(c.code, c.name, c.heading, code(c.code, c.use)) for c in said.codes],
    )


async def _read(
    db: AsyncSession, association: Association, file: UploadFile, answers: str
) -> tuple[ParseResult, Layout | None]:
    """The file's classes, and for a PDF read by its layout the answers it was read
    with: the ones saved from the association's last, under the ones given since."""
    data = await _read_upload(file)
    divisions = await standard_classes.list_divisions(db, association.id)
    layout, now = await _learned_layout(db, association.id), _answered(answers, divisions)
    if now is not None:
        layout = (layout or Layout()).answered(now)
    parsed = await _parse(file, data, association, layout, divisions)
    return parsed, layout if parsed.reading is not None else None


async def _parse(
    file: UploadFile,
    data: bytes,
    association: Association,
    layout: Layout | None = None,
    divisions: Iterable[str] = (),
) -> ParseResult:
    try:
        # Off the event loop: a heavy PDF read on it stops every other request.
        result = await asyncio.to_thread(
            parse_upload, file.filename or "", data, association.code, layout, divisions
        )
    except ParseError as exc:
        raise HTTPException(422, str(exc)) from exc
    if result.reading is not None:
        return result  # a code on two classes is one of its questions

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
    if current.code != incoming.code:
        fields.append("code")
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


def _diff(current: dict, parsed: list[ParsedClass], work: corrections.HandWork):
    """The file against the list: added, changed, missing, how many match, and
    the rows a hand correction answers, which are none of those."""
    rest, kept, kept_keys = corrections.sort_file(parsed, current, work)
    given = _given_codes([row for key, row in current.items() if key not in kept_keys], rest)
    added, changed, unchanged = [], [], 0
    for item in rest:
        existing = current.get(_key(item)) or given.get(_key(item))
        if existing is None:
            added.append(item)
            continue
        fields = _differing_fields(existing, item)
        if fields:
            changed.append((existing, item, fields))
        else:
            unchanged += 1
    incoming_keys = {_key(c) for c in rest} | kept_keys | {_key(row) for row in given.values()}
    retired = [row for key, row in current.items() if key not in incoming_keys]
    retired.sort(key=lambda r: (r.division, r.sort_order or 0, r.code or "", r.name))
    return added, changed, retired, unchanged, kept


def _given_codes(current: list, incoming: list[ParsedClass]) -> dict[str, object]:
    """The classes on the list without a code that this file gives one, by that code.

    FQHR's list had no codes and its 2027 one does. 96 of its classes say the same
    words, and each would otherwise be one class missing and one new. They are
    matched as a show bill's are (`class_catalog_match.py`), one to one or not at all.
    """
    codes = {row.code for row in current}
    uncoded = ListIndex(row for row in current if not row.code)
    found = defaultdict(list)
    for item in incoming:
        row = uncoded.match(item.name, item.division) if item.code and item.code not in codes else None
        if row is not None:
            found[row.id].append((item, row))
    return {_key(same[0][0]): same[0][1] for same in found.values() if len(same) == 1}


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
        pdf_learned=await _learned_layout(db, association_id) is not None,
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
    answers: str = Form(default=""),
    db: AsyncSession = Depends(get_db),
):
    """Parse the file and diff it against the catalog. Writes nothing.

    `answers` is what the admin has said about how a PDF was read, as JSON
    (`ClassListAnswers`). While it still has questions there is no diff.
    """
    association = await _get_association(db, association_id)
    parsed, _layout = await _read(db, association, file, answers)

    added, changed, retired, unchanged, kept = [], [], [], 0, []
    if not (parsed.reading and parsed.reading.needs_answer):
        current = await _current_by_key(db, association_id)
        work = await corrections.load_hand_work(db, association_id)
        added, changed, retired, unchanged, kept = _diff(current, parsed.classes, work)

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
        kept=[
            StandardClassKeptOut(file=_row(item), kept=_row(version) if version is not None else None)
            for item, version in kept
        ],
        warnings=parsed.warnings,
        skipped=parsed.skipped[:MAX_SKIPPED],
        reading=parsed.reading and ClassListReadingOut.model_validate(parsed.reading, from_attributes=True),
    )


@router.post("/{association_id}/apply", response_model=StandardClassImportResultOut)
async def apply_import(
    association_id: UUID,
    file: UploadFile = File(...),
    retire_codes: str = Form(default=""),
    retire_keys: str = Form(default=""),
    source_year: str = Form(default=""),
    answers: str = Form(default=""),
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

    `answers` is the same as `preview`'s, and is saved for the association's
    next PDF.
    """
    association = await _get_association(db, association_id)
    parsed, layout = await _read(db, association, file, answers)
    if parsed.reading and parsed.reading.needs_answer:
        raise HTTPException(
            409, "GaitDesk still has questions about how this PDF was read. Compare it again and answer them first."
        )

    year = None
    if source_year.strip():
        if not source_year.strip().isdigit():
            raise HTTPException(400, "Source year must be a year, e.g. 2026.")
        year = int(source_year.strip())

    current = await _current_by_key(db, association_id)
    work = await corrections.load_hand_work(db, association_id)
    added, changed, retired, unchanged, kept = _diff(current, parsed.classes, work)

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

    # A correction left standing changes nothing, so it is counted with the rest.
    unchanged += len(kept)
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
        layout=layout.dump() if layout else None,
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
                # A class only given its code is still the one its notes are about.
                notes=incoming.notes or (existing.notes if incoming.code != existing.code else None),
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


# ── By hand (migration 249) ──────────────────────────────────────────────────


@router.get("/{association_id}/classes", response_model=list[StandardClassListRowOut])
async def list_for_editing(association_id: UUID, db: AsyncSession = Depends(get_db)):
    """The whole list, each corrected class with what the file said."""
    await _get_association(db, association_id)
    rows = await standard_classes.list_classes(db, association_id)
    typed = {v.id: v for v in await corrections.versions_by_hand(db, association_id)}
    editors = {v.edited_by for v in typed.values() if v.edited_by}
    names = {}
    if editors:
        found = await db.execute(select(User.id, User.full_name).where(User.id.in_(editors)))
        names = {user_id: name for user_id, name in found.all()}
    return [_list_row(row, typed, names) for row in rows]


def _list_row(row, typed: dict, names: dict) -> StandardClassListRowOut:
    version = typed.get(row.id)
    by_hand = version is not None and version.edited_by_hand
    loaded = corrections.as_loaded(version, typed) if by_hand else None
    return StandardClassListRowOut(
        id=row.id,
        code=row.code,
        name=row.name,
        division=row.division,
        notes=row.notes,
        by_hand=by_hand,
        edited_by_name=names.get(version.edited_by) if by_hand else None,
        was=_row(loaded) if loaded is not None and not corrections.same_text(row, loaded) else None,
    )


@router.get("/{association_id}/classes/{row_id}/uses", response_model=StandardClassUsesOut)
async def class_uses(association_id: UUID, row_id: UUID, db: AsyncSession = Depends(get_db)):
    """Where a class's code is in use, for the choice to correct it there too."""
    version = await _open_version(db, association_id, row_id)
    return StandardClassUsesOut(
        shows=[
            StandardClassUseOut(
                show_id=u.id, show_name=u.name, start_date=u.start_date, class_count=u.class_count
            )
            for u in await corrections.shows_using(db, association_id, version.code)
        ],
        organization_count=await corrections.organizations_using(db, association_id, version.code),
    )


@router.post("/{association_id}/classes", response_model=StandardClassSavedOut, status_code=201)
async def add_class(
    association_id: UUID,
    body: StandardClassWrite,
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Add a class the file has and the reader missed."""
    association = await _get_association(db, association_id)
    rows = await standard_classes.list_classes(db, association_id)
    code, name, division = _checked(association, rows, body)
    version = AssociationStandardClassVersion(
        breed_association_id=association_id,
        code=code,
        name=name,
        division=division,
        sort_order=_last_in(rows, division) + 1,
        source_year=max((r.source_year for r in rows if r.source_year), default=None),
        effective_date=date.today(),
        edited_by_hand=True,
        edited_by=safe_uuid(x_user_id),
    )
    db.add(version)
    await _commit(db)
    return await _saved(db, association_id, version.id)


@router.put("/{association_id}/classes/{row_id}", response_model=StandardClassSavedOut)
async def correct_class(
    association_id: UUID,
    row_id: UUID,
    body: StandardClassCorrection,
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Correct one class's code, name or division."""
    association = await _get_association(db, association_id)
    old = await _open_version(db, association_id, row_id)
    rows = await standard_classes.list_classes(db, association_id)
    code, name, division = _checked(association, rows, body, but=row_id)
    if (code, name, division) == (old.code, old.name, old.division):
        return await _saved(db, association_id, row_id)

    old_name = await corrections.class_name(db, association_id, row_id)
    today = date.today()
    # Close then open: one open version per code.
    old.inactive_date = max(today, old.effective_date)
    await db.flush()
    new = AssociationStandardClassVersion(
        breed_association_id=association_id,
        code=code,
        name=name,
        division=division,
        sort_order=old.sort_order if division == old.division else _last_in(rows, division) + 1,
        source_year=old.source_year,
        notes=old.notes,
        effective_date=today,
        edited_by_hand=True,
        edited_by=safe_uuid(x_user_id),
        replaces_id=old.id,
    )
    db.add(new)
    try:
        await db.flush()
        organizations = await corrections.carry_to_organizations(
            db, association_id, old, new, old_name,
            await corrections.class_name(db, association_id, new.id),
        )
        shows = 0
        if body.update_shows and old.code and code and code != old.code:
            shows = await corrections.carry_to_shows(db, association_id, old.code, code)
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "The list changed while you were editing. Reload it and try again.") from exc
    await _commit(db)
    saved = await _saved(db, association_id, new.id)
    saved.show_classes_updated = shows
    saved.organization_classes_updated = organizations
    return saved


@router.delete("/{association_id}/classes/{row_id}", status_code=204)
async def remove_class(
    association_id: UUID,
    row_id: UUID,
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Take a class off the list. It only closes, as a retirement does: a show
    that has it keeps its class and code."""
    version = await _open_version(db, association_id, row_id)
    version.inactive_date = max(date.today(), version.effective_date)
    version.removed_by_hand = True
    version.edited_by = safe_uuid(x_user_id)
    await _commit(db)


async def _open_version(db: AsyncSession, association_id: UUID, row_id: UUID):
    version = await db.get(AssociationStandardClassVersion, row_id)
    if version is None or version.breed_association_id != association_id:
        raise HTTPException(404, "That class is not on this list.")
    if version.inactive_date is not None:
        raise HTTPException(409, "That class was changed since you loaded the list. Reload it and try again.")
    return version


def _checked(association, rows, body: StandardClassWrite, but: UUID | None = None):
    """The code, name and division as they are stored, or a refusal saying
    what to change. A division already on the list keeps its spelling."""
    code = "".join((body.code or "").split()).upper() or None
    name = " ".join(body.name.split())
    division = " ".join(body.division.split())
    if not name or not division:
        raise HTTPException(422, "A class needs a name and a division.")
    spelled = {division_key(r.division): r.division for r in rows}
    division = spelled.get(division_key(division), division)

    # A list gives its classes codes or it does not (migration 239).
    if rows and any(r.code for r in rows) and code is None:
        raise HTTPException(422, f"{association.code} gives every class a code, so this one needs its code.")
    if rows and not any(r.code for r in rows) and code is not None:
        raise HTTPException(422, f"{association.code}'s list gives its classes no codes.")

    for r in rows:
        if r.id == but:
            continue
        if code and (r.code or "").upper() == code:
            raise HTTPException(
                409,
                f"{code} is already {r.name} ({r.division}). Correct that class first, or swap the two names instead.",
            )
        if code is None and _key(r) == row_key(None, division, name):
            raise HTTPException(409, f"{name} is already on the list under {division}.")
    return code, name, division


def _last_in(rows, division: str) -> int:
    return max((r.sort_order or 0 for r in rows if r.division == division), default=0)


async def _commit(db: AsyncSession) -> None:
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "The list changed while you were editing. Reload it and try again.") from exc


async def _saved(db: AsyncSession, association_id: UUID, row_id: UUID) -> StandardClassSavedOut:
    row = next(r for r in await list_for_editing(association_id, db) if r.id == row_id)
    return StandardClassSavedOut(row=row)
