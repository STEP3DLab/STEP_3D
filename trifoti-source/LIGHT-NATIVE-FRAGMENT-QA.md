# Direct light-gallery links when the script is unavailable

Each existing shared frame fragment now points to the corresponding native
caption and original-file link. The browser opens its enclosing disclosure and
scrolls to the caption. This is the native HTML fragment behavior, with no
redirect, media prefetch, new script, or change to the original links.
The interactive view continues to display the requested frame's caption.
Existing direct case links and ordinary disclosure behavior are unchanged.

In local Chromium at 320, 390 and 1440 CSS px, for three routes across both
themes (including the bear video and a later RED7 photo), the baseline opened
at the top with no matching target when JavaScript was disabled. The candidate
showed the exact caption with JavaScript disabled or with the gallery module
blocked, and showed the same caption in the enhanced view. Opening these
routes did not request the images or video. Other engines were not tested.
