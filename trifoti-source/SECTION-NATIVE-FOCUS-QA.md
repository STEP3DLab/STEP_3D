# Focus after following the homepage navigation
2026-11-30; baseline 72499574c4a50ba7c8565751f0a94c32b6e89852.

With the keyboard, activating any of the five existing section links scrolled
correctly, but focus fell back to BODY. Their existing section targets now
accept native fragment focus (tabindex="-1") and use the visible heading for
their accessible name. The address, history, tab order and menu behavior are
unchanged; no new script or CSS. The five destinations work without JavaScript.
The other links and headings, project copy, media and attribution are unchanged.

Local native Chromium checked both homepages at 320, 390 and 1440 CSS pixels
with JavaScript enabled and disabled (60 link activations). Enter focuses the
matching named region, leaves the fragment intact and closes the enhanced
mobile menu; Tab proceeds to a control inside the chosen section. Where the
enhanced header is active, the section starts below it. No screen reader or
physical phone was tested. The static suite passed 1183 tests.
