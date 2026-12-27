import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { env } from '../config/env.js';
import { connectDb, disconnectDb } from '../config/db.js';
import { Profile } from '../models/Profile.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';

/**
 * Extracts `Live Request Sent` records from the legacy data/profiles_log.md table.
 * Handles merged (`Z || `) and split multiline rows cleanly.
 */
export function parseLegacySentProfiles(content) {
  if (!content) return [];

  const normalized = content
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s*\|\s*\|\s+/g, '$1 |\n| ');

  const rows = [];
  let pendingRow = '';

  for (const rawLine of normalized.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (pendingRow) {
      pendingRow += ` ${trimmed}`;
      if (trimmed.endsWith('|')) {
        rows.push(pendingRow);
        pendingRow = '';
      }
      continue;
    }

    if (!trimmed.startsWith('|')) continue;
    if (/^\|\s*Name\s*\|/i.test(trimmed)) continue;
    if (/^\|\s*---/.test(trimmed)) continue;

    if (trimmed.endsWith('|')) {
      rows.push(trimmed);
    } else {
      pendingRow = trimmed;
    }
  }
  if (pendingRow) rows.push(pendingRow);

  const byUrl = new Map();

  for (const row of rows) {
    const cols = row
      .split(/(?<!\\)\|/)
      .slice(1, -1)
      .map((c) => c.trim());
    if (cols.length < 6) continue;

    const [nameRaw, headlineRaw, locationRaw, profileCell, status, timestampRaw] = cols;
    if (!/^Live Request Sent$/i.test(status)) continue;

    const linkMatch = profileCell.match(/\[Profile\]\((https:\/\/[^\s)]+)\)/);
    if (!linkMatch) continue;

    const profileUrl = normalizeLinkedInUrl(linkMatch[1]);
    if (!profileUrl) continue;

    const parsedDate = Date.parse(timestampRaw);
    // An unknown date stays empty: today's date would count an old invite toward the 24-hour total.
    const sentAt = Number.isFinite(parsedDate) ? new Date(parsedDate) : null;
    const unescape = (s) => s.replace(/\\\|/g, '|').trim();

    if (!byUrl.has(profileUrl)) {
      byUrl.set(profileUrl, {
        profileUrl,
        name: unescape(nameRaw) || 'Unknown',
        headline: unescape(headlineRaw),
        company: '',
        location: locationRaw === 'N/A' ? '' : unescape(locationRaw),
        status: 'sent',
        skipNote: '',
        sentAt,
        acceptedAt: null,
        errorReason: null,
      });
    }
  }

  return [...byUrl.values()];
}

async function runCli() {
  const dryRun = process.argv.includes('--dry-run');
  const filePath = env.legacyLogPath;

  if (!fs.existsSync(filePath)) {
    console.error(`Legacy log file not found: ${filePath}`);
    process.exitCode = 1;
    return;
  }

  const content = fs.readFileSync(filePath, 'utf8');
  const records = parseLegacySentProfiles(content);
  console.log(`Parsed ${records.length} unique "Live Request Sent" profiles from ${path.basename(filePath)}.`);

  if (dryRun) {
    console.log('Dry run enabled — no database writes performed.');
    return;
  }

  const connected = await connectDb();
  if (!connected) {
    console.error('Cannot import without an active MongoDB Atlas connection. Add MONGODB_URI to .env first.');
    process.exitCode = 1;
    return;
  }

  let inserted = 0;
  let alreadyPresent = 0;

  try {
    for (const record of records) {
      const res = await Profile.updateOne(
        { profileUrl: record.profileUrl },
        { $setOnInsert: record },
        { upsert: true }
      );
      if (res.upsertedCount > 0) inserted++;
      else alreadyPresent++;
    }
    console.log(`Migration complete: ${inserted} inserted, ${alreadyPresent} already in MongoDB Atlas.`);
  } finally {
    await disconnectDb();
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  runCli().catch((err) => {
    console.error(`Migration failed: ${err.message}`);
    process.exitCode = 1;
  });
}
