"""One horse per registration number: what counts as the same number, and what
every way of adding one says when it is taken. The unique index behind them is
migration 244."""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy.dialects import postgresql

import routers.people as people
from certificate_reads import number_read
from horse_numbers import horse_with_number, number_key
from models import HORSE_NUMBER_KEY, HorseRegistration
from schemas import HorseCreateWithRegistrations, HorseRegistrationCreate

APHA, AQHA, ME, USER = uuid4(), uuid4(), uuid4(), uuid4()


def horse(name="Zip N Zoom", owner="Pat Owner", typed_owner=None):
    return SimpleNamespace(
        id=uuid4(), name=name, owner_exhibitor=owner and SimpleNamespace(full_name=owner), owner_name=typed_owner,
        owner_exhibitor_id=ME,
    )


class Db:
    """One horse on file, or none: `queries` is what was asked."""

    def __init__(self, on_file=None):
        self.on_file, self.queries = on_file, []

    async def execute(self, query):
        self.queries.append(str(query.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})))
        return SimpleNamespace(scalar_one_or_none=lambda: self.on_file)

    async def get(self, _model, _id):
        return horse()


def run(coroutine):
    return asyncio.run(coroutine)


def refusal(coroutine):
    with pytest.raises(HTTPException) as refused:
        run(coroutine)
    return refused.value


# ── The same number ──────────────────────────────────────────────────────────


@pytest.mark.parametrize("typed", ["1234567", "01234567", " 1,234,567 ", "#123-4567", "0 1234567."])
def test_one_number_however_it_is_written(typed):
    assert number_key(typed) == "1234567"


def test_a_letter_in_front_is_part_of_the_number():
    assert number_key("x0123456") == number_key("X-123456") == "X123456"
    assert number_key("123456") != number_key("X123456")


@pytest.mark.parametrize("typed", ["", "  ", "pending", "N/A", "000", "-"])
def test_text_with_no_number_in_it_is_nobodys(typed):
    assert number_key(typed) == ""
    db = Db(horse())
    assert run(horse_with_number(APHA, typed, db)) is None and db.queries == []


def test_the_checks_and_the_index_compare_a_number_the_same_way():
    db = Db()
    run(horse_with_number(APHA, "01234567", db))
    assert f"{HORSE_NUMBER_KEY} = '1234567'" in db.queries[0] and str(APHA) in db.queries[0]
    index = next(i for i in HorseRegistration.__table__.indexes if i.name == "uq_horse_registrations_number")
    assert index.unique and HORSE_NUMBER_KEY in [str(e) for e in index.expressions]


# ── Refusing it ──────────────────────────────────────────────────────────────


def regs(*pairs):
    return [HorseRegistrationCreate(association_id=a, registration_number=n) for a, n in pairs]


def test_a_taken_number_names_the_horse_for_the_wizard_to_offer():
    zip_ = horse()
    refused = refusal(people.assert_registrations_available(regs((APHA, " 01234567 ")), Db(zip_)))
    assert refused.status_code == 409
    assert refused.detail | {"message": ""} == {
        "code": "HORSE_ON_FILE", "message": "", "association_id": str(APHA), "registration_number": "01234567",
        "horse_id": str(zip_.id), "horse_name": "Zip N Zoom", "owner_name": "Pat Owner",
    }
    assert "(owner: Pat Owner)" in refused.detail["message"]


def test_an_owner_with_no_record_is_still_named():
    found = run(people.lookup_horse_registration(APHA, "1234567", Db(horse(owner=None, typed_owner="Lee Typed"))))
    assert found["owner_name"] == "Lee Typed"


def test_a_note_is_not_filed_as_a_number():
    for typed in ("pending", " "):
        assert refusal(people.assert_registrations_available(regs((APHA, typed)), Db())).status_code == 400
        body = HorseRegistrationCreate(association_id=APHA, registration_number=typed)
        assert refusal(people.create_horse_registration(ME, body, str(USER), "ADMIN", Db())).status_code == 400


def test_a_number_added_to_a_horse_later_is_checked_too():
    body = HorseRegistrationCreate(association_id=APHA, registration_number="01234567")
    refused = refusal(people.create_horse_registration(uuid4(), body, str(USER), "ADMIN", Db(horse())))
    # Text: the pages that add one show it as it is.
    assert refused.status_code == 409 and "Zip N Zoom" in refused.detail


@pytest.mark.parametrize("account, says", [(uuid4(), "Send them a request"), (None, "contact GaitDesk")])
def test_adding_the_horse_on_file_says_who_can_agree_to_it(monkeypatch, account, says):
    """Its owner, or GaitDesk when the owner was typed in at a desk and has no
    account: a request nobody can answer is not offered."""
    async def given(*_):
        return SimpleNamespace(id=ME)

    monkeypatch.setattr(people, "_profile_exhibitor", given)
    theirs, owner = horse(), SimpleNamespace(full_name="Pat Owner", user_id=account)
    theirs.owner_exhibitor_id = uuid4()

    async def get(model, _id):
        return theirs if model is people.Horse else owner

    body = people.LinkedHorseAttach(horse_id=theirs.id)
    refused = refusal(people.link_existing_horse_to_self(ME, body, str(USER), "EXHIBITOR", SimpleNamespace(get=get)))
    told = refused.detail["message"] if account else refused.detail
    assert refused.status_code == 409 and says in told and "Pat Owner" in told


# ── A certificate whose number is taken ──────────────────────────────────────


@pytest.fixture
def create(monkeypatch):
    """Create Horse up to where it would save, with these certificates."""
    def with_certificates(on_file, registrations, *reads):
        async def given(*_):
            return SimpleNamespace(id=ME)

        async def waiting(*_):
            return list(reads)

        async def saved(*_, **__):
            raise RuntimeError("saved")

        monkeypatch.setattr(people, "_profile_exhibitor", given)
        monkeypatch.setattr(people, "waiting_reads", waiting)
        monkeypatch.setattr(people, "build_horse_with_registrations", saved)
        body = HorseCreateWithRegistrations(
            name="Zip", claim_ownership=True, registrations=registrations, certificate_read_ids=[uuid4() for _ in reads],
        )
        return people.create_horse_for_exhibitor(ME, body, str(USER), "EXHIBITOR", Db(on_file))
    return with_certificates


def certificate(number, association=APHA):
    values = {"registration_number": {"value": number, "status": "read"}} if number else {}
    return SimpleNamespace(association_id=association, extracted={"values": values})


def test_leaving_out_a_certificates_number_does_not_make_a_second_horse(create):
    refused = refusal(create(horse(), [], certificate("1234567")))
    assert (refused.status_code, refused.detail["code"]) == (409, "HORSE_ON_FILE")


def test_a_certificate_goes_without_a_number_that_was_free_or_never_read(create):
    for on_file, read in ((None, certificate("1234567")), (horse(), certificate(None))):
        with pytest.raises(RuntimeError, match="saved"):
            run(create(on_file, [], read))


@pytest.mark.parametrize("extracted", [None, {}, {"values": {}}, {"document": "other_certificate", "values": {}}])
def test_a_read_with_no_number_has_none(extracted):
    assert number_read(SimpleNamespace(extracted=extracted)) is None
