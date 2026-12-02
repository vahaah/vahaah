import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  parseReposResponse,
  parseRssItems,
  renderWorkBlock,
  renderWritingBlock,
  selectActiveWork,
  spliceBlock,
} from "../scripts/sync-profile.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("prefers comonadhq copy and deduplicates when a user repository moves to the organisation", () => {
  const userRepos = parseReposResponse(
    [
      {
        name: "astack",
        owner: { login: "vahaah" },
        html_url: "https://github.com/vahaah/astack",
        description: "Old location",
        language: "TypeScript",
        license: { spdx_id: "MIT" },
        private: false,
        archived: false,
        fork: false,
        pushed_at: "2026-12-01T00:00:00Z",
      },
      {
        name: "private-app",
        owner: { login: "vahaah" },
        html_url: "https://github.com/vahaah/private-app",
        private: true,
        archived: false,
        fork: false,
        pushed_at: "2026-12-02T00:00:00Z",
      },
    ],
    "vahaah",
  );

  const orgRepos = parseReposResponse(
    [
      {
        name: "astack",
        owner: { login: "comonadhq" },
        html_url: "https://github.com/comonadhq/astack",
        description: "Moved to comonadhq",
        language: "TypeScript",
        license: { spdx_id: "MIT" },
        private: false,
        archived: false,
        fork: false,
        pushed_at: "2026-12-02T12:00:00Z",
      },
      {
        name: ".github",
        owner: { login: "comonadhq" },
        html_url: "https://github.com/comonadhq/.github",
        private: false,
        archived: false,
        fork: false,
        pushed_at: "2026-12-02T12:00:00Z",
      },
    ],
    "comonadhq",
  );

  const config = {
    user: "vahaah",
    org: "comonadhq",
    excludeOrgRepos: [".github"],
    featuredUserRepos: ["astack", "private-app"],
    featuredOrder: ["astack"],
    overrides: {},
    sideProjects: [],
  };

  const active = selectActiveWork(orgRepos, userRepos, config);
  assert.equal(active.length, 1);
  assert.equal(active[0].owner, "comonadhq");
  assert.equal(active[0].htmlUrl, "https://github.com/comonadhq/astack");

  const block = renderWorkBlock(orgRepos, userRepos, config);
  assert.match(block, /\[\*\*comonadhq\/astack\*\*\]\(https:\/\/github\.com\/comonadhq\/astack\)/);
  assert.doesNotMatch(block, /github\.com\/vahaah\/astack/);
  assert.doesNotMatch(block, /private-app/);
});

test("parses RSS items, decodes XML entities, and formats YYYY-MM dates", () => {
  const xml = `
    <rss><channel>
      <item>
        <title>You probably don&apos;t need another agent harness</title>
        <link>https://vahaah.com/dont-need-another-agent-harness/</link>
        <pubDate>Thu, 29 Oct 2026 00:00:00 GMT</pubDate>
      </item>
      <item>
        <title><![CDATA[Who is still in the loop?]]></title>
        <link>https://vahaah.com/from-prompts-to-an-autonomous-workforce/</link>
        <pubDate>Sat, 28 Nov 2026 00:00:00 GMT</pubDate>
      </item>
    </channel></rss>
  `;

  const items = parseRssItems(xml, 2);
  assert.deepEqual(items, [
    {
      title: "You probably don't need another agent harness",
      link: "https://vahaah.com/dont-need-another-agent-harness/",
      date: "2026-10",
    },
    {
      title: "Who is still in the loop?",
      link: "https://vahaah.com/from-prompts-to-an-autonomous-workforce/",
      date: "2026-11",
    },
  ]);

  const md = renderWritingBlock(items);
  assert.match(md, /\| `2026-10` \| \[You probably don't need another agent harness\]/);
});

test("splices synced markers cleanly", () => {
  const out = spliceBlock("A\n<!-- S -->\nold\n<!-- E -->\nB", "<!-- S -->", "<!-- E -->", "new");
  assert.equal(out, "A\n<!-- S -->\n\nnew\n\n<!-- E -->\nB");
});

test("committed README excludes private project names and restricted terms", () => {
  const readme = readFileSync(path.join(rootDir, "README.md"), "utf8").toLowerCase();
  for (const forbidden of ["correla", "teddington", "shocking.energy", "meulyn", "cadae"]) {
    assert.equal(readme.includes(forbidden), false, `Found forbidden token "${forbidden}" in README.md`);
  }
});
