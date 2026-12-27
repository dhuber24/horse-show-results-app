"""A certificate uploaded while a horse is added (migration 243): who may
upload one, when it is read, and that it is saved with the horse or not at all."""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

import certificate_reads
import extraction.certificates as certificates
import routers.associations as associations
import routers.certificate_reads as router
import routers.people as people
from extraction.certificates import CertificateReader, reads_now
from extraction.common import STATUS_FAILED, STATUS_SUCCEEDED, ExtractionResult
from models import CertificateRead, CertificateReadFile
from schemas import AssociationUpdate, HorseCreateWithRegistrations

ME, APHA, HORSE, USER = uuid4(), uuid4(), uuid4(), uuid4()
JPEG = b"\xff\xd8\xff" + b"0" * 20


def association(on=True, code="APHA"):
    return SimpleNamespace(id=APHA, code=code, reads_certificates=on)


@pytest.fixture
def reader(monkeypatch):
    """APHA's reader, answering with whatever `reader.result` holds."""
    fake = SimpleNamespace(
        result=ExtractionResult(status=STATUS_SUCCEEDED, fields={"name": "Zip N Zoom"}, model="m", input_tokens=9),
        pages=None,
    )

    async def read(pages):
        fake.pages = pages
        return fake.result

    monkeypatch.setitem(certificates.READERS, "APHA", CertificateReader("APHA", read))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "key")
    return fake


class Db:
    def __init__(self, row=None, count=0, found=()):
        self.row, self.count, self.found = row, count, list(found)
        self.added, self.run, self.commits = [], [], 0

    async def get(self, _model, _id):
        return self.row

    async def scalar(self, _query):
        return self.count

    async def execute(self, query):
        self.run.append(query)
        rows = self.found
        return SimpleNamespace(
            scalars=lambda: SimpleNamespace(all=lambda: rows),
            scalar_one_or_none=lambda: rows[0] if rows else None,
        )

    def add(self, row):
        self.added.append(row)

    def add_all(self, rows):
        self.added.extend(rows)

    async def flush(self):
        pass

    async def commit(self):
        self.commits += 1


class File:
    def __init__(self, content=JPEG, name="front.jpg"):
        self.content, self.filename = content, name

    async def read(self):
        return self.content


@pytest.fixture(autouse=True)
def my_own_profile(monkeypatch):
    async def mine(exhibitor_id, *_):
        if exhibitor_id != ME:
            raise HTTPException(403, "no")

    monkeypatch.setattr(router, "_profile_exhibitor", mine)


def upload(db, files=None, exhibitor=ME, add_to=None):
    return asyncio.run(router.read_certificate(
        exhibitor, association_id=APHA, files=files or [File()], add_to=add_to, user_id=str(USER), x_user_role="EXHIBITOR", db=db,
    ))


# ── When a certificate is read ────────────────────────────────────────────────


def test_it_takes_the_switch_a_reader_and_the_service(reader, monkeypatch):
    assert reads_now(association())
    assert not reads_now(association(on=False))
    assert not reads_now(association(code="PtHA"))
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert not reads_now(association())


def test_an_upload_is_stored_before_it_is_read_and_answers_with_what_was_read(reader):
    db = Db(association())
    out = upload(db, [File(), File(name="back.jpg")])
    read, *pages = db.added
    assert isinstance(read, CertificateRead) and read.horse_id is None
    assert [(p.page_order, p.original_filename, p.mime_type) for p in pages] == [
        (0, "front.jpg", "image/jpeg"), (1, "back.jpg", "image/jpeg"),
    ]
    assert reader.pages == [(JPEG, "image/jpeg")] * 2
    assert db.commits == 2
    assert (out.status, out.fields, out.filenames) == (
        STATUS_SUCCEEDED, {"name": "Zip N Zoom"}, ["front.jpg", "back.jpg"],
    )
    assert (read.extracted, read.model, read.input_tokens) == ({"name": "Zip N Zoom"}, "m", 9)


def test_a_read_that_fails_keeps_the_certificate(reader):
    reader.result = ExtractionResult(status=STATUS_FAILED, error_message="Could not read it.")
    db = Db(association())
    out = upload(db)
    assert (out.status, out.error_message) == (STATUS_FAILED, "Could not read it.")
    assert [type(r) for r in db.added] == [CertificateRead, CertificateReadFile]
    assert db.added[0].extracted is None


@pytest.mark.parametrize("db, files, exhibitor, status", [
    (Db(association(on=False)), None, ME, 409),
    (Db(association(code="PtHA")), None, ME, 409),
    (Db(None), None, ME, 404),
    (Db(association()), None, uuid4(), 403),
    (Db(association()), [File(b"not a picture")], ME, 400),
    (Db(association()), [File()] * 5, ME, 400),
    (Db(association(), count=certificate_reads.READS_PER_DAY), None, ME, 429),
])
def test_an_upload_refused_stores_and_reads_nothing(reader, db, files, exhibitor, status):
    with pytest.raises(HTTPException) as refused:
        upload(db, files, exhibitor)
    assert refused.value.status_code == status
    assert (db.added, db.commits, reader.pages) == ([], 0, None)


def test_another_photo_is_read_with_the_pages_before_it(reader, monkeypatch):
    front = CertificateReadFile(original_filename="front.jpg", file_data=b"front", mime_type="image/jpeg")
    earlier = CertificateRead(id=uuid4(), association_id=APHA, extracted={"name": "Zip"})

    async def waiting(read_ids, exhibitor_id, _db):
        assert (read_ids, exhibitor_id) == ([earlier.id], ME)
        return [earlier]

    monkeypatch.setattr(router, "waiting_reads", waiting)
    db = Db(association(), found=[front])
    out = upload(db, [File(name="back.jpg")], add_to=earlier.id)
    assert out.filenames == ["front.jpg", "back.jpg"] and out.id != earlier.id
    assert reader.pages == [(b"front", "image/jpeg"), (JPEG, "image/jpeg")]
    # The new read takes the old one's place, which keeps only its row.
    assert earlier.extracted is None and str(db.run[-1]).startswith("DELETE")

    with pytest.raises(HTTPException) as refused:
        upload(Db(association(), found=[front]), [File()] * certificate_reads.MAX_PAGES, add_to=earlier.id)
    assert refused.value.status_code == 400
    earlier.association_id = uuid4()
    with pytest.raises(HTTPException) as refused:
        upload(Db(association(), found=[front]), add_to=earlier.id)
    assert refused.value.status_code == 409


# ── The admin's switch ────────────────────────────────────────────────────────


def test_an_association_with_no_reader_cannot_be_switched_on():
    db = Db(association(on=False, code="PtHA"))
    with pytest.raises(HTTPException) as refused:
        asyncio.run(associations.update_association(APHA, AssociationUpdate(reads_certificates=True), db))
    assert (refused.value.status_code, refused.value.detail) == (409, "No reader for PtHA certificates yet.")
    assert db.commits == 0


# ── Creating the horse ────────────────────────────────────────────────────────


def horse(**changes):
    return HorseCreateWithRegistrations(**{
        "name": "Zip N Zoom", "claim_ownership": True, "foaling_date": "2019-04-12",
        "registrations": [{"association_id": APHA, "registration_number": " 1,234,567 "}], **changes,
    })


def test_what_the_horse_was_saved_with_is_kept_beside_the_read():
    saved = certificate_reads.saved_values(horse(), APHA)
    assert (saved["name"], saved["foaling_date"], saved["registration_number"]) == (
        "Zip N Zoom", "2019-04-12", "1,234,567",
    )
    assert certificate_reads.saved_values(horse(registrations=[]), APHA)["registration_number"] is None


def test_an_upload_that_is_gone_or_somebody_elses_stops_the_horse():
    with pytest.raises(HTTPException) as refused:
        asyncio.run(certificate_reads.waiting_reads([uuid4()], ME, Db()))
    assert refused.value.status_code == 409
    assert asyncio.run(certificate_reads.waiting_reads([], ME, Db())) == []


def test_creating_the_horse_moves_the_pages_and_takes_the_read():
    read = CertificateRead(id=uuid4(), exhibitor_id=ME, association_id=APHA)
    db = Db()
    asyncio.run(certificate_reads.attach_to_horse([read], HORSE, USER, horse(), db))
    assert [str(q).split()[0] for q in db.run] == ["INSERT", "DELETE"]
    assert (read.horse_id, read.accepted["name"], db.commits) == (HORSE, "Zip N Zoom", 0)


def test_only_the_owner_saves_a_horses_certificate(monkeypatch):
    async def me(*_):
        return SimpleNamespace(id=ME)

    monkeypatch.setattr(people, "_profile_exhibitor", me)
    body = horse(claim_ownership=False, owner_exhibitor_id=uuid4(), certificate_read_ids=[uuid4()])
    with pytest.raises(HTTPException) as refused:
        asyncio.run(people.create_horse_for_exhibitor(ME, body, str(USER), "EXHIBITOR", Db(SimpleNamespace(user_id=None))))
    assert refused.value.status_code == 403
