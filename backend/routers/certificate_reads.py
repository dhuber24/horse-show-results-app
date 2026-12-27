"""An exhibitor uploads a breed certificate to fill in the horse they are adding.

`GET /associations/` says which associations offer it (`reads_certificates`).
The upload is stored, then read. A read that fails keeps the certificate, so it
is saved with the horse all the same and only the details are typed. Creating
the horse takes the upload: `POST /exhibitors/{id}/created-horses`.
"""

from typing import Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from certificate_reads import MAX_PAGES, STATUS_READING, assert_may_read_another, waiting_reads
from database import get_db
from dependencies import require_authenticated, safe_uuid
from extraction.certificates import READERS, reads_now
from models import Association, CertificateRead, CertificateReadFile
from routers.horse_documents import MAX_FILE_SIZE, _detect_mime
from routers.people import _profile_exhibitor
from schemas import CertificateReadOut

router = APIRouter(prefix="/exhibitors", tags=["Certificates"])

_NOT_YOURS = "You can only upload certificates to your own profile"


async def _pages(files: list[UploadFile], already: int = 0) -> list[tuple[str, bytes, str]]:
    if already + len(files) > MAX_PAGES:
        raise HTTPException(400, f"Upload one certificate at a time, {MAX_PAGES} files at most.")
    pages = []
    for file in files:
        content = await file.read()
        if len(content) > MAX_FILE_SIZE:
            raise HTTPException(400, "File too large (max 10 MB)")
        mime = _detect_mime(content)
        if mime is None:
            raise HTTPException(400, "Unsupported file type. Upload a PDF or image (JPEG, PNG, WebP, TIFF).")
        pages.append((file.filename or "certificate", content, mime))
    return pages


async def _empty(read: CertificateRead, db: AsyncSession) -> None:
    """Drop an upload's pages and what was read off them. Its row stays, so
    that taking one back does not hand back the day's count."""
    await db.execute(delete(CertificateReadFile).where(CertificateReadFile.certificate_read_id == read.id))
    read.extracted = None


@router.post("/{exhibitor_id}/certificates", response_model=CertificateReadOut, status_code=201)
async def read_certificate(
    exhibitor_id: UUID,
    association_id: UUID = Form(...),
    files: list[UploadFile] = File(...),
    add_to: Optional[UUID] = Form(None),
    user_id: str = Depends(require_authenticated),
    x_user_role: Optional[str] = Header(None),
    db: AsyncSession = Depends(get_db),
):
    """`add_to` is an upload of the caller's that these pages belong with: a
    back, or a clearer photo. All of its pages are read again, as one new read
    that takes the old one's place."""
    await _profile_exhibitor(exhibitor_id, user_id, x_user_role, db, _NOT_YOURS)
    association = await db.get(Association, association_id)
    if association is None:
        raise HTTPException(404, "Association not found")
    code = association.code
    if not reads_now(association):
        raise HTTPException(409, f"GaitDesk isn't reading {code} certificates. Enter the horse's details by hand.")
    await assert_may_read_another(exhibitor_id, db)
    earlier, earlier_pages = None, []
    if add_to is not None:
        (earlier,) = await waiting_reads([add_to], exhibitor_id, db)
        if earlier.association_id != association_id:
            raise HTTPException(409, "That page is for another association's certificate.")
        earlier_pages = [
            (page.original_filename, page.file_data, page.mime_type)
            for page in (
                await db.execute(
                    select(CertificateReadFile)
                    .where(CertificateReadFile.certificate_read_id == add_to)
                    .order_by(CertificateReadFile.page_order)
                )
            ).scalars().all()
        ]
    pages = earlier_pages + await _pages(files, len(earlier_pages))

    read = CertificateRead(
        id=uuid4(), exhibitor_id=exhibitor_id, association_id=association_id,
        uploaded_by_user_id=safe_uuid(user_id), status=STATUS_READING,
    )
    db.add(read)
    await db.flush()
    db.add_all([
        CertificateReadFile(
            certificate_read_id=read.id, page_order=order, original_filename=name,
            mime_type=mime, file_size=len(content), file_data=content,
        )
        for order, (name, content, mime) in enumerate(pages)
    ])
    if earlier is not None:
        await _empty(earlier, db)
    # Stored before it is read: the upload counts against the day's limit from
    # here, and no database connection is held while Claude reads.
    await db.commit()

    result = await READERS[code].read([(content, mime) for _, content, mime in pages])
    read.status = result.status
    read.extracted = result.fields or None
    read.error_message = result.error_message
    read.model = result.model
    read.input_tokens = result.input_tokens
    read.output_tokens = result.output_tokens
    out = CertificateReadOut(
        id=read.id, association_id=association_id, status=result.status, fields=result.fields,
        error_message=result.error_message, filenames=[name for name, _, _ in pages],
    )
    await db.commit()
    return out


@router.delete("/{exhibitor_id}/certificates/{read_id}", status_code=204)
async def remove_certificate(
    exhibitor_id: UUID,
    read_id: UUID,
    user_id: str = Depends(require_authenticated),
    x_user_role: Optional[str] = Header(None),
    db: AsyncSession = Depends(get_db),
):
    """Take back an upload no horse has been made from."""
    await _profile_exhibitor(exhibitor_id, user_id, x_user_role, db, _NOT_YOURS)
    read = (
        await db.execute(
            select(CertificateRead).where(
                CertificateRead.id == read_id,
                CertificateRead.exhibitor_id == exhibitor_id,
                CertificateRead.horse_id.is_(None),
            )
        )
    ).scalar_one_or_none()
    if read is None:
        raise HTTPException(404, "Certificate not found")
    await _empty(read, db)
    await db.commit()
