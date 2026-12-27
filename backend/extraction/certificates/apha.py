"""APHA's certificate of registration, as issued from 2023 to 2026."""

import re

from .common import CertificateLayout

APHA = CertificateLayout(
    code="APHA",
    name="American Paint Horse Association",
    layout="""- One portrait page: "CERTIFICATE of REGISTRATION" on a banner, inside a brown border. Labels \
are in bold with the value beneath: Registered Name, Registered Number, Color, Pattern Type, Sex, Foaling \
Date, State/Province Foaled, and Type of Registration at the top right over a photograph.
- Breeder, Original Owner and Current Owner follow, each with an ID#. An ID# is a person's, never the \
horse's number.
- The pedigree is below. "Sire" and "Dam" are printed at its left edge, and the name beside each word is \
the horse's own sire or dam, with a number and a color under it. Names further right are older ancestors.
- Date Registered, and the dates in the Transfer Record at the foot, are not the foaling date.
- The back is a transfer form and shows none of the horse's details.
- Numbers are eight digits, usually starting with 0.
- Pattern Type is a word such as OVERO, TOBIANO, TOVERO or SOLID.""",
    fields=(
        "name", "registration_number", "registration_type", "sex", "foaling_date", "color", "pattern",
        "sire_name", "dam_name",
    ),
    number=re.compile(r"[A-Z]{0,2}\d{5,8}"),
    model="claude-sonnet-5-6",
    types={"regular registry": "Regular Registry", "solid paint-bred": "Solid Paint-Bred",
           "solid paint-bred registry": "Solid Paint-Bred", "solid paint bred": "Solid Paint-Bred"},
)
