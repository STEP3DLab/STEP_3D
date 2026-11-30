# Blue presentation recovery and keyboard continuity

If the blue presentation module did not arrive, visitors with JavaScript
enabled had no working direct links to the selected work; those links were
inside noscript. A route change could also drop keyboard focus when replacing
the video or when the next button became disabled on a single-frame case.

The blue edition now uses the tested presentation state logic from the main
site while retaining its own artwork, styling and catalogue. The initial
plain links cover all ten blue cases including RED7 and remain until the
interactive view initializes. On route changes focus moves to the new frame
only if the previous focused control disappears; leaving an active show for
an empty selection returns focus to the exit link. Nothing auto-plays.

Local Chromium at 320, 390 and 1440 CSS px reproduced both focus failures
and the missing links on the previous version. The revised version preserves
focus in the two transitions (bear video to RED7; five frames to one), moves
focus to the exit on an invalid route, and opens the RED7 case when the module
is deliberately blocked. No other browser, physical phone or screen reader
was tested.

A controlled photo-load failure at 390 px succeeded on explicit retry.
The ten direct links were also visible in a 320 px JavaScript-disabled page.
The full suite passed 1189 tests.
