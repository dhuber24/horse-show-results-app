"""An organization's standard classes on its shows: they have no day of their own
(the owner, 2026-12-27), so a longer show is offered them to put on one. Which ones a
show is offered is `test_company_list_sources.py`'s."""
from datetime import date
from types import SimpleNamespace

from company_classes_on_show import has_one_day


def test_only_a_show_of_one_day_has_a_day_nobody_needs_to_choose():
    friday, sunday = date(2027, 5, 7), date(2027, 5, 9)
    assert has_one_day(SimpleNamespace(start_date=friday, end_date=friday))
    assert not has_one_day(SimpleNamespace(start_date=friday, end_date=sunday))
