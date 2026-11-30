# Clipboard fallback preserves the visitor's place

On the blue portfolio gallery a delayed clipboard refusal used to focus and
select the manual address even after the visitor moved to another control.
An old clipboard request could also surface again after leaving and returning
to its frame, or overwrite the success indicator of a newer copy request.

A copy request owns the feedback only while it is the latest attempt in the
current view. A refusal still exposes the address; it selects it only while
the visitor is on the copy button. No changes to routes, photographs, credits,
gallery keyboard shortcuts, or the briefing form.

Chromium, 320, 390 and 1440 CSS px: controlled delayed refusals while focus
moves, frame round trips, overlapping same-frame requests in reverse order,
and refusal while focus remains on the copy action. Ordinary caret movement
stays available in the manual field. This tests UI behavior, not physical
phones, other browsers, or the order of platform clipboard writes.
