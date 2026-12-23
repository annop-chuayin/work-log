import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { query, queryOne, withTransaction } from '../db/index.js';
import { env } from '../config/env.js';
import { decryptSecret } from '../utils/crypto.js';
import { sanitizeErrorMessage, sanitizeText } from '../utils/sanitize.js';
import { getCategoryByName, findOrCreateCategory } from './categoryService.js';
import { getRepositoryById, listRepositories } from './repoService.js';

const execFileAsync = promisify(execFile);

function runGit(args, { envExtra = {}, timeoutMs = 120000 } = {}) {
  return execFileAsync('git', args, {
    timeout: timeoutMs,
    maxBuffer: 15 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      ...envExtra,
    },
  });
}

function hasExplicitSshUser(repoUrl) {
  const u = String(repoUrl || '').trim();
  if (/^ssh:\/\/[^/@]+@/i.test(u)) return true;
  if (/^[^/:\s]+@[^/:\s]+:/.test(u)) return true;
  return false;
}

function buildSafeSshCommand({ username = null, allowPassword = false } = {}) {
  const parts = ['ssh', '-o', 'StrictHostKeyChecking=accept-new'];
  if (allowPassword) {
    parts.push('-o', 'BatchMode=no');
    parts.push('-o', 'NumberOfPasswordPrompts=1');
    parts.push('-o', 'PreferredAuthentications=password,keyboard-interactive,publickey');
  } else {
    parts.push('-o', 'BatchMode=yes');
  }
  const cleanUser = String(username || '').trim();
  if (cleanUser && /^[a-zA-Z0-9._@-]+$/.test(cleanUser)) {
    parts.push('-l', cleanUser);
  }
  return parts.join(' ');
}

async function withGitAuth(repo, fn) {
  let secret = null;
  let askPassPath = null;
  try {
    const envExtra = {};
    const authUsername = String(repo.auth_username || '').trim();

    if (repo.auth_type === 'token' && repo.encrypted_token) {
      secret = decryptSecret(repo.encrypted_token);
      const tmpName = `worklog-askpass-${crypto.randomBytes(8).toString('hex')}.sh`;
      askPassPath = path.join(os.tmpdir(), tmpName);
      // GIT_ASKPASS script reads username & token/password from env vars so secrets are never written to disk or CLI args
      const script = [
        '#!/bin/sh',
        'case "$1" in',
        '  *Username*|*username*) printf "%s\\n" "$WORKLOG_GIT_USERNAME" ;;',
        '  *) printf "%s\\n" "$WORKLOG_GIT_TOKEN" ;;',
        'esac',
        '',
      ].join('\n');
      fs.writeFileSync(askPassPath, script, { mode: 0o700 });
      envExtra.GIT_ASKPASS = askPassPath;
      envExtra.WORKLOG_GIT_USERNAME = authUsername || 'oauth2';
      envExtra.WORKLOG_GIT_TOKEN = secret;
    } else if (repo.auth_type === 'ssh') {
      const sshUserOpt = !hasExplicitSshUser(repo.repo_url) ? authUsername : null;
      if (repo.encrypted_token) {
        secret = decryptSecret(repo.encrypted_token);
        const tmpName = `worklog-ssh-askpass-${crypto.randomBytes(8).toString('hex')}.sh`;
        askPassPath = path.join(os.tmpdir(), tmpName);
        // SSH_ASKPASS + SSH_ASKPASS_REQUIRE=force lets OpenSSH 8.4+ authenticate with password non-interactively
        const script = [
          '#!/bin/sh',
          'printf "%s\\n" "$WORKLOG_GIT_TOKEN"',
          '',
        ].join('\n');
        fs.writeFileSync(askPassPath, script, { mode: 0o700 });
        envExtra.SSH_ASKPASS = askPassPath;
        envExtra.SSH_ASKPASS_REQUIRE = 'force';
        envExtra.DISPLAY = process.env.DISPLAY || ':0';
        envExtra.WORKLOG_GIT_TOKEN = secret;
        envExtra.GIT_SSH_COMMAND = buildSafeSshCommand({
          username: sshUserOpt,
          allowPassword: true,
        });
      } else {
        envExtra.GIT_SSH_COMMAND = buildSafeSshCommand({
          username: sshUserOpt,
          allowPassword: false,
        });
      }
    }

    return await fn(envExtra, secret ? [secret] : []);
  } finally {
    if (askPassPath && fs.existsSync(askPassPath)) {
      try {
        fs.unlinkSync(askPassPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

export async function testRepositoryConnection(userId, repoOrId) {
  const repo =
    typeof repoOrId === 'object'
      ? repoOrId
      : await getRepositoryById(userId, repoOrId, { includeSecret: true });
  if (!repo) {
    const err = new Error('Repository not found.');
    err.statusCode = 404;
    throw err;
  }

  return withGitAuth(repo, async (envExtra, secrets) => {
    try {
      const { stdout } = await runGit(
        ['ls-remote', '--heads', repo.repo_url, repo.branch],
        { envExtra, timeoutMs: 30000 }
      );
      const trimmed = stdout.trim();
      if (!trimmed) {
        return {
          ok: false,
          message: `Connected to remote, but branch "${repo.branch}" was not found.`,
        };
      }
      const [hash] = trimmed.split(/\s+/);
      return {
        ok: true,
        branch: repo.branch,
        head_hash: hash,
        message: `Connected successfully to branch "${repo.branch}".`,
      };
    } catch (err) {
      return {
        ok: false,
        message: sanitizeErrorMessage(err, secrets),
      };
    }
  });
}

function classifyCommitCategory(subject) {
  const s = String(subject || '').trim().toLowerCase();
  if (/^(fix|bugfix|hotfix)(\(.+\))?:/.test(s) || /\b(fix|bug|hotfix)\b/.test(s)) {
    return 'bugfix';
  }
  if (/^(ci|cd|build|chore|ops|infra|docker|deploy)(\(.+\))?:/.test(s)) {
    return 'infra';
  }
  if (/^(docs|doc)(\(.+\))?:/.test(s)) {
    return 'admin';
  }
  return 'feature';
}

function parseIsoDateTime(rawDate) {
  const dt = new Date(String(rawDate || '').trim());
  if (!Number.isNaN(dt.getTime())) {
    const pad = (n) => String(n).padStart(2, '0');
    return {
      workDate: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`,
      workTime: `${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`,
    };
  }
  const isoMatch = String(rawDate || '').trim().match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}:\d{2}))?/);
  return {
    workDate: isoMatch ? isoMatch[1] : String(rawDate || '').trim().slice(0, 10),
    workTime: isoMatch && isoMatch[2] ? isoMatch[2] : null,
  };
}

function parseGitLogOutput(raw) {
  if (!raw || !raw.trim()) return [];
  const records = raw.split('\x1e').filter((r) => r.trim().length > 0);
  const commits = [];

  for (const record of records) {
    const parts = record.split('\x1f');
    if (parts.length < 4) continue;
    const hash = parts[0].trim();
    const rawDate = parts[1].trim();
    const subject = parts[2].trim();
    const body = (parts[3] || '').trim();
    const stat = (parts[4] || '').trim();
    const { workDate, workTime } = parseIsoDateTime(rawDate);
    if (!hash || !workDate || !subject) continue;
    commits.push({ hash, workDate, workTime, subject, body, stat });
  }
  return commits;
}

// Per-repo mutex so concurrent triggers (auto-sync + user click) never collide on the same bare .git cache
const activeSyncByRepo = new Map();

async function getRemoteBranchHeadHash(repo, envExtra) {
  const { stdout } = await runGit(
    ['ls-remote', '--heads', repo.repo_url, repo.branch],
    { envExtra, timeoutMs: 30000 }
  );
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  const [hash] = trimmed.split(/\s+/);
  return hash && /^[0-9a-f]{40}$/i.test(hash) ? hash : null;
}

async function getLocalBranchHeadHash(cachePath, branch) {
  try {
    const { stdout } = await runGit(
      ['-C', cachePath, 'rev-parse', `refs/heads/${branch}`],
      { timeoutMs: 10000 }
    );
    const hash = stdout.trim();
    return /^[0-9a-f]{40}$/i.test(hash) ? hash : null;
  } catch {
    return null;
  }
}

export async function syncRepository(
  userId,
  repoId,
  { sinceDays = null, smartCheck = false } = {}
) {
  const uid = Number(userId);
  const repoKey = `${uid}:${Number(repoId)}`;
  if (activeSyncByRepo.has(repoKey)) {
    return activeSyncByRepo.get(repoKey);
  }

  const job = runSyncRepositoryInternal(uid, repoId, { sinceDays, smartCheck });
  activeSyncByRepo.set(repoKey, job);
  try {
    return await job;
  } finally {
    activeSyncByRepo.delete(repoKey);
  }
}

async function runSyncRepositoryInternal(uid, repoId, { sinceDays = null, smartCheck = false } = {}) {
  const repo = await getRepositoryById(uid, repoId, { includeSecret: true });
  if (!repo) {
    const err = new Error('Repository not found.');
    err.statusCode = 404;
    throw err;
  }

  const userCacheDir = path.join(env.gitCacheDir, `u-${uid}`);
  const cachePath = repo.local_cache_path || path.join(userCacheDir, `repo-${repo.id}.git`);

  return withGitAuth(repo, async (envExtra, secrets) => {
    let remoteHeadHash = null;

    // Fast path: when smartCheck is enabled and repo already has a cached bare clone + known hash,
    // check remote HEAD with a single lightweight `git ls-remote` before doing any fetch/log/sync_logs write.
    if (smartCheck && !sinceDays && repo.last_synced_hash && fs.existsSync(cachePath)) {
      try {
        remoteHeadHash = await getRemoteBranchHeadHash(repo, envExtra);
        if (remoteHeadHash && remoteHeadHash === repo.last_synced_hash) {
          const checkedAt = new Date().toISOString();
          await query(
            `UPDATE git_repositories
             SET last_synced_at = $1
             WHERE id = $2 AND user_id = $3`,
            [checkedAt, repo.id, uid]
          );
          return {
            status: 'unchanged',
            repository_id: repo.id,
            commits_scanned: 0,
            commits_fetched: 0,
            last_synced_hash: repo.last_synced_hash,
            last_synced_at: checkedAt,
          };
        }
      } catch {
        // Fall through to normal fetch path so real connectivity errors are logged properly
      }
    }

    const startedAt = new Date().toISOString();
    const logRow = await queryOne(
      `INSERT INTO sync_logs (user_id, repository_id, status, commits_fetched, started_at)
       VALUES ($1, $2, 'failed', 0, $3)
       RETURNING id`,
      [uid, repo.id, startedAt]
    );
    const syncLogId = logRow.id;

    try {
      const parentDir = path.dirname(cachePath);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }

      if (!fs.existsSync(cachePath)) {
        await runGit(['clone', '--bare', repo.repo_url, cachePath], { envExtra });
      } else {
        await runGit(
          [
            '-C',
            cachePath,
            'fetch',
            'origin',
            `+refs/heads/${repo.branch}:refs/heads/${repo.branch}`,
          ],
          { envExtra }
        );
      }

      const logArgs = [
        '-C',
        cachePath,
        'log',
        repo.branch,
        '--no-merges',
        '--stat',
        '--format=%x1e%H%x1f%cI%x1f%s%x1f%b%x1f',
      ];

      if (sinceDays && Number(sinceDays) > 0) {
        logArgs.push(`--since=${Number(sinceDays)}.days.ago`);
      } else if (repo.last_synced_at) {
        const overlapDate = new Date(new Date(repo.last_synced_at).getTime() - 86400000);
        logArgs.push(`--since=${overlapDate.toISOString()}`);
      }

      const emails = String(repo.author_emails || '')
        .split(',')
        .map((e) => e.trim())
        .filter(Boolean);
      for (const email of emails) {
        logArgs.push(`--author=${email}`);
      }

      const { stdout } = await runGit(logArgs, { envExtra });
      const commits = parseGitLogOutput(stdout);

      // Resolve categories once before transaction
      const categoryCache = new Map();
      for (const c of commits) {
        const catName = classifyCommitCategory(c.subject);
        if (!categoryCache.has(catName)) {
          const existing = await getCategoryByName(uid, catName);
          const resolved = existing || (await findOrCreateCategory(uid, catName)).category;
          categoryCache.set(catName, resolved.id);
        }
      }

      const insertedCount = await withTransaction(async (client) => {
        let count = 0;
        for (const c of commits) {
          const catName = classifyCommitCategory(c.subject);
          const catId = categoryCache.get(catName);
          const cleanTitle = sanitizeText(c.subject).slice(0, 255);
          const cleanSummary = c.body ? sanitizeText(c.body) : null;
          const cleanDetail = c.stat
            ? sanitizeText(`Commit ${c.hash.slice(0, 8)}\n${c.stat}`)
            : `Commit ${c.hash.slice(0, 8)}`;
          const sourceRef = `git:${repo.id}:${c.hash}`;

          const res = await client.query(
            `INSERT INTO work_items
               (user_id, project_id, work_date, work_time, source_type, source_ref, category_id, title, summary, technical_detail, status)
             VALUES ($1, $2, $3, $4, 'git', $5, $6, $7, $8, $9, 'done')
             ON CONFLICT (user_id, source_ref) DO NOTHING`,
            [uid, repo.project_id, c.workDate, c.workTime, sourceRef, catId, cleanTitle, cleanSummary, cleanDetail]
          );
          count += res.rowCount;
        }
        return count;
      });

      const finishedAt = new Date().toISOString();
      const branchHeadHash =
        remoteHeadHash || (await getLocalBranchHeadHash(cachePath, repo.branch));
      const latestHash = branchHeadHash || commits[0]?.hash || repo.last_synced_hash || null;

      await query(
        `UPDATE git_repositories
         SET local_cache_path = $1, last_synced_hash = $2, last_synced_at = $3
         WHERE id = $4 AND user_id = $5`,
        [cachePath, latestHash, finishedAt, repo.id, uid]
      );

      await query(
        `UPDATE sync_logs
         SET status = 'success', commits_fetched = $1, error_message = NULL, finished_at = $2
         WHERE id = $3 AND user_id = $4`,
        [insertedCount, finishedAt, syncLogId, uid]
      );

      return {
        status: 'success',
        repository_id: repo.id,
        commits_scanned: commits.length,
        commits_fetched: insertedCount,
        last_synced_hash: latestHash,
        last_synced_at: finishedAt,
      };
    } catch (err) {
      const finishedAt = new Date().toISOString();
      const safeError = sanitizeErrorMessage(err, secrets);
      await query(
        `UPDATE sync_logs
         SET status = 'failed', error_message = $1, finished_at = $2
         WHERE id = $3 AND user_id = $4`,
        [safeError, finishedAt, syncLogId, uid]
      );

      const wrapped = new Error(safeError);
      wrapped.statusCode = 502;
      throw wrapped;
    }
  });
}

// Per-user mutex so users don't block each other during Sync All
const activeSyncAllByUser = new Map();

function isRepositoryStale(repo, maxAgeMs) {
  if (!repo.last_synced_at) return true;
  const lastMs = Date.parse(repo.last_synced_at);
  if (!Number.isFinite(lastMs)) return true;
  return Date.now() - lastMs >= maxAgeMs;
}

export async function syncAllRepositories(
  userId,
  {
    sinceDays = null,
    staleOnly = false,
    maxAgeHours = 24,
    maxAgeMinutes = null,
    smartCheck = false,
  } = {}
) {
  const uid = Number(userId);
  if (activeSyncAllByUser.has(uid)) {
    return activeSyncAllByUser.get(uid);
  }

  const maxAgeMs =
    maxAgeMinutes !== null && Number.isFinite(Number(maxAgeMinutes)) && Number(maxAgeMinutes) > 0
      ? Number(maxAgeMinutes) * 60 * 1000
      : Number(maxAgeHours || 24) * 3600 * 1000;

  const job = (async () => {
    const activeRepos = (await listRepositories(uid)).filter((r) => r.is_active);
    const targets = staleOnly
      ? activeRepos.filter((r) => isRepositoryStale(r, maxAgeMs))
      : activeRepos;

    const results = [];
    let syncedCount = 0;
    let unchangedCount = 0;
    let failedCount = 0;
    let totalCommitsFetched = 0;

    for (const repo of targets) {
      try {
        const res = await syncRepository(uid, repo.id, { sinceDays, smartCheck });
        if (res.status === 'unchanged') {
          unchangedCount += 1;
          results.push({
            repository_id: repo.id,
            name: repo.name,
            status: 'unchanged',
            commits_fetched: 0,
            commits_scanned: 0,
          });
        } else {
          syncedCount += 1;
          totalCommitsFetched += res.commits_fetched || 0;
          results.push({
            repository_id: repo.id,
            name: repo.name,
            status: 'success',
            commits_fetched: res.commits_fetched,
            commits_scanned: res.commits_scanned,
          });
        }
      } catch (err) {
        failedCount += 1;
        results.push({
          repository_id: repo.id,
          name: repo.name,
          status: 'failed',
          error: err instanceof Error ? err.message : 'Sync failed',
        });
      }
    }

    return {
      total_active: activeRepos.length,
      targeted_count: targets.length,
      synced_count: syncedCount,
      unchanged_count: unchangedCount,
      skipped_count: activeRepos.length - targets.length,
      failed_count: failedCount,
      total_commits_fetched: totalCommitsFetched,
      results,
    };
  })();

  activeSyncAllByUser.set(uid, job);
  try {
    return await job;
  } finally {
    activeSyncAllByUser.delete(uid);
  }
}
