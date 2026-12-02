import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WORK_START = "<!-- SYNC:WORK:START -->";
const WORK_END = "<!-- SYNC:WORK:END -->";
const WRITING_START = "<!-- SYNC:WRITING:START -->";
const WRITING_END = "<!-- SYNC:WRITING:END -->";

function escapeCell(value) {
  return String(value ?? "")
    .replaceAll("\r", " ")
    .replaceAll("\n", " ")
    .replaceAll("|", "\\|")
    .trim();
}

function normalizeUrl(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

function hostLabel(url) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "Site";
  }
}

function decodeXmlEntities(text) {
  return text
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function stripCdata(value) {
  const trimmed = value.trim();
  if (trimmed.startsWith("<![CDATA[") && trimmed.endsWith("]]>")) {
    return trimmed.slice(9, -3).trim();
  }
  return decodeXmlEntities(trimmed);
}

function formatYearMonth(dateString) {
  const parsed = new Date(dateString);
  if (Number.isNaN(parsed.getTime())) return "";
  const year = parsed.getUTCFullYear();
  const month = String(parsed.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export function parseReposResponse(raw, fallbackOwner) {
  if (!Array.isArray(raw)) {
    throw new Error("GitHub API response for repositories must be an array");
  }
  return raw.map((item) => {
    if (!item || typeof item !== "object" || typeof item.name !== "string") {
      throw new Error("Invalid repository entry in GitHub API response");
    }
    const owner =
      item.owner && typeof item.owner === "object" && typeof item.owner.login === "string"
        ? item.owner.login
        : fallbackOwner;
    return {
      owner,
      name: item.name,
      htmlUrl: typeof item.html_url === "string" ? item.html_url : "",
      description: typeof item.description === "string" ? item.description : "",
      homepage: typeof item.homepage === "string" ? item.homepage : "",
      language: typeof item.language === "string" ? item.language : "",
      license:
        item.license && typeof item.license === "object" && typeof item.license.spdx_id === "string"
          ? item.license.spdx_id
          : "",
      stars: typeof item.stargazers_count === "number" ? item.stargazers_count : 0,
      isPrivate: Boolean(item.private),
      isArchived: Boolean(item.archived),
      isFork: Boolean(item.fork),
      pushedAt: typeof item.pushed_at === "string" ? item.pushed_at : "",
    };
  });
}

export function parseRssItems(xml, limit = 5) {
  const items = [];
  const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);
  for (const match of itemMatches) {
    const body = match[1];
    const titleMatch = body.match(/<title>([\s\S]*?)<\/title>/);
    const linkMatch = body.match(/<link>([\s\S]*?)<\/link>/);
    const dateMatch = body.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
    if (!titleMatch || !linkMatch) continue;
    items.push({
      title: stripCdata(titleMatch[1]),
      link: stripCdata(linkMatch[1]),
      date: dateMatch ? formatYearMonth(stripCdata(dateMatch[1])) : "",
    });
    if (items.length >= limit) break;
  }
  return items;
}

export function selectActiveWork(orgRepos, userRepos, config) {
  const excludedOrg = new Set((config.excludeOrgRepos ?? []).map((n) => n.toLowerCase()));
  const featuredUser = new Set((config.featuredUserRepos ?? []).map((n) => n.toLowerCase()));
  const orderIndex = new Map((config.featuredOrder ?? []).map((n, i) => [n.toLowerCase(), i]));

  const byKey = new Map();

  for (const repo of userRepos) {
    const key = repo.name.toLowerCase();
    if (repo.isPrivate || repo.isArchived || repo.isFork) continue;
    if (!featuredUser.has(key)) continue;
    byKey.set(key, repo);
  }

  for (const repo of orgRepos) {
    const key = repo.name.toLowerCase();
    if (repo.isPrivate || repo.isArchived || repo.isFork) continue;
    if (excludedOrg.has(key)) continue;
    byKey.set(key, repo);
  }

  return [...byKey.values()]
    .map((repo) => {
      const override = config.overrides?.[repo.name] ?? {};
      return {
        ...repo,
        description: override.description || repo.description.trim() || "",
        homepage: normalizeUrl(repo.homepage || override.homepage || ""),
      };
    })
    .sort((a, b) => {
      const aRank = orderIndex.has(a.name.toLowerCase()) ? orderIndex.get(a.name.toLowerCase()) : Number.MAX_SAFE_INTEGER;
      const bRank = orderIndex.has(b.name.toLowerCase()) ? orderIndex.get(b.name.toLowerCase()) : Number.MAX_SAFE_INTEGER;
      if (aRank !== bRank) return aRank - bRank;
      if (b.stars !== a.stars) return b.stars - a.stars;
      return b.pushedAt.localeCompare(a.pushedAt) || a.name.localeCompare(b.name);
    });
}

export function selectSideProjects(userRepos, config) {
  const byName = new Map(
    userRepos
      .filter((r) => !r.isPrivate && !r.isArchived)
      .map((r) => [r.name.toLowerCase(), r]),
  );

  return (config.sideProjects ?? []).map((item) => {
    const repo = byName.get(item.repoName.toLowerCase());
    return {
      title: item.title,
      repoName: item.repoName,
      htmlUrl: repo?.htmlUrl || `https://github.com/${config.user}/${item.repoName}`,
      homepage: normalizeUrl(repo?.homepage || item.homepage || ""),
      description: item.description || repo?.description || "",
      language: repo?.language || "TypeScript",
    };
  });
}

function renderStack(language, license) {
  const tags = [];
  if (language) tags.push(`\`${escapeCell(language)}\``);
  if (license && license !== "NOASSERTION") tags.push(`\`${escapeCell(license)}\``);
  return tags.join(" ") || "—";
}

export function renderWorkBlock(orgRepos, userRepos, config) {
  const active = selectActiveWork(orgRepos, userRepos, config);
  const sideProjects = selectSideProjects(userRepos, config);

  const lines = [];
  lines.push("### Building");
  lines.push("");
  lines.push("| Project | Description | Stack | Links |");
  lines.push("| :--- | :--- | :--- | :--- |");

  for (const repo of active) {
    const display = repo.owner === config.org ? `${repo.owner}/${repo.name}` : repo.name;
    const nameCell = `[**${escapeCell(display)}**](${repo.htmlUrl})`;
    const descCell = escapeCell(repo.description) || "—";
    const stackCell = renderStack(repo.language, repo.license);
    const linksCell = repo.homepage
      ? `[${escapeCell(hostLabel(repo.homepage))}](${repo.homepage})`
      : `[Source](${repo.htmlUrl})`;
    lines.push(`| ${nameCell} | ${descCell} | ${stackCell} | ${linksCell} |`);
  }

  if (sideProjects.length > 0) {
    lines.push("");
    lines.push("### Independent Data Projects");
    lines.push("");
    lines.push("Personal side projects built from UK public data, separate from Comonad.");
    lines.push("");
    lines.push("| Project | Description | Links |");
    lines.push("| :--- | :--- | :--- |");
    for (const item of sideProjects) {
      const nameCell = item.homepage
        ? `[**${escapeCell(item.title)}**](${item.homepage})`
        : `**${escapeCell(item.title)}**`;
      const descCell = escapeCell(item.description);
      const links = [];
      if (item.homepage) links.push(`[${escapeCell(hostLabel(item.homepage))}](${item.homepage})`);
      if (item.htmlUrl) links.push(`[Source](${item.htmlUrl})`);
      lines.push(`| ${nameCell} | ${descCell} | ${links.join(" · ")} |`);
    }
  }

  return lines.join("\n");
}

export function renderWritingBlock(posts) {
  const lines = [];
  lines.push("### Recent Writing");
  lines.push("");
  if (posts.length === 0) {
    lines.push("Read essays on AI engineering, software architecture, and book notes at [vahaah.com/writing](https://vahaah.com/writing/).");
    return lines.join("\n");
  }
  lines.push("| Date | Essay |");
  lines.push("| :--- | :--- |");
  for (const post of posts) {
    const dateCell = post.date ? `\`${escapeCell(post.date)}\`` : "—";
    lines.push(`| ${dateCell} | [${escapeCell(post.title)}](${post.link}) |`);
  }
  return lines.join("\n");
}

export function spliceBlock(readme, startMarker, endMarker, block) {
  const startIdx = readme.indexOf(startMarker);
  const endIdx = readme.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`README must contain ${startMarker} and ${endMarker} markers`);
  }
  const before = readme.slice(0, startIdx + startMarker.length);
  const after = readme.slice(endIdx);
  return `${before}\n\n${block}\n\n${after}`;
}

async function fetchJsonPages(baseUrl, token, fallbackOwner) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "vahaah-profile-sync",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const all = [];
  for (let page = 1; page <= 10; page++) {
    const sep = baseUrl.includes("?") ? "&" : "?";
    const url = `${baseUrl}${sep}per_page=100&page=${page}`;
    const res = await fetch(url, { headers });
    if (!res.ok) {
      throw new Error(`GitHub API returned ${res.status} for ${url}`);
    }
    const batch = parseReposResponse(await res.json(), fallbackOwner);
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

async function fetchRss(url, limit) {
  const res = await fetch(url, {
    headers: { "User-Agent": "vahaah-profile-sync" },
  });
  if (!res.ok) {
    throw new Error(`RSS feed returned ${res.status} for ${url}`);
  }
  return parseRssItems(await res.text(), limit);
}

async function main() {
  const checkOnly = process.argv.includes("--check");
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const config = JSON.parse(readFileSync(path.join(rootDir, "config.json"), "utf8"));
  const readmePath = path.join(rootDir, "README.md");
  const currentReadme = readFileSync(readmePath, "utf8");
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";

  const [orgRepos, userRepos, posts] = await Promise.all([
    fetchJsonPages(`https://api.github.com/orgs/${encodeURIComponent(config.org)}/repos?type=public`, token, config.org),
    fetchJsonPages(`https://api.github.com/users/${encodeURIComponent(config.user)}/repos?type=owner`, token, config.user),
    fetchRss(config.rssUrl, config.writingLimit ?? 5),
  ]);

  let nextReadme = spliceBlock(currentReadme, WORK_START, WORK_END, renderWorkBlock(orgRepos, userRepos, config));
  nextReadme = spliceBlock(nextReadme, WRITING_START, WRITING_END, renderWritingBlock(posts));

  if (nextReadme === currentReadme) {
    console.log("README.md is already up to date.");
    return;
  }

  if (checkOnly) {
    console.error("README.md is out of date. Run `npm run sync`.");
    process.exit(1);
  }

  writeFileSync(readmePath, nextReadme, "utf8");
  console.log(`Updated README.md with ${selectActiveWork(orgRepos, userRepos, config).length} active projects and ${posts.length} essays.`);
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  await main();
}
