#!/usr/bin/env python3
"""Static Space Grotesk SemiBold (wght 600) for the installer headline.

GDI can't read variable WOFF2, so the installer loads this TTF privately (AddFontResourceEx
with FR_PRIVATE). The family is renamed "Space Grotesk SemiBold" so GDI finds it by name.
The OFL (src/ui/fonts/space-grotesk-OFL.txt) has no Reserved Font Name. Needs fontTools
and brotli (pip install fonttools brotli). Run by hand and commit the output.
"""
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

root = Path(__file__).resolve().parent.parent
source = TTFont(root / "src/ui/fonts/space-grotesk-latin-wght-normal.woff2")
font = instancer.instantiateVariableFont(source, {"wght": 600})
font.flavor = None
font.recalcTimestamp = False  # keep the source date: the output is reproducible
names = font["name"]
for record in list(names.names):
    if record.nameID in (16, 17, 21, 22, 25):
        names.removeNames(nameID=record.nameID)
for platform, encoding, language in ((3, 1, 0x409), (1, 0, 0)):
    names.setName("Space Grotesk SemiBold", 1, platform, encoding, language)
    names.setName("Regular", 2, platform, encoding, language)
    names.setName("2.000;FK;SpaceGrotesk-SemiBold", 3, platform, encoding, language)
    names.setName("Space Grotesk SemiBold", 4, platform, encoding, language)
    names.setName("SpaceGrotesk-SemiBold", 6, platform, encoding, language)
    names.setName("This Font Software is licensed under the SIL Open Font License, Version 1.1.", 13,
                  platform, encoding, language)
font["OS/2"].usWeightClass = 600
font["OS/2"].fsSelection = (font["OS/2"].fsSelection & ~0b1100001) | 0b1000000
font["head"].macStyle = 0
if "STAT" in font:
    del font["STAT"]
target = root / "assets/installer-space-grotesk-semibold.ttf"
font.save(target)
print(f"{target.relative_to(root)} {target.stat().st_size} bytes")
