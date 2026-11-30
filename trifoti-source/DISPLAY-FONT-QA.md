# Home-page Unbounded: common-script transfer

The home stylesheets now use a derivative of the already bundled variable
Unbounded for 476 common characters (Cyrillic, Latin-1, combining marks and
punctuation). A separate, non-overlapping range retains the original full
font for the other 662 characters. Both continue to use swap and the same
200–900 weight range; all original outlines, weights and font downloads
remain available in their existing files. The derivative uses the internal
name Trifoti Display, preserves the copyright and SIL OFL notices, and is
distributed with assets/fonts/Unbounded-OFL.txt. Other resource-specific
stylesheets and the earlier headline subset are untouched.

Local Chromium at 320, 390, 768 and 1440 CSS pixels, both homepages:
all 49 red and 60 blue visible heading/section text positions and wrapping
rectangles matched before and after. The reference and subset produced
pixel-identical canvas samples on 7 strings at each of 4 weights, including
mixed Russian/Latin, diacritics and punctuation. A Latin Extended character
outside the subset used the full font. In a cold first-view test, each
home page requested 108,904 bytes of Unbounded instead of 260,104; stylesheet
growth in the same measurement was 1.6 KB. Other browsers, running time and
physical devices were not measured.

Reproduce the assets and CSS with scripts/build-display-font.py (fontTools
and Node's built-in Brotli). No dependency was added to the website.
