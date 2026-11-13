import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

function ensure(ok, message) { if (!ok) throw new Error(message); }
function finite(n) { return typeof n === 'number' && Number.isFinite(n); }
function point(p) { return Array.isArray(p) && p.length === 2 && p.every(finite); }

// Inputs and output rectangles use container-local CSS pixels, except source image pixels.
export function solve(input) {
  const {viewport, image, anchors, scale, tolerance = 2} = input;
  const W = viewport?.width, H = viewport?.height, Iw = image?.width, Ih = image?.height;
  ensure([W,H,Iw,Ih].every(n => finite(n) && n > 0), 'Viewport and image dimensions must be positive.');
  ensure(finite(tolerance) && tolerance >= 0, 'Tolerance must be nonnegative.');
  ensure(Array.isArray(anchors) && anchors.length >= 1, 'At least one anchor is required.');
  for (const a of anchors) {
    ensure(point(a.source) && point(a.target), 'Anchors require finite source and target pairs.');
    ensure(a.source[0] >= 0 && a.source[0] <= Iw && a.source[1] >= 0 && a.source[1] <= Ih, 'Source anchor outside image.');
    ensure(a.target[0] >= 0 && a.target[0] <= W && a.target[1] >= 0 && a.target[1] <= H, 'Target anchor outside viewport.');
  }
  let k = scale;
  if (k === undefined) {
    ensure(anchors.length >= 2, 'Supply scale or two vertically distinct anchors.');
    const dy = anchors[1].source[1] - anchors[0].source[1];
    ensure(dy !== 0, 'First two source anchors must have distinct y coordinates.');
    k = (anchors[1].target[1] - anchors[0].target[1]) / dy;
  }
  ensure(finite(k) && k > 0, 'Scale must be positive.');
  const w = k * Iw, h = k * Ih;
  const L = anchors[0].target[0] - k * anchors[0].source[0];
  const T = anchors[0].target[1] - k * anchors[0].source[1];
  const eps = 1e-7;
  function percent(offset, space, axis) {
    ensure(space >= -eps && offset >= -eps && offset <= space + eps, `${axis}: image does not fit; redesign instead of clamping.`);
    if (Math.abs(space) <= eps) {
      ensure(Math.abs(offset) <= eps, `${axis}: zero travel requires zero offset.`);
      return 0;
    }
    return 100 * offset / space;
  }
  const native = {width: 100 * w / W, x: percent(L, W-w, 'x'), y: percent(T, H-h, 'y')};
  const checks = anchors.map(({source, target}) => {
    const actual = [L + k * source[0], T + k * source[1]];
    const delta = [actual[0] - target[0], actual[1] - target[1]];
    return {source, target, actual, delta, error: Math.hypot(...delta)};
  });
  let visibleBounds = null;
  if (image.alphaBounds !== undefined) {
    const b = image.alphaBounds;
    ensure(Array.isArray(b) && b.length === 4 && b.every(finite), 'Invalid alpha bounds.');
    ensure(b[0] >= 0 && b[1] >= 0 && b[2] > b[0] && b[3] > b[1] && b[2] <= Iw && b[3] <= Ih, 'Alpha bounds outside image or empty.');
    visibleBounds = [L+k*b[0], T+k*b[1], L+k*b[2], T+k*b[3]];
  }
  return {passed: checks.every(c => c.error <= tolerance), scale:k, rectangle:{L,T,w,h}, native, visibleBounds, tolerance, anchors:checks};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [inputPath, outputPath] = process.argv.slice(2);
    ensure(inputPath && process.argv.length <= 4, 'Usage: node solve-foreground.mjs input.json [output.json]');
    if (outputPath) ensure(resolve(inputPath) !== resolve(outputPath), 'Output cannot overwrite input.');
    const result = solve(JSON.parse(await readFile(inputPath, 'utf8')));
    const json = JSON.stringify(result, null, 2) + '\n';
    if (outputPath) await writeFile(outputPath, json, {flag:'wx'});
    else process.stdout.write(json);
    if (!result.passed) process.exitCode = 2;
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
