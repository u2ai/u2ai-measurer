/**
 * @file src/shared/code-vfs.js
 * @module shared/code-vfs
 * @purpose The virtual file system of the sandbox: a file system in the memory, with the
 *          shape of `node:fs`, that a program of Code Mode may use.
 *
 *   The sandbox has a **RAM-FS** already: `fs` inside the program, a file system in the
 *   memory that the house runs. It is enough for the data of the program — the text it
 *   reads, the bytes it writes. But it is **не `node:fs`**: у него нет ни `createReadStream`,
 *   ни `open`, ни файловых дескрипторов, и модуль из него не загрузишь.
 *
 *   The **VFS** of Node closes that gap: `node:vfs` gives a file system with the whole
 *   surface of `node:fs` — streams, дескрипторы, `opendir` — и, что главное, **загрузку
 *   модулей** из смонтированного VFS: `import()` из смонтированного пути работает.
 *
 *   **VFS не заменяет RAM.** Это два разных инструмента: RAM — данные программы, VFS —
 *   настоящая файловая система для модулей и для того, что в RAM не влезает.
 *
 *   **Четыре вещи, которые надо знать про VFS (проверено на Node 26.13.1):**
 *
 *   1. **Модуль экспериментальный.** `node:vfs` есть только с флагом
 *      `--experimental-vfs`; без него — `ERR_UNKNOWN_BUILTIN_MODULE`. Флаг наследуется
 *      воркером: `execArgv` воркера по умолчанию равен `process.execArgv` родителя.
 *   2. **Монтирование — по-поточное.** Точка монтирования в родителе **не видна** в
 *      воркере и наоборот: путь один и тот же (`\\.\nul\vfs\1`), а мир разный. Значит,
 *      VFS живёт **в том потоке, где смонтирован**, — и для Code Mode это воркер.
 *   3. **После монтирования экземпляр VFS перестаёт работать.** Это главная ловушка:
 *      `instance.readdirSync('/')` после `mount()` отвечает `ENOENT`, потому что путь
 *      `/` теперь принадлежит смонтированному слою, а не экземпляру. **Все операции
 *      идут через точку монтирования** — `node:fs` под ней.
 *   4. **Это не граница безопасности.** VFS перенаправляет вызовы `node:fs` под
 *      точкой монтирования, но код, у которого есть доступ к экземпляру VFS, — доверенный
 *      код. Программа модели — недоверенная, и её VFS живёт в её же воркере.
 *
 * @depends node:fs
 * @usedBy shared/code-mode
 * @exports VFS_NAMES, vfsAvailable, createVfs, vfsPaths, vfsPath
 * @ai.tags house, code-mode, vfs, filesystem
 * @ai.hint io
 * @changed 2026-12-02 VFS в песочнице Code Mode: настоящий `node:fs` в памяти.
 */

import fs from 'node:fs';

/**
 * The names of the calls of the VFS.
 *
 * @type {ReadonlyArray<string>}
 * @exports
 * @ai.hint pure
 */
export const VFS_NAMES = Object.freeze([
    'available',
    'root',
    'mountPoint',
    'readFile',
    'writeFile',
    'appendFile',
    'readdir',
    'mkdir',
    'rmdir',
    'unlink',
    'rename',
    'copyFile',
    'stat',
    'exists',
    'realpath',
    'access',
    'rm',
    'truncate',
]);

/**
 * The module of `node:vfs`, or null when it is not there.
 *
 * The module is experimental: без флага `--experimental-vfs` его нет. Промах — не
 * ошибка, а `null`: песочница работает и без VFS.
 *
 * @type {Promise<object|null>|null}
 */
let vfsModule = null;

/**
 * @returns {Promise<object|null>}
 */
async function vfsOf() {
    if (!vfsModule) {
        vfsModule = import('node:vfs').then((module) => module?.default ?? module ?? null).catch(() => null);
    }
    return vfsModule;
}

/**
 * Is the VFS there in this installation?
 *
 * @returns {Promise<boolean>}
 * @exports
 * @ai.hint io
 */
export async function vfsAvailable() {
    return Boolean(await vfsOf());
}

/**
 * The path of a target inside the VFS.
 *
 * Пути VFS — POSIX-стиль и абсолютные: `/dir/file.txt`. Относительный путь — это путь
 * от корня VFS, а не от рабочего каталога процесса.
 *
 * @param {unknown} target
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function vfsPath(target) {
    const raw = String(target ?? '').trim();
    if (!raw) return '/';
    const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
    return withSlash.length > 1 ? withSlash.replace(/\/+$/, '') : withSlash;
}

/**
 * The VFS of the sandbox: a file system in the memory with the shape of `node:fs`.
 *
 * The instance is **в этом же потоке**: монтирование по-поточное, и VFS, смонтированный
 * в родителе, в воркере не виден. Поэтому VFS живёт здесь, в воркере песочницы, и
 * программа работает с ним сама.
 *
 * @param {{ root?: string, mount?: boolean }} [options]
 *   `mount` — смонтировать ли VFS в файловую систему процесса. По умолчанию — да:
 *   иначе из него не загрузишь модуль, а это главная сила VFS.
 * @returns {Promise<object|null>} the VFS, or null when the module is not there
 * @exports
 * @ai.hint io
 */
export async function createVfs({ root = '/', mount = true } = {}) {
    const module = await vfsOf();
    if (!module) return null;
    try {
        const instance = module.create({ emitExperimentalWarning: false });
        const base = vfsPath(root);
        // The root of the VFS: the directory the program sees first.
        if (base !== '/') {
            instance.mkdirSync(base, { recursive: true });
        }
        let mountPoint = null;
        if (mount && typeof instance.mount === 'function') {
            mountPoint = instance.mount();
        }
        return { instance, module, mountPoint, root: base };
    } catch {
        return null;
    }
}

/**
 * The paths of the VFS: where it is mounted and where it starts.
 *
 * @param {object|null} vfs the VFS of the sandbox
 * @returns {{ mounted: boolean, mountPoint: string|null, root: string|null }}
 * @exports
 * @ai.hint pure
 */
export function vfsPaths(vfs) {
    if (!vfs) return { mounted: false, mountPoint: null, root: null };
    return {
        mounted: Boolean(vfs.mountPoint),
        mountPoint: vfs.mountPoint ?? null,
        root: vfs.root ?? '/',
    };
}

/**
 * The path of a target **под точкой монтирования**.
 *
 * После монтирования операции идут через `node:fs` под точкой монтирования: сам
 * экземпляр VFS после `mount()` отвечает `ENOENT` на свой собственный корень.
 *
 * @param {object|null} vfs the VFS of the sandbox
 * @param {unknown} target the path of the program
 * @returns {string} the absolute path
 * @exports
 * @ai.hint pure
 */
export function vfsTarget(vfs, target) {
    const base = String(vfs?.mountPoint ?? '');
    const path = vfsPath(target);
    if (!base) return path;
    return path === '/' ? base : `${base}${path}`;
}

/**
 * The bytes of a file of the VFS.
 *
 * @param {object|null} vfs the VFS of the sandbox
 * @param {unknown} target the path of the program
 * @returns {Buffer}
 * @exports
 * @ai.hint io
 */
export function vfsReadBytes(vfs, target) {
    return fs.readFileSync(vfsTarget(vfs, target));
}

/**
 * Write the bytes of a file of the VFS.
 *
 * The bytes go as a **Buffer**: `node:fs` под точкой монтирования требует именно его,
 * и `Uint8Array` отвечает «data.copy is not a function». Проверено на Node 26.13.1.
 *
 * @param {object|null} vfs the VFS of the sandbox
 * @param {unknown} target the path of the program
 * @param {Uint8Array|Buffer} bytes
 * @returns {void}
 * @exports
 * @ai.hint io
 */
export function vfsWriteBytes(vfs, target, bytes) {
    const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
    fs.writeFileSync(vfsTarget(vfs, target), data);
}

/**
 * The listing of a directory of the VFS.
 *
 * @param {object|null} vfs the VFS of the sandbox
 * @param {unknown} target the path of the program
 * @returns {string[]}
 * @exports
 * @ai.hint io
 */
export function vfsReaddir(vfs, target) {
    const entries = fs.readdirSync(vfsTarget(vfs, target), { withFileTypes: true });
    // The listing is the **names**: у Node.js есть и форма с типами, но программе
    // нужны имена, а тип она спросит сама через `stat`.
    return entries.map((entry) => (typeof entry === 'string' ? entry : entry.name));
}

/**
 * The state of a path of the VFS.
 *
 * @param {object|null} vfs the VFS of the sandbox
 * @param {unknown} target the path of the program
 * @returns {{ size: number, isDirectory: boolean, isFile: boolean,
 *   isSymbolicLink: boolean, mtimeMs: number }|null}
 * @exports
 * @ai.hint io
 */
export function vfsStat(vfs, target) {
    try {
        const info = fs.statSync(vfsTarget(vfs, target));
        return {
            size: info.size,
            isDirectory: info.isDirectory(),
            isFile: info.isFile(),
            isSymbolicLink: info.isSymbolicLink(),
            mtimeMs: info.mtimeMs,
        };
    } catch {
        return null;
    }
}
