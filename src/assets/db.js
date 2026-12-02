/**
 * @file src/assets/db.js
 * @module assets/db
 * @purpose The index of the library of assets: what is in it, how it is tagged, and how it is
 *          found.
 *
 *   The index is a SQLite file (`~/.ai-assets/assets.db`), the same way the registry of the
 *   components and the memory of the monolith are SQLite files: no dependency, one file, and
 *   the search is a query.
 *
 *   Four tables carry the library:
 *
 *   - `assets` — one row per asset: the name, the kind, the store (`blob` for a file that
 *     belongs to the library, `external` for a file that belongs to somebody else), the hash
 *     of the bytes, the size, the frame, the collection, the tags and the description;
 *   - `collections` — the groups the assets are sorted into;
 *   - `tags` — every tag that is in use, with the number of the assets that carry it;
 *   - `assets_fts` — the full-text index over the name, the keywords, the tags and the
 *     description.
 *
 *   The soft delete is a column, not a row: a deleted asset stays in the index with
 *   `deleted = 1`, and its file stays where it is. A name of a deleted asset is free again
 *   for a new one, and the old row is still there to be looked at.
 *
 * @depends node:path, node:fs, node:sqlite
 * @usedBy u2ai-measurer/agent/tools, u2ai-measurer/commands/assets
 * @exports ASSETS_SCHEMA_VERSION, openAssetsDb, ftsQuery, tagsToText
 * @ai.tags assets, sqlite, index
 * @ai.hint io
 */

import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/** The version of the layout of the index. */
export const ASSETS_SCHEMA_VERSION = 1;

const now = () => new Date().toISOString();

/**
 * The tags of an asset as one text: the form the full-text index reads them in.
 * @param {unknown} tags
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function tagsToText(tags) {
    return (Array.isArray(tags) ? tags : String(tags ?? '').split(','))
        .map((tag) => String(tag).trim().toLowerCase())
        .filter(Boolean)
        .join(',');
}

/**
 * The query of the full-text index: every word becomes a quoted prefix token joined with OR.
 *
 * A word is cut by one and by two letters, and every cut that is left is a token: the index
 * matches a token that **begins** with the token of the query, so a cut finds the base form.
 * "знаки" gives "знак" and "знак" is the tag; "логотип" gives "логоти" and "логот".
 *
 * The cut is only made for a word of five letters and more, and the cut keeps four letters
 * at least: a short word is left whole, or the query would match too much — "logo" cut to
 * "log" would find every "logotype".
 *
 * @param {string} text
 * @returns {string} the query, or an empty string when there is nothing to look for
 * @exports
 * @ai.hint pure
 */
export function ftsQuery(text) {
    const words = String(text ?? '').toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? [];
    const tokens = new Set();
    for (const word of words) {
        tokens.add(word);
        if (word.length < 5) continue;
        for (const cut of [1, 2]) {
            const stem = word.slice(0, word.length - cut);
            if (stem.length >= 4) tokens.add(stem);
        }
    }
    return [...tokens].slice(0, 24).map((word) => `"${word.replaceAll('"', '')}"*`).join(' OR ');
}

/**
 * Open the index of the library.
 *
 * `file` may be `:memory:` for the tests; `dir` is the home of the library, and the paths of
 * the blobs of the library are relative to it.
 * @param {{ file: string, dir: string }} options
 * @returns {object} the index
 * @exports
 * @ai.hint io
 */
export function openAssetsDb({ file, dir }) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
    if (dir !== ':memory:') mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
    db.exec(`
    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'image',
      store TEXT NOT NULL DEFAULT 'blob', sha256 TEXT NOT NULL DEFAULT '',
      bytes INTEGER NOT NULL DEFAULT 0, format TEXT NOT NULL DEFAULT '',
      width INTEGER, height INTEGER,
      collection TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
      keywords TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '',
      path TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
      deleted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS collections (
      name TEXT PRIMARY KEY, description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tags (
      name TEXT PRIMARY KEY, uses INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS assets_kind ON assets(kind);
    CREATE INDEX IF NOT EXISTS assets_sha ON assets(sha256);
    CREATE UNIQUE INDEX IF NOT EXISTS assets_live_name ON assets(kind, name) WHERE deleted = 0;
  `);
    let fts = true;
    try {
        db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS assets_fts USING fts5(name, keywords, tags, description, content='assets', content_rowid='id', tokenize='unicode61');
    CREATE TRIGGER IF NOT EXISTS assets_ai AFTER INSERT ON assets BEGIN
      INSERT INTO assets_fts(rowid, name, keywords, tags, description) VALUES (new.id, new.name, new.keywords, new.tags, new.description);
    END;
    CREATE TRIGGER IF NOT EXISTS assets_ad AFTER DELETE ON assets BEGIN
      INSERT INTO assets_fts(assets_fts, rowid, name, keywords, tags, description) VALUES ('delete', old.id, old.name, old.keywords, old.tags, old.description);
    END;
    CREATE TRIGGER IF NOT EXISTS assets_au AFTER UPDATE ON assets BEGIN
      INSERT INTO assets_fts(assets_fts, rowid, name, keywords, tags, description) VALUES ('delete', old.id, old.name, old.keywords, old.tags, old.description);
      INSERT INTO assets_fts(rowid, name, keywords, tags, description) VALUES (new.id, new.name, new.keywords, new.tags, new.description);
    END;
      `);
    } catch { fts = false; }
    db.exec(`PRAGMA user_version = ${ASSETS_SCHEMA_VERSION};`);

    /**
     * The row of an asset, in the shape the callers of the library know.
     * @param {object|undefined} raw
     * @returns {object|null}
     */
    const row = (raw) => (raw ? {
        id: raw.id,
        name: raw.name,
        kind: raw.kind,
        store: raw.store,
        sha256: raw.sha256,
        bytes: raw.bytes,
        format: raw.format,
        width: raw.width ?? null,
        height: raw.height ?? null,
        collection: raw.collection ?? '',
        description: raw.description ?? '',
        keywords: raw.keywords ?? '',
        tags: raw.tags ? raw.tags.split(',').filter(Boolean) : [],
        path: raw.path ?? '',
        source: raw.source ?? '',
        deleted: raw.deleted === 1,
        createdAt: raw.created_at,
        updatedAt: raw.updated_at,
    } : null);

    return {
        file,
        dir,
        fts,
        db,

        /**
         * The row of an asset by its id.
         * @param {number} id
         * @returns {object|null}
         */
        get(id) {
            return row(db.prepare('SELECT * FROM assets WHERE id = ?').get(id));
        },

        /**
         * The row of an asset by its name and kind.
         * @param {string} name
         * @param {string} [kind]
         * @returns {object|null}
         */
        byName(name, kind = 'image') {
            const wanted = String(name ?? '').trim().toLowerCase();
            if (!wanted) return null;
            return row(db.prepare('SELECT * FROM assets WHERE kind = ? AND name = ? AND deleted = 0')
                .get(String(kind ?? 'image'), wanted));
        },

        /**
         * The row of an asset by its name, whatever its kind is.
         *
         * The removed ones are included when the caller asks for them: the name of a removed
         * asset is free again, and the row of it is still there to be looked at.
         * @param {string} name
         * @param {{ includeDeleted?: boolean }} [options]
         * @returns {object|null}
         */
        byNameAny(name, { includeDeleted = false } = {}) {
            const wanted = String(name ?? '').trim().toLowerCase();
            if (!wanted) return null;
            const sql = includeDeleted
                ? 'SELECT * FROM assets WHERE name = ? ORDER BY deleted ASC, id DESC LIMIT 1'
                : 'SELECT * FROM assets WHERE name = ? AND deleted = 0 ORDER BY id DESC LIMIT 1';
            return row(db.prepare(sql).get(wanted));
        },

        /**
         * Every live asset, newest first.
         * @param {{ kind?: string|null, collection?: string|null, limit?: number }} [options]
         * @returns {object[]}
         */
        list({ kind = null, collection = null, limit = 200 } = {}) {
            const cap = Number.isInteger(limit) && limit > 0 ? limit : 200;
            const where = ['deleted = 0'];
            const params = [];
            if (kind) {
                where.push('kind = ?');
                params.push(String(kind));
            }
            if (collection) {
                where.push('collection = ?');
                params.push(String(collection).trim().toLowerCase());
            }
            params.push(cap);
            return db.prepare(`SELECT * FROM assets WHERE ${where.join(' AND ')}
        ORDER BY updated_at DESC, id DESC LIMIT ?`).all(...params).map(row);
        },

        /**
         * The assets of the index, deleted ones included.
         * @param {{ limit?: number }} [options]
         * @returns {object[]}
         */
        listAll({ limit = 500 } = {}) {
            const cap = Number.isInteger(limit) && limit > 0 ? limit : 500;
            return db.prepare('SELECT * FROM assets ORDER BY id DESC LIMIT ?').all(cap).map(row);
        },

        /**
         * The assets whose text matches the query.
         *
         * The full-text index goes first, and the plain match of the name, the tags and the
         * description is the reserve: a host without the FTS5 extension still finds the
         * assets by their name.
         * @param {string} query
         * @param {{ kind?: string|null, limit?: number }} [options]
         * @returns {object[]}
         */
        search(query, { kind = null, limit = 20 } = {}) {
            const cap = Number.isInteger(limit) && limit > 0 ? limit : 20;
            const text = String(query ?? '').trim();
            if (!text) return [];
            const kindSql = kind ? ' AND a.kind = ?' : '';
            if (fts) {
                const match = ftsQuery(text);
                if (match) {
                    const params = kind ? [match, kind, cap] : [match, cap];
                    const rows = db.prepare(`SELECT a.* FROM assets a JOIN assets_fts f ON f.rowid = a.id
            WHERE assets_fts MATCH ?${kindSql} AND a.deleted = 0
            ORDER BY bm25(assets_fts), a.updated_at DESC LIMIT ?`).all(...params);
                    if (rows.length) return rows.map(row);
                }
            }
            const like = `%${text.toLowerCase()}%`;
            const params = kind
                ? [like, like, like, like, like, kind, cap]
                : [like, like, like, like, like, cap];
            return db.prepare(`SELECT * FROM assets
        WHERE deleted = 0 AND (lower(name) LIKE ? OR lower(tags) LIKE ? OR lower(description) LIKE ?
          OR lower(keywords) LIKE ? OR lower(collection) LIKE ?)${kindSql}
        ORDER BY updated_at DESC LIMIT ?`).all(...params).map(row);
        },

        /**
         * Put an asset into the index.
         * @param {object} asset
         * @returns {object} the row of the asset
         */
        insert(asset) {
            const stamp = now();
            const tags = tagsToText(asset.tags);
            const info = db.prepare(`INSERT INTO assets (name, kind, store, sha256, bytes, format,
      width, height, collection, description, keywords, tags, path, source, deleted, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
                String(asset.name).trim().toLowerCase(),
                String(asset.kind ?? 'image'),
                String(asset.store ?? 'blob'),
                String(asset.sha256 ?? ''),
                Number(asset.bytes ?? 0),
                String(asset.format ?? ''),
                asset.width ?? null,
                asset.height ?? null,
                String(asset.collection ?? '').trim().toLowerCase(),
                String(asset.description ?? ''),
                String(asset.keywords ?? ''),
                tags,
                String(asset.path ?? ''),
                String(asset.source ?? ''),
                asset.deleted === true ? 1 : 0,
                stamp,
                stamp,
            );
            const id = Number(info.lastInsertRowid);
            for (const tag of tags.split(',').filter(Boolean)) {
                db.prepare(`INSERT INTO tags (name, uses, created_at) VALUES (?, 1, ?)
        ON CONFLICT(name) DO UPDATE SET uses = uses + 1`).run(tag, stamp);
            }
            if (asset.collection) {
                db.prepare(`INSERT INTO collections (name, description, created_at, updated_at)
        VALUES (?, '', ?, ?) ON CONFLICT(name) DO NOTHING`).run(
                    String(asset.collection).trim().toLowerCase(), stamp, stamp,
                );
            }
            return row(db.prepare('SELECT * FROM assets WHERE id = ?').get(id));
        },

        /**
         * Change the fields of an asset. The fields that are not named stay as they were.
         * @param {number} id
         * @param {object} fields
         * @returns {object|null} the row of the asset
         */
        update(id, fields = {}) {
            const current = row(db.prepare('SELECT * FROM assets WHERE id = ?').get(id));
            if (!current) return null;
            const tags = fields.tags === undefined ? tagsToText(current.tags) : tagsToText(fields.tags);
            const stamp = now();
            db.prepare(`UPDATE assets SET name = ?, description = ?, keywords = ?, tags = ?, collection = ?,
      deleted = ?, updated_at = ? WHERE id = ?`).run(
                fields.name === undefined ? current.name : String(fields.name).trim().toLowerCase(),
                fields.description === undefined ? current.description : String(fields.description),
                fields.keywords === undefined ? current.keywords : String(fields.keywords),
                tags,
                fields.collection === undefined ? current.collection : String(fields.collection).trim().toLowerCase(),
                fields.deleted === undefined ? (current.deleted ? 1 : 0) : (fields.deleted ? 1 : 0),
                stamp,
                id,
            );
            if (fields.tags !== undefined) {
                // The counter of the tags follows the change: a tag that no asset carries is
                // forgotten, and a tag that is new is counted from zero.
                const before = current.tags;
                for (const tag of tags.split(',').filter(Boolean)) {
                    db.prepare(`INSERT INTO tags (name, uses, created_at) VALUES (?, 1, ?)
          ON CONFLICT(name) DO UPDATE SET uses = uses + 1`).run(tag, stamp);
                }
                for (const tag of before.filter((item) => !tags.split(',').includes(item))) {
                    db.prepare('UPDATE tags SET uses = uses - 1 WHERE name = ?').run(tag);
                }
                db.prepare('DELETE FROM tags WHERE uses <= 0').run();
            }
            return row(db.prepare('SELECT * FROM assets WHERE id = ?').get(id));
        },

        /**
         * Every tag that is in use, with the number of the assets that carry it.
         * @returns {Array<{ name: string, uses: number }>}
         */
        tagList() {
            return db.prepare('SELECT name, uses FROM tags ORDER BY uses DESC, name').all()
                .map((item) => ({ name: item.name, uses: item.uses }));
        },

        /**
         * The collections of the library.
         * @returns {Array<{ name: string, description: string }>}
         */
        collectionList() {
            return db.prepare('SELECT name, description FROM collections ORDER BY name').all();
        },

        /**
         * Close the index.
         */
        close() {
            try { db.close(); } catch { /* already closed */ }
        },
    };
}
