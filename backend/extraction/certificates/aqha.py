"""AQHA's certificate of registration, as issued in 2026."""

import re

from .common import CertificateLayout

AQHA = CertificateLayout(
    code="AQHA",
    name="American Quarter Horse Association",
    layout="""- Front, landscape: "CERTIFICATE OF REGISTRATION" on a banner over a patterned border, and a \
pedigree that reads left to right. The horse is at the far left, its name in the largest type; under it \
one line of italics gives the foaling date, color and sex ("May 14, 2020 Sorrel GELDING"), and under that \
is its registration number in bold.
- The next column to the right holds two names: the sire above the horse's line and the dam below it. \
Each has a foaling year in brackets and a number under it. The two columns after that are grandparents \
and great-grandparents.
- Below are BREEDER, STATE/COUNTRY FOALED, CURRENT OWNER and DATE ACQUIRED. DATE ACQUIRED is not the \
foaling date.
- Back, portrait: REGISTERED NAME and REGISTRATION NUMBER at the top left under a barcode, DATE ISSUED \
at the top right, two photographs, MARKINGS and earlier owners. It does not show the foaling date, color, \
sex, sire or dam.
- Older designs carry the photographs on the front and lay the same details out differently.
- Numbers are up to seven digits. An Appendix horse's starts with X.""",
    # It prints no coat pattern and, on this design, no type of registration.
    fields=("name", "registration_number", "sex", "foaling_date", "color", "sire_name", "dam_name"),
    number=re.compile(r"X?\d{5,7}"),
    model="claude-sonnet-5-6",
)
