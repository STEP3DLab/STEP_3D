import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
for (const root of ['../../trifoti/', '../../trifoti/warm/']) {
  test(`${root} header links have named native focus destinations with no new Tab stops`, () => {
    const page = read(root + 'index.html');
    const nav = page.match(/<nav id="navigation"[^>]*>(.*?)<\/nav>/s)[1];
    const routes = [...nav.matchAll(/href="#([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(routes, ['projects','directions','process','studio','journal']);
    for (const id of routes) {
      const sectionStart = page.match(new RegExp(`<section\\b[^>]*\\bid="${id}"[^>]*>`));
      assert.notEqual(sectionStart, null, id);
      const headingId = sectionStart[0].match(/aria-labelledby="([^"]+)"/)?.[1];
      assert.ok(headingId, id);
      assert.match(sectionStart[0], /\btabindex="-1"/);
      const start = sectionStart.index + sectionStart[0].length;
      const inside = page.slice(start, page.indexOf('</section>', start));
      assert.match(inside, new RegExp(`<h2\\b[^>]*\\bid="${headingId}"`));
      assert.equal(page.match(new RegExp(`\\sid="${headingId}"`, 'g'))?.length, 1);
    }
  });
}
