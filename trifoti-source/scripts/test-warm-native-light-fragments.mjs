import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

for (const [theme, path] of [['red','../../trifoti/'],['blue','../../trifoti/warm/']]) {
  test(`${theme} light gallery has an exact native fallback link for each shared frame`, async () => {
    const { projects } = await import(path + 'project-data.js');
    const { mediaId } = await import(path + 'exploration-data.js');
    const html = readFileSync(new URL(path + 'light.html',import.meta.url),'utf8');
    const targets = [...html.matchAll(/<li id="(project\/[^"]+)"><a href="([^"]+)"/g)];
    const expected = Object.entries(projects).flatMap(([key, project]) =>
      project.media.map(frame => ({ id:`project/${key}/media/${mediaId(frame)}`, file:frame.src.split('/').at(-1) }))
    );
    assert.equal(targets.length,expected.length);
    assert.equal(new Set(targets.map(item => item[1])).size,expected.length);
    for (const {id,file} of expected) {
      const match = targets.find(item => item[1] === id);
      assert.ok(match, id);
      assert.equal(new URL(match[2]).pathname.split('/').at(-1),file);
    }
  });
}
