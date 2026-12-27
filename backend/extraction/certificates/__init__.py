"""Reading a horse's breed registration certificate, a reader per association.

A reader is instructions, not a trained model: every one of them calls Claude.
What an association has of its own is the description of its certificate, the
fields it prints, the shape of its registration numbers and the names of its
registration types.

`READERS` holds the ones that are built, by association code. An association
without one is always entered by hand, and GaitDesk's admin cannot switch its
reading on. The plan is in docs/design/accounts.md, "Certificate reader".
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import partial
from typing import Awaitable, Callable, Sequence

from ..common import ExtractionResult, extraction_available
from .apha import APHA
from .aqha import AQHA
from .common import read_with

#: A certificate's pages in the order uploaded, each its bytes and MIME type.
Pages = Sequence[tuple[bytes, str]]


@dataclass(frozen=True)
class CertificateReader:
    """One association's reader. `read` never raises: a page it cannot read
    comes back as a result that says so."""

    code: str
    read: Callable[[Pages], Awaitable[ExtractionResult]]


READERS: dict[str, CertificateReader] = {
    layout.code: CertificateReader(layout.code, partial(read_with, layout)) for layout in (AQHA, APHA)
}


def has_reader(code: str) -> bool:
    """Whether a reader has been built for this association."""
    return code in READERS


def reads_now(association) -> bool:
    """Whether an exhibitor may upload this association's certificate to be
    read: a reader is built, the admin has it switched on, and the service is
    configured. Otherwise they enter the horse by hand."""
    return bool(
        getattr(association, "reads_certificates", False)
        and has_reader(association.code)
        and extraction_available()
    )
