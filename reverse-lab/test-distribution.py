"""Run after build-offline.py. Exercise histograms on a real model and exact boundary cases."""
import csv
import json
import math
import os
import statistics
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

DEMO = Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=step'


def download(page, selector):
    with page.expect_download() as result:
        page.click(selector)
    return result.value.path().read_bytes()


def verify(page, data, trial, bins):
    rows = list(csv.DictReader(download(page, '#dsDownload').decode().splitlines()))
    assert len(rows) == 2 * (bins + 1)
    shares = []
    limit = data['source_to_reference']['threshold_mm']
    for direction, key in [('source_to_reference', 'source_samples'),
                           ('reference_to_source', 'reference_samples')]:
        values = sorted(pt[3] for pt in data[key])
        n = len(values)
        within = sum(v <= trial for v in values)
        shares.append(within / n)
        hist = [r for r in rows if r['direction'] == direction]
        assert len(hist) == bins + 1
        for i, row in enumerate(hist):
            lo = limit * (2 * i / bins)
            hi = limit * (2 * (i + 1) / bins) if i < bins else math.inf
            count = sum((not i or v > lo) and v <= hi for v in values)
            assert int(row['count']) == count
            assert int(row['cumulative_count']) == sum(v <= hi for v in values)
            assert int(row['total_count']) == n
            assert float(row['fraction']) == count / n
            assert float(row['bin_lower_mm']) == lo
            assert float(row['bin_upper_mm'] or 'inf') == hi
            assert int(row['lower_inclusive']) == (i == 0)
            assert int(row['upper_inclusive']) == (i < bins)
            assert float(row['median_mm']) == statistics.median(values)
            assert float(row['p95_mm']) == values[math.ceil(0.95 * n) - 1]
            assert float(row['max_mm']) == max(values)
            assert float(row['report_threshold_mm']) == limit
            assert float(row['trial_threshold_mm']) == trial
            assert int(row['trial_within_count']) == within
            assert float(row['trial_within_fraction']) == within / n
    score = statistics.harmonic_mean(shares)
    assert all(math.isclose(float(r['trial_f_measure']), score) for r in rows)
    texts = page.locator('#dsReadout strong').all_text_contents()
    assert len(texts) == 3
    for actual, expected in zip(texts, shares + [score]):
        assert abs(float(actual.replace(',', '.').strip(' %')) - expected * 100) < .00501


def exercise(browser):
    page = browser.new_page(viewport=dict(width=1366, height=800), offline=True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(DEMO)
    panel = page.locator('#distribution')
    expect(panel).to_be_visible(timeout=20000)
    original = download(page, '#download')
    data = json.loads(original)['surface_comparison']
    page.click('#distribution summary')
    verify(page, data, data['source_to_reference']['threshold_mm'], 16)
    page.select_option('#dsSize', '8')
    page.fill('#dsThreshold', '0,123')
    verify(page, data, .123, 8)
    for invalid in ('-1', '1e500', '1x', ''):
        page.fill('#dsThreshold', invalid)
        expect(page.locator('#dsDownload')).to_be_disabled()
        expect(page.locator('#dsError')).to_be_visible()
    page.click('#dsRestore')
    bars = page.locator('.ds-graph').first.locator('button')
    bars.first.click()
    expect(page.locator('.ds-bin[aria-pressed=true]')).to_have_count(2)
    page.keyboard.press('End')
    expect(bars.last).to_be_focused()
    expect(page.locator('#dsReadout strong').last).to_have_text('100 %')
    page.keyboard.press('ArrowLeft')
    verify(page, data, 2 * data['source_to_reference']['threshold_mm'], 8)
    assert download(page, '#download') == original
    boundary = dict(source_to_reference=dict(threshold_mm=1), reference_to_source=dict(threshold_mm=1),
                    source_samples=[[0, 0, 0, v] for v in [2, .5, 1, 1, 2.001, 1.5]],
                    reference_samples=[[0, 0, 0, v] for v in [1.01, .5, .99, 2]])
    page.evaluate('d => renderDistribution({surface_comparison:d})', boundary)
    assert not panel.evaluate('e => e.open')
    page.click('#distribution summary')
    verify(page, boundary, 1, 16)
    for width in (1024, 768, 390, 320):
        page.set_viewport_size(dict(width=width, height=800))
        assert panel.evaluate('e => e.scrollWidth <= e.clientWidth+1'), width
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1'), width
    page.fill('#dsThreshold', '0')
    verify(page, boundary, 0, 16)
    page.evaluate('() => renderDistribution(null)')
    expect(panel).to_be_hidden()
    expect(panel.locator('*')).to_have_count(0)
    assert not errors, errors
    page.context.close()
    print('PASS distribution, CSV, thresholds, keyboard, layout and unchanged report')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        try:
            exercise(browser)
        finally:
            browser.close()
