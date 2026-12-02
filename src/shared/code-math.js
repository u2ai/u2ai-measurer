/**
 * @file src/shared/code-math.js
 * @module shared/code-math
 * @purpose The mathematics of the house, reachable from the code of the model.
 *
 *   The model does arithmetic by writing it out, and a written-out arithmetic is wrong
 *   often enough to matter: a mean of a dozen numbers, a standard deviation, a
 *   percentile — each is a chance to slip. The house therefore **counts** instead of
 *   guessing: the program asks the house for the number, and the number is right.
 *
 *   The shape of the whole thing is one rule: **the program works with plain data**.
 *   A matrix goes in as an array of arrays and comes back as an array of arrays; a
 *   vector goes in as `[x, y, z]`. Nothing of the library crosses the border, so there
 *   is no handle, no id and nothing to unwrap.
 *
 *   Three sources feed this module:
 *
 *   - **the house's own** — the basic statistics (`mean`, `median`, `stdev`…) are a few
 *     lines each, and they cost nothing: no megabytes of dependencies, no seconds of
 *     installation, no version to keep in step;
 *   - **`ml-matrix`** — the matrices and the decompositions behind plain arrays;
 *   - **`gl-matrix`** — the vectors and the transformations of the graphics.
 *
 *   The special functions (`erf`, `erfc`, `gamma`, `gammaln`) are **stdlib's**: they are
 *   long formulas, and a long formula written by hand is a long formula with a bug in
 *   it. The stdlib packages are **optional**: a house without them still works, and the
 *   catalogue says plainly that they are not there.
 *
 * @depends none
 * @usedBy shared/code-libraries
 * @exports MATH_NAMES, MATRIX_NAMES, MATH_FUNCTIONS, MATRIX_FUNCTIONS, mathMean,
 *          mathMedian, mathStdev, mathVariance, mathMin, mathMax, mathSum, mathClamp,
 *          mathLerp, mathDeg, mathRad, mathRound, mathHypot, mathQuantile, mathCorr,
 *          mathLinear, mathDeterminant, mathInverse, mathMultiply, mathTranspose,
 *          mathSolve, mathSvd, mathVec3, mathVec3Transform, mathMat4Identity,
 *          mathErf, mathErfc, mathGamma, mathGammaln
 * @ai.tags house, code-mode, math, statistics, matrix
 * @ai.hint io
 * @changed 2026-12-02 Математика Code Mode: своя статистика, ml-matrix и gl-matrix за
 *                       плоскими данными, stdlib для особых функций.
 */

/**
 * The names of the functions of the statistics.
 *
 * The catalogue of the library shows them by name: the program sees what is there and
 * calls what it needs.
 *
 * @type {ReadonlyArray<string>}
 * @exports
 * @ai.hint pure
 */
export const MATH_NAMES = Object.freeze([
    'mean',
    'median',
    'stdev',
    'variance',
    'min',
    'max',
    'sum',
    'clamp',
    'lerp',
    'deg',
    'rad',
    'round',
    'hypot',
    'quantile',
    'corr',
    'linear',
    'erf',
    'erfc',
    'gamma',
    'gammaln',
]);

/**
 * The names of the operations of the matrices and the vectors.
 *
 * @type {ReadonlyArray<string>}
 * @exports
 * @ai.hint pure
 */
export const MATRIX_NAMES = Object.freeze([
    'determinant',
    'inverse',
    'multiply',
    'transpose',
    'solve',
    'svd',
    'vec3',
    'vec3Transform',
    'mat4Identity',
]);

/**
 * The numbers of a list: only the numbers, and only the finite ones.
 *
 * A list of data may hold junk: `null`, strings, `NaN`, infinities. Junk is not counted
 * — otherwise the mean would count something that is not a number.
 *
 * The junk is **не считается за ноль**: `null` — это не число, и его отсутствие должно
 * быть видно. Иначе среднее по `[1, null, 3]` было бы `4/3` вместо `2`.
 *
 * @param {unknown} values
 * @returns {number[]}
 * @ai.hint pure
 */
function numbersOf(values) {
    if (!Array.isArray(values)) return [];
    const out = [];
    for (const item of values) {
        // Только настоящие числа: строка, которую можно превратить в число, — это
        // всё равно не число, а мусор.
        if (typeof item !== 'number') continue;
        if (!Number.isFinite(item)) continue;
        out.push(item);
    }
    return out;
}

/**
 * The arithmetic mean of the numbers.
 *
 * @param {number[]} values
 * @returns {number|null} the mean, or null when there is nothing to average
 * @exports
 * @ai.hint pure
 */
export function mathMean(values) {
    const numbers = numbersOf(values);
    if (!numbers.length) return null;
    let sum = 0;
    for (const number of numbers) sum += number;
    return sum / numbers.length;
}

/**
 * The median of the numbers: the middle one, or the middle of the two middles.
 *
 * @param {number[]} values
 * @returns {number|null}
 * @exports
 * @ai.hint pure
 */
export function mathMedian(values) {
    const numbers = numbersOf(values).sort((left, right) => left - right);
    if (!numbers.length) return null;
    const middle = Math.floor(numbers.length / 2);
    if (numbers.length % 2 === 1) return numbers[middle];
    return (numbers[middle - 1] + numbers[middle]) / 2;
}

/**
 * The variance of the numbers: the mean of the squared deviations.
 *
 * @param {number[]} values
 * @returns {number|null}
 * @exports
 * @ai.hint pure
 */
export function mathVariance(values) {
    const numbers = numbersOf(values);
    if (numbers.length < 2) return null;
    const mean = mathMean(numbers);
    let sum = 0;
    for (const number of numbers) sum += (number - mean) ** 2;
    return sum / (numbers.length - 1);
}

/**
 * The standard deviation of the numbers: the square root of the variance.
 *
 * @param {number[]} values
 * @returns {number|null}
 * @exports
 * @ai.hint pure
 */
export function mathStdev(values) {
    const variance = mathVariance(values);
    return variance === null ? null : Math.sqrt(variance);
}

/**
 * The smallest of the numbers.
 * @param {number[]} values
 * @returns {number|null}
 * @exports
 * @ai.hint pure
 */
export function mathMin(values) {
    const numbers = numbersOf(values);
    if (!numbers.length) return null;
    return numbers.reduce((least, number) => (number < least ? number : least));
}

/**
 * The biggest of the numbers.
 * @param {number[]} values
 * @returns {number|null}
 * @exports
 * @ai.hint pure
 */
export function mathMax(values) {
    const numbers = numbersOf(values);
    if (!numbers.length) return null;
    return numbers.reduce((most, number) => (number > most ? number : most));
}

/**
 * The sum of the numbers.
 * @param {number[]} values
 * @returns {number}
 * @exports
 * @ai.hint pure
 */
export function mathSum(values) {
    let sum = 0;
    for (const number of numbersOf(values)) sum += number;
    return sum;
}

/**
 * The number, held between the two bounds.
 *
 * @param {number} value
 * @param {number} low
 * @param {number} high
 * @returns {number}
 * @exports
 * @ai.hint pure
 */
export function mathClamp(value, low, high) {
    const number = Number(value);
    const bottom = Number(low);
    const top = Number(high);
    if (!Number.isFinite(number)) return number;
    const least = Math.min(bottom, top);
    const most = Math.max(bottom, top);
    return Math.min(most, Math.max(least, number));
}

/**
 * The point between two numbers: `t` of the way from `from` to `to`.
 *
 * @param {number} from
 * @param {number} to
 * @param {number} t
 * @returns {number}
 * @exports
 * @ai.hint pure
 */
export function mathLerp(from, to, t) {
    const start = Number(from);
    const end = Number(to);
    const step = Number(t);
    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(step)) return NaN;
    return start + (end - start) * step;
}

/**
 * The angle in degrees, as radians.
 * @param {number} degrees
 * @returns {number}
 * @exports
 * @ai.hint pure
 */
export function mathRad(degrees) {
    const number = Number(degrees);
    return Number.isFinite(number) ? (number * Math.PI) / 180 : NaN;
}

/**
 * The angle in radians, as degrees.
 * @param {number} radians
 * @returns {number}
 * @exports
 * @ai.hint pure
 */
export function mathDeg(radians) {
    const number = Number(radians);
    return Number.isFinite(number) ? (number * 180) / Math.PI : NaN;
}

/**
 * The number, rounded to the given number of the decimal places.
 *
 * @param {number} value
 * @param {number} [places]
 * @returns {number}
 * @exports
 * @ai.hint pure
 */
export function mathRound(value, places = 0) {
    const number = Number(value);
    const digits = Number.isSafeInteger(places) ? places : 0;
    if (!Number.isFinite(number)) return number;
    const factor = 10 ** digits;
    return Math.round((number + Number.EPSILON * Math.sign(number) * Math.abs(number)) * factor) / factor;
}

/**
 * The length of the hypotenuse of a right triangle with the given legs.
 *
 * @param {number} x
 * @param {number} y
 * @returns {number}
 * @exports
 * @ai.hint pure
 */
export function mathHypot(x, y) {
    const a = Number(x);
    const b = Number(y);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
    return Math.sqrt(a * a + b * b);
}

/**
 * The quantile of the numbers: the value below which lies the given share of them.
 *
 * The method is the **linear interpolation** one (the method of R-7): the same method
 * the tables of statistics use, and the one the model is used to.
 *
 * @param {number[]} values
 * @param {number} q the share, from 0 to 1
 * @returns {number|null}
 * @exports
 * @ai.hint pure
 */
export function mathQuantile(values, q) {
    const numbers = numbersOf(values).sort((left, right) => left - right);
    if (!numbers.length) return null;
    const share = Number(q);
    if (!Number.isFinite(share)) return null;
    if (numbers.length === 1) return numbers[0];
    const position = (numbers.length - 1) * Math.min(1, Math.max(0, share));
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    if (lower === upper) return numbers[lower];
    return numbers[lower] + (numbers[upper] - numbers[lower]) * (position - lower);
}

/**
 * The correlation of two series: how well they go together, from -1 to 1.
 *
 * @param {number[]} left
 * @param {number[]} right
 * @returns {number|null}
 * @exports
 * @ai.hint pure
 */
export function mathCorr(left, right) {
    const xs = numbersOf(left);
    const ys = numbersOf(right);
    const count = Math.min(xs.length, ys.length);
    if (count < 2) return null;
    const meanX = xs.slice(0, count).reduce((sum, value) => sum + value, 0) / count;
    const meanY = ys.slice(0, count).reduce((sum, value) => sum + value, 0) / count;
    let covariance = 0;
    let varianceX = 0;
    let varianceY = 0;
    for (let index = 0; index < count; index += 1) {
        const dx = xs[index] - meanX;
        const dy = ys[index] - meanY;
        covariance += dx * dy;
        varianceX += dx * dx;
        varianceY += dy * dy;
    }
    if (varianceX === 0 || varianceY === 0) return null;
    return covariance / Math.sqrt(varianceX * varianceY);
}

/**
 * The straight line through the points: the slope, the intercept and the fit.
 *
 * The method is the least squares one: the line that misses the points least.
 *
 * @param {number[]} xs
 * @param {number[]} ys
 * @returns {{ slope: number, intercept: number, r2: number }|null}
 * @exports
 * @ai.hint pure
 */
export function mathLinear(xs, ys) {
    const points = [];
    const left = numbersOf(xs);
    const right = numbersOf(ys);
    const count = Math.min(left.length, right.length);
    for (let index = 0; index < count; index += 1) points.push([left[index], right[index]]);
    if (points.length < 2) return null;
    const meanX = points.reduce((sum, point) => sum + point[0], 0) / points.length;
    const meanY = points.reduce((sum, point) => sum + point[1], 0) / points.length;
    let covariance = 0;
    let varianceX = 0;
    let varianceY = 0;
    for (const point of points) {
        const dx = point[0] - meanX;
        const dy = point[1] - meanY;
        covariance += dx * dy;
        varianceX += dx * dx;
        varianceY += dy * dy;
    }
    if (varianceX === 0) return null;
    const slope = covariance / varianceX;
    const intercept = meanY - slope * meanX;
    const r2 = varianceY === 0 ? 0 : (covariance * covariance) / (varianceX * varianceY);
    return { slope, intercept, r2 };
}

/**
 * The matrix library: `ml-matrix`, loaded lazily.
 *
 * @type {Promise<object|null>|null}
 */
let matrixModule = null;

/**
 * The module of `ml-matrix`, or null when the package has no such library.
 *
 * @returns {Promise<object|null>}
 */
async function matrixOf() {
    if (!matrixModule) {
        matrixModule = import('ml-matrix').catch(() => null);
    }
    return matrixModule;
}

/**
 * The rows of a matrix as the plain arrays the program knows.
 *
 * @param {unknown} value
 * @returns {number[][]|null}
 * @ai.hint pure
 */
function rowsOf(value) {
    if (!Array.isArray(value)) return null;
    const out = [];
    for (const row of value) {
        if (!Array.isArray(row)) return null;
        const numbers = numbersOf(row);
        if (numbers.length !== row.length) return null;
        out.push(numbers);
    }
    return out.length ? out : null;
}

/**
 * The determinant of a matrix.
 *
 * @param {number[][]} matrix
 * @returns {Promise<number|null>}
 * @exports
 * @ai.hint io
 */
export async function mathDeterminant(matrix) {
    const rows = rowsOf(matrix);
    if (!rows) return null;
    const ml = await matrixOf();
    if (!ml) return null;
    try {
        return ml.determinant(new ml.Matrix(rows));
    } catch {
        return null;
    }
}

/**
 * The inverse of a matrix.
 *
 * @param {number[][]} matrix
 * @returns {Promise<number[][]|null>}
 * @exports
 * @ai.hint io
 */
export async function mathInverse(matrix) {
    const rows = rowsOf(matrix);
    if (!rows) return null;
    const ml = await matrixOf();
    if (!ml) return null;
    try {
        return ml.inverse(new ml.Matrix(rows)).to2DArray();
    } catch {
        return null;
    }
}

/**
 * The product of two matrices.
 *
 * @param {number[][]} left
 * @param {number[][]} right
 * @returns {Promise<number[][]|null>}
 * @exports
 * @ai.hint io
 */
export async function mathMultiply(left, right) {
    const a = rowsOf(left);
    const b = rowsOf(right);
    if (!a || !b) return null;
    const ml = await matrixOf();
    if (!ml) return null;
    try {
        return new ml.Matrix(a).mmul(new ml.Matrix(b)).to2DArray();
    } catch {
        return null;
    }
}

/**
 * The transpose of a matrix.
 *
 * @param {number[][]} matrix
 * @returns {Promise<number[][]|null>}
 * @exports
 * @ai.hint io
 */
export async function mathTranspose(matrix) {
    const rows = rowsOf(matrix);
    if (!rows) return null;
    const ml = await matrixOf();
    if (!ml) return null;
    try {
        return new ml.Matrix(rows).transpose().to2DArray();
    } catch {
        return null;
    }
}

/**
 * The solution of the system: the vector that satisfies the matrix and the right side.
 *
 * @param {number[][]} matrix
 * @param {number[]} right
 * @returns {Promise<number[]|null>}
 * @exports
 * @ai.hint io
 */
export async function mathSolve(matrix, right) {
    const rows = rowsOf(matrix);
    const side = numbersOf(right);
    if (!rows || !side.length) return null;
    const ml = await matrixOf();
    if (!ml) return null;
    try {
        return ml.solve(new ml.Matrix(rows), new ml.Matrix(side.map((value) => [value]))).to1DArray();
    } catch {
        return null;
    }
}

/**
 * The singular values of a matrix: the lengths of its axes.
 *
 * @param {number[][]} matrix
 * @returns {Promise<number[]|null>}
 * @exports
 * @ai.hint io
 */
export async function mathSvd(matrix) {
    const rows = rowsOf(matrix);
    if (!rows) return null;
    const ml = await matrixOf();
    if (!ml) return null;
    try {
        const svd = new ml.SVD(new ml.Matrix(rows), { autoTranspose: true });
        return Array.from(svd.diagonal);
    } catch {
        return null;
    }
}

/**
 * The vector library: `gl-matrix`, loaded lazily.
 *
 * @type {Promise<object|null>|null}
 */
let glModule = null;

/**
 * The module of `gl-matrix`, or null when the package has no such library.
 *
 * @returns {Promise<object|null>}
 */
async function glOf() {
    if (!glModule) {
        glModule = import('gl-matrix').catch(() => null);
    }
    return glModule;
}

/**
 * The vector of three numbers: `[x, y, z]`.
 *
 * @param {number[]} values
 * @returns {Promise<number[]|null>}
 * @exports
 * @ai.hint io
 */
export async function mathVec3(values) {
    const numbers = numbersOf(values);
    if (numbers.length < 3) return null;
    const gl = await glOf();
    if (!gl) return null;
    return Array.from(gl.vec3.fromValues(numbers[0], numbers[1], numbers[2]));
}

/**
 * The vector, turned by the matrix of a transformation.
 *
 * @param {number[]} vector
 * @param {number[]} matrix the matrix, as sixteen numbers in a row
 * @returns {Promise<number[]|null>}
 * @exports
 * @ai.hint io
 */
export async function mathVec3Transform(vector, matrix) {
    const numbers = numbersOf(vector);
    const flat = numbersOf(matrix);
    if (numbers.length < 3 || flat.length < 16) return null;
    const gl = await glOf();
    if (!gl) return null;
    try {
        const out = gl.vec3.transformMat4(
            gl.vec3.create(),
            gl.vec3.fromValues(numbers[0], numbers[1], numbers[2]),
            new Float32Array(flat),
        );
        return Array.from(out);
    } catch {
        return null;
    }
}

/**
 * The identity matrix of the transformations: sixteen numbers in a row.
 *
 * @returns {Promise<number[]|null>}
 * @exports
 * @ai.hint io
 */
export async function mathMat4Identity() {
    const gl = await glOf();
    if (!gl) return null;
    return Array.from(gl.mat4.create());
}

/**
 * The functions of the stdlib: `erf`, `erfc`, `gamma` and `gammaln`.
 *
 * The stdlib packages are **optional**: a house without them works, and the catalogue
 * says plainly that they are not there. So the loading is lazy, and a miss is not an
 * error but a `null`.
 *
 * @type {Map<string, Promise<Function|null>>}
 */
const special = new Map();

/**
 * One of the special functions of stdlib, or null when the package is not there.
 *
 * @param {string} name the name of the package
 * @returns {Promise<Function|null>}
 */
async function specialOf(name) {
    if (special.has(name)) return special.get(name);
    const promise = (async () => {
        try {
            const module = await import(name);
            const fn = module?.default ?? module?.[name.split('/').pop()] ?? null;
            return typeof fn === 'function' ? fn : null;
        } catch {
            // The package is not there: the function is simply not available.
            return null;
        }
    })();
    special.set(name, promise);
    return promise;
}

/**
 * The error function: the area under the bell curve up to the point.
 *
 * @param {number} value
 * @returns {Promise<number|null>}
 * @exports
 * @ai.hint io
 */
export async function mathErf(value) {
    const fn = await specialOf('@stdlib/math-base-special-erf');
    if (!fn) return null;
    return fn(Number(value));
}

/**
 * The complementary error function: one minus the error function.
 *
 * @param {number} value
 * @returns {Promise<number|null>}
 * @exports
 * @ai.hint io
 */
export async function mathErfc(value) {
    const fn = await specialOf('@stdlib/math-base-special-erfc');
    if (!fn) return null;
    return fn(Number(value));
}

/**
 * The gamma function.
 *
 * @param {number} value
 * @returns {Promise<number|null>}
 * @exports
 * @ai.hint io
 */
export async function mathGamma(value) {
    const fn = await specialOf('@stdlib/math-base-special-gamma');
    if (!fn) return null;
    return fn(Number(value));
}

/**
 * The natural logarithm of the gamma function.
 *
 * @param {number} value
 * @returns {Promise<number|null>}
 * @exports
 * @ai.hint io
 */
export async function mathGammaln(value) {
    const fn = await specialOf('@stdlib/math-base-special-gammaln');
    if (!fn) return null;
    return fn(Number(value));
}

/**
 * The functions of the statistics, by name.
 *
 * The bridge calls them by name, and the program sees them by name in the catalogue.
 *
 * The functions of the statistics take **позиционные** аргументы: `mean([1,2,3])`.
 * The operations with many параметров take **один объект**: `compare({ left, right })`.
 * Так мосту не нужно знать форму каждой функции, а программе — гадать.
 *
 * @type {Readonly<Record<string, Function>>}
 * @exports
 * @ai.hint pure
 */
export const MATH_FUNCTIONS = Object.freeze({
    mean: (values) => mathMean(values),
    median: (values) => mathMedian(values),
    stdev: (values) => mathStdev(values),
    variance: (values) => mathVariance(values),
    min: (values) => mathMin(values),
    max: (values) => mathMax(values),
    sum: (values) => mathSum(values),
    clamp: (value, low, high) => mathClamp(value, low, high),
    lerp: (from, to, t) => mathLerp(from, to, t),
    deg: (radians) => mathDeg(radians),
    rad: (degrees) => mathRad(degrees),
    round: (value, places) => mathRound(value, places),
    hypot: (x, y) => mathHypot(x, y),
    quantile: (values, q) => mathQuantile(values, q),
    corr: (left, right) => mathCorr(left, right),
    linear: (xs, ys) => mathLinear(xs, ys),
    erf: (value) => mathErf(value),
    erfc: (value) => mathErfc(value),
    gamma: (value) => mathGamma(value),
    gammaln: (value) => mathGammaln(value),
});

/**
 * The operations of the matrices and the vectors, by name.
 *
 * @type {Readonly<Record<string, Function>>}
 * @exports
 * @ai.hint pure
 */
export const MATRIX_FUNCTIONS = Object.freeze({
    determinant: (matrix) => mathDeterminant(matrix),
    inverse: (matrix) => mathInverse(matrix),
    multiply: (left, right) => mathMultiply(left, right),
    transpose: (matrix) => mathTranspose(matrix),
    solve: (matrix, right) => mathSolve(matrix, right),
    svd: (matrix) => mathSvd(matrix),
    vec3: (values) => mathVec3(values),
    vec3Transform: (vector, matrix) => mathVec3Transform(vector, matrix),
    mat4Identity: () => mathMat4Identity(),
});
