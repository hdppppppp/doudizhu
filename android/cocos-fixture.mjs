import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { localRules } from '../ci/local-game.mjs';
const require = createRequire(import.meta.url);
const ts = require('../backend/node_modules/typescript');
const cache = new Map();
const sources = localRules();
// Supply rendering primitives only; Table, HUD, motion and game logic run from source.
class Node {
    constructor(name = '') { this.name = name; this.scale = { x: 1, y: 1 }; this.position = { x: 0, y: 0 }; this.components = new Map(); this.children = []; this.active = true; this.layer = 1; }
    set parent(v) { if (this.p)
        this.p.children = this.p.children.filter(c => c !== this); this.p = v; if (v)
        v.children.push(this); }
    get parent() { return this.p; }
    get activeInHierarchy() { return this.active && (!this.p || this.p.activeInHierarchy); }
    addComponent(K) { const c = new K(); this.components.set(K, c); c.node = this; return c; }
    getComponent(K) { return this.components.get(K); }
    setPosition(x, y) { this.position = { x, y }; }
    setScale(x, y) { this.scale = { x, y: y ?? x }; }
    destroy() { this.parent = null; }
    setSiblingIndex(i) { const a = this.p.children; a.splice(a.indexOf(this), 1); a.splice(i, 0, this); }
    on() { }
    off() { }
    static EventType = { SIZE_CHANGED: 1 };
}
class Color {
    constructor(r = 255, g = 255, b = 255, a = 255) { this.rgb = [r, g, b, a]; }
    fromHEX(s) { this.rgb = [...s.slice(1).match(/../g).map(x => parseInt(x, 16)), 255]; return this; }
    set(r, g, b, a) { this.rgb = [r, g, b, a]; return this; }
}
class Sprite {
    static SizeMode = { CUSTOM: 0 };
    color = new Color();
    grayscale = false;
}
class UITransform {
    setContentSize(w, h) { this.width = w; this.height = h; }
}
class Texture2D {
    static PixelFormat = {};
    reset({ height }) { this.key = height === 1024 ? 'skin' : 'deck'; }
    uploadData() { }
}
class SpriteFrame {
    reset(v) { Object.assign(this, v); }
}
class Rect {
    constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); }
}
class Graphics {
    ops = [];
    clear() { this.ops = []; }
    roundRect(x, y, w, h, r) { this.path = { x, y, w, h, r }; }
    fill() { this.ops.push({ ...this.path, fill: this.fillColor.rgb }); }
    stroke() { this.ops.push({ ...this.path, edge: this.strokeColor.rgb, line: this.lineWidth }); }
}
class Label {
    static HorizontalAlign = { CENTER: 0 };
    static VerticalAlign = { CENTER: 0 };
    static Overflow = { SHRINK: 0 };
    string = '';
    color = new Color();
}
class UIOpacity {
    opacity = 255;
}
const cc = { _decorator: { ccclass: () => K => K, property: () => () => { } }, Component: class {
    }, Node, Color, Sprite, UITransform, Texture2D, SpriteFrame, Label, Rect, Size: class {
    }, UIOpacity, Graphics, sys: { isNative: true, os: 1, OS: { ANDROID: 1 }, localStorage: { getItem() { return null; }, setItem() { } } }, native: { fileUtils: { isFileExist() { return true; }, getDataFromFile(file) { return Buffer.alloc(1024 * (file.includes('table.rgba') ? 1024 : 512) * 4); } }, reflection: { callStaticMethod(a, b) { return b === 'animationsEnabled'; } } }, director: { once() { }, off() { } }, DirectorEvent: { AFTER_DRAW: 1 }, Game: { EVENT_SHOW: 1, EVENT_HIDE: 2 }, game: { on() { }, off() { } }, input: { on() { }, off() { } }, Input: { EventType: {} }, Vec3: class {
    } };
function readModule(file) {
    if (file === 'cc')
        return cc;
    file = path.resolve(file);
    if (cache.has(file))
        return cache.get(file).exports;
    const m = { exports: {} };
    cache.set(file, m);
    const source = sources[path.basename(file, '.ts')] ?? fs.readFileSync(file, 'utf8');
    const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true } }).outputText;
    new Function('require', 'module', 'exports', js)(s => readModule(s === 'cc' ? s : path.resolve(path.dirname(file), s + '.ts')), m, m.exports);
    return m.exports;
}
const { Table } = readModule('client/assets/Table.ts');
export function start() { const t = new Table(); t.node = new Node('Canvas'); t.node.addComponent(UITransform).setContentSize(1280, 720); t.terrace = { texture: { key: 'bg' } }; t.flareAtlas = t.burstAtlas = { texture: { key: 'fx' } }; t.start(); return t; }
export { readModule };
