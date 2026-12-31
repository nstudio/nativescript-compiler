#!/usr/bin/env node
// Generates Markdown release notes / changelog for a GitHub Release and optionally updates CHANGELOG.md.
// Usage:
//   node scripts/generate-changelog.mjs --version <ver> [--core-version <coreVer>] [--core-ref <ref>]
//     [--dist-tag <tag>] [--prev-tag <tag>] [--date YYYY-MM-DD]
//     [--published pkg1,pkg2] [--skipped pkg3] [--out release-notes.md]
//     [--changelog [CHANGELOG.md]] [--force]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const hasFlag = (flag) => args.includes(flag);
const opt = (flag, fallback = '') => {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};

const version = opt('--version');
const coreVersion = opt('--core-version');
const coreRef = opt('--core-ref');
const distTag = opt('--dist-tag', 'latest');
const outFile = opt('--out');
const explicitPrevTag = opt('--prev-tag');
const releaseDate = opt('--date', new Date().toISOString().slice(0, 10));
const changelogPath = hasFlag('--changelog') ? opt('--changelog', 'CHANGELOG.md') : '';
const force = hasFlag('--force');
const published = opt('--published')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const skipped = opt('--skipped')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

if (!version) {
  console.error('Missing --version');
  process.exit(2);
}

const git = (...gitArgs) => {
  try {
    return execFileSync('git', gitArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};

const currentTag = `v${version}`;
const isStable = !version.includes('-');
const allTags = git('tag', '--list', 'v*', '--sort=-v:refname')
  .split('\n')
  .map((t) => t.trim())
  .filter((t) => t && t !== currentTag);
// For a stable release (e.g. 9.2.1 / 9.3.0), prefer the previous stable tag across prerelease tag boundaries when available.
const prevTag = explicitPrevTag || (isStable ? allTags.find((t) => !t.includes('-')) ?? allTags[0] : allTags[0]) || '';
const range = prevTag ? `${prevTag}..HEAD` : 'HEAD';

const rawLog = git('log', range, '--no-merges', '--format=%H%x1f%h%x1f%s');
const commits = rawLog
  ? rawLog
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, short, subject] = line.split('\x1f');
        return { sha, short, subject };
      })
  : [];

const groups = {
  feat: { title: 'Features', items: [] },
  fix: { title: 'Bug Fixes', items: [] },
  perf: { title: 'Performance', items: [] },
  refactor: { title: 'Refactoring', items: [] },
  docs: { title: 'Documentation', items: [] },
  other: { title: 'Maintenance & CI', items: [] },
};

for (const c of commits) {
  const m = /^(feat|fix|perf|refactor|docs|ci|chore|build|test)(?:\(([^)]+)\))?(!)?:\s*(.+)$/.exec(c.subject);
  const entry = m
    ? `- ${m[2] ? `**${m[2]}:** ` : ''}${m[4]} (\`${c.short}\`)`
    : `- ${c.subject} (\`${c.short}\`)`;
  const kind = m?.[1];
  if (kind && kind in groups) groups[kind].items.push(entry);
  else groups.other.items.push(entry);
}

const buildChangeLines = () => {
  const out = [];
  let wroteAny = false;
  for (const g of Object.values(groups)) {
    if (!g.items.length) continue;
    wroteAny = true;
    out.push(`#### ${g.title}`);
    out.push('');
    out.push(...g.items);
    out.push('');
  }
  if (!wroteAny) {
    out.push('- Maintenance release.');
    out.push('');
  }
  return out;
};

const lines = [];
lines.push(`## ${currentTag}`);
lines.push('');
if (coreVersion) {
  lines.push(`Built with kits generated from \`@nativescript/core@${coreVersion}\`${coreRef ? ` (\`${coreRef}\`)` : ''}.`);
  lines.push('');
}

if (published.length) {
  lines.push('### Published Packages');
  lines.push('');
  lines.push('| Package | Version | Dist-Tag |');
  lines.push('| --- | --- | --- |');
  for (const pkg of published) {
    lines.push(`| [\`${pkg}\`](https://www.npmjs.com/package/${pkg}/v/${version}) | \`${version}\` | \`${distTag}\` |`);
  }
  lines.push('');
  if (published.includes('@nstudio/nativescript-compiler')) {
    lines.push('```sh');
    lines.push(`ns extension install @nstudio/nativescript-compiler@${version}`);
    lines.push('```');
    lines.push('');
  }
}

if (skipped.length) {
  lines.push('### Skipped Packages');
  lines.push('');
  for (const entry of skipped) lines.push(`- ${entry}`);
  lines.push('');
}

lines.push('### Changes');
lines.push('');
lines.push(...buildChangeLines());

if (prevTag) {
  lines.push(`**Full Changelog:** https://github.com/nstudio/nativescript-compiler/compare/${prevTag}...${currentTag}`);
  lines.push('');
}

const markdown = lines.join('\n');
if (outFile) {
  writeFileSync(outFile, markdown);
} else if (!changelogPath) {
  process.stdout.write(markdown);
}

if (changelogPath) {
  const header = `## [${version}] - ${releaseDate}`;
  const sectionLines = [header, ''];
  if (coreVersion) {
    sectionLines.push(`Built with \`NativeScriptKit\` generated from \`@nativescript/core@${coreVersion}\`.`);
    sectionLines.push('');
  }
  sectionLines.push(...buildChangeLines());
  const section = sectionLines.join('\n').trimEnd() + '\n';
  const linkUrl = prevTag
    ? `https://github.com/nstudio/nativescript-compiler/compare/${prevTag}...${currentTag}`
    : `https://github.com/nstudio/nativescript-compiler/releases/tag/${currentTag}`;
  const linkLine = `[${version}]: ${linkUrl}`;

  if (!existsSync(changelogPath)) {
    const initial = [
      '# Changelog',
      '',
      'All notable changes to `@nstudio/nativescript-compiler` and its framework adapters will be documented in this file.',
      '',
      'The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).',
      '',
      section,
      linkLine,
      '',
    ].join('\n');
    writeFileSync(changelogPath, initial);
  } else {
    let existing = readFileSync(changelogPath, 'utf8');
    const escapedVer = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const alreadyPresent = new RegExp(`^## \\[${escapedVer}\\]`, 'm').test(existing);
    if (alreadyPresent && !force) {
      console.error(`CHANGELOG already contains section for ${version} (pass --force to replace).`);
      process.exit(1);
    }
    if (alreadyPresent && force) {
      existing = existing.replace(new RegExp(`^## \\[${escapedVer}\\][\\s\\S]*?(?=^## \\[|^\\[[^\\]]+\\]:\\s*https?:|(?![\\s\\S]))`, 'm'), '');
      existing = existing.replace(new RegExp(`^\\[${escapedVer}\\]:.*\\n?`, 'm'), '');
    }
    const firstSectionIdx = existing.search(/^## \[/m);
    if (firstSectionIdx >= 0) {
      existing = existing.slice(0, firstSectionIdx) + section + '\n' + existing.slice(firstSectionIdx);
    } else {
      existing = existing.trimEnd() + '\n\n' + section;
    }
    const firstRefIdx = existing.search(/^\[[^\]]+\]:\s*https?:/m);
    if (firstRefIdx >= 0) {
      existing = existing.slice(0, firstRefIdx) + linkLine + '\n' + existing.slice(firstRefIdx);
    } else {
      existing = existing.trimEnd() + '\n\n' + linkLine + '\n';
    }
    writeFileSync(changelogPath, existing);
  }
}
