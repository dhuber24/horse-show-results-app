"""Which Show relationships have to survive a second loader in the same request.

The incident these pin: `GET /shows/{id}/desk` 500'd on every show whose classes
carry no `class_associations` rows -- which is every show built by hand, and so
every brand-new one.

Two routers load the same Show row in one desk request, both with
`populate_existing=True` and *different* loader options: `show_desk` asked for
the show type (since migration 236 the breed association),
`show_financials._get_show_or_404` asks for `fees`, `judges` and `sanctioning`.
A refresh erases every relationship the second query did not name, so the
desk's own eager load was thrown away and the code it read at the end of the
handler was lazy IO inside an async request -- `MissingGreenlet`, a 500 with an
empty body, and a desk screen reading "Could not load the desk."

It looked like it worked because the class codes' own relationship was
`lazy="selectin"`: at a show whose classes came from an association catalog
import, the show type stayed reachable through the session's identity map and
the lazy load resolved without touching the database. That is a weak reference
and an accident, and it held at exactly the shows nobody was setting up for the
first time.
"""
from sqlalchemy import inspect

from models import Show, ShowBreedAssociation


# ── The eager relationships ───────────────────────────────────────────────────


def test_the_breed_associations_are_eagerly_loaded():
    """The desk reads them (`breed_associations.show_breeds`) after
    `_load_financials` has refreshed the row. `selectin` rides along on that
    refresh; `select` does not. So does the association behind each row."""
    for name in ("breed_association", "breed_associations"):
        assert inspect(Show).relationships[name].lazy == "selectin", name
    assert inspect(ShowBreedAssociation).relationships["association"].lazy == "selectin"


def test_a_club_or_an_association_taken_off_a_show_is_deleted_with_its_row():
    """`set_clubs` and `set_breeds` hand the show a new list. Without
    delete-orphan the row left out is kept with no show, which its key refuses."""
    for name in ("breed_associations", "sanctioning"):
        assert inspect(Show).relationships[name].cascade.delete_orphan, name


def test_the_show_payload_relationships_are_eagerly_loaded():
    """`routers/shows._serialize` builds the payload by hand for every row of
    the show list, so a lazy one here is N+1 IO at best and a MissingGreenlet
    inside an async request at worst."""
    relationships = inspect(Show).relationships
    for name in ("breed_association", "breed_associations", "sanctioning"):
        assert relationships[name].lazy == "selectin", name
