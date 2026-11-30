# Blue homepage can use existing case previews

The existing ten cover slots for six assets now declare the approved full-frame
WebP derivatives. Originals remain the fallbacks and still open in the gallery
and case pages. Attributes other than srcset/sizes, case links, layout, print
catalogue, and original photographs were not changed. No new image was made.

Cold local Chromium at 390 CSS px / DPR 1 fetched 53,492 bytes instead of 125,058
for the initially visible award cover. After opening and scrolling the full
project list, this set of six assets transferred 299,500 instead of 862,382
bytes. DPR 2 at 390 px transferred 748,177 instead of 1,091,048 for this set;
larger screens or higher density use larger available files. Verified identical
image box sizes, original URL targets and no failed requests at 320, 390 and
1440 CSS px. This is a measurement of the specified cover files, not of total
page bytes, time to load, or a physical phone.
