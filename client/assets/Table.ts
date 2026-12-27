import {
    _decorator, Color, Component, EventTouch, Game, game, Graphics, input, Input, Label,
    native, Node, Sprite, SpriteFrame, sys, UITransform, UIOpacity, Vec3,
} from 'cc';
import { cardAt, cards, cardWidth, check, drag, exercises, gap, handStart } from './Hand';
import { finishingHand, freeHand, names, practiceHint, practicePlay } from './Practice';
import type { Combo } from './Practice';
import { alertTime, animation, CountAlert, CuePlayer, dealSounds, playSounds } from './Effects';
import type { Sound } from './Effects';
import { PlayFlare } from './Flare';
import { captionDelay, center, flight, handX, handY, impact, mix, MotionClock, out, pose,
    smooth, stagger, tableX, tableY, travel, unit } from './Motion';

const { ccclass, property } = _decorator;
const ink = '#14303D', cream = '#FFF1C6', gold = '#FFCE67';
const labels: Record<string, string> = { S: '♠', H: '♥', D: '♦', C: '♣', B: '王', R: '王' };
const finish = exercises.length;
const free = finish + 1;
const lessons = [
    ...exercises,
    { name: '残局收官', lead: ['2C', '2D'], tip: '先压过对 2，再连续出完剩下的牌' },
    { name: '自由出牌', lead: [], tip: '自由组牌，打出任意合法牌型' },
];
const silentKey = 'rongxia.muted';
const voiceKey = 'rongxia.voiceOff';
const tint = (hex: string) => new Color().fromHEX(hex);
const isAndroid = () => sys.isNative && sys.os === sys.OS.ANDROID;
const activity = 'com/cocos/game/RongxiaActivity';
const motionKey = 'rongxia.reduceMotion';
const home = (i: number, n = cards.length) => handX(i, n, gap);
type Hotspot = { x: number, y: number, width: number, node: Node, run: () => void };
type PlayingCard = { node: Node, paper: Node, highlight: Node, rank: Node, suit: Node };

@ccclass('Table')
export class Table extends Component {
    @property(SpriteFrame) terrace: SpriteFrame | null = null;
    @property(SpriteFrame) flareAtlas: SpriteFrame | null = null;
    @property(SpriteFrame) burstAtlas: SpriteFrame | null = null;
    private board!: Node;
    private handLayer!: Node;
    private flightLayer!: Node;
    private leads: Node[] = [];
    private title!: Label;
    private soundAction!: Label;
    private voiceAction!: Label;
    private shortcut!: Label;
    private otherCount!: Label;
    private oldTrick!: Node;
    private pool = new Map<string, PlayingCard>();
    private deck = cards;
    private lastChoice: number[] = [];
    private low = new CountAlert(cards.length);
    private muted = false;
    private voiceOn = true;
    private busy = false;
    private fx = new CuePlayer(name => this.sound(name));
    private previous!: Label;
    private opponentCount!: Label;
    private message!: Label;
    private action!: Label;
    private hintAction!: Label;
    private resetAction!: Label;
    private motionAction!: Label;
    private count!: Label;
    private guide!: Label;
    private controls!: UIOpacity;
    private captions!: UIOpacity;
    private hand: PlayingCard[] = [];
    private selected = new Set<number>();
    private stroke?: { id: number, first: number, before: Set<number> };
    private pending?: { id: number, button: Hotspot };
    private buttons: Hotspot[] = [];
    private round = 0;
    private won = false;
    private landed = false;
    private dealing = false;
    private replayIn = 0;
    private clock = new MotionClock();
    private flare!: PlayFlare;

    start() {
        this.board = this.layer(this.node, 'Board', 0, 0, 1280, 720);
        const bg = this.layer(this.board, 'Terrace', 0, 0, 1760, 720);
        const sprite = bg.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.spriteFrame = this.terrace;
        this.resize();
        this.node.on(Node.EventType.SIZE_CHANGED, this.resize, this);

        this.text(this.board, '榕下牌局', 124, 48, 38, cream);
        this.badge(270, 49, 70, 36, '#AA372A', '#EFA55F', '练习', 20, cream);
        this.shortcut = this.button(398, 51, 146, '练残局', '#123633', '#D5B47C', cream, () => {
            this.round = this.round === finish ? free : this.round === free ? 0 : finish;
            this.reset(true);
        });
        this.title = this.text(this.board, '', 666, 46, 24, cream);
        this.button(956, 51, 140, '换一题', '#123633', '#D5B47C', cream, () => this.next());
        this.button(1133, 51, 166, '好友房  ›', '#9DEBD1', '#DAFFEB', '#105041', () => {
            if (isAndroid()) native.reflection.callStaticMethod(activity, 'openRoom', '()V');
        });
        this.badge(center, 166, 404, 62, '#103E37', '#ECB669', '', 0, cream);
        this.text(this.board, '底牌', 503, 165, 21, cream);
        ['2H', 'KC', '6S'].forEach((id, i) => this.card(this.board, id, 584 + i * 47, 165, 40, 53));
        this.text(this.board, '地主', 777, 165, 21, gold);
        this.text(this.board, '阿橘', 144, 337, 27, cream);
        this.opponentCount = this.text(this.board, '', 144, 372, 20, '#C6EAD1');
        this.text(this.board, '白团', 1136, 337, 27, cream);
        this.otherCount = this.text(this.board, '电脑  ·  17 张', 1136, 372, 20, '#C6EAD1');

        const captions = this.layer(this.board, 'Captions', 0, 0, 1280, 720);
        this.captions = captions.addComponent(UIOpacity);
        this.previous = this.text(captions, '', center, 228, 23, cream);
        this.leads = lessons.map(exercise => {
            const group = this.layer(this.board, 'Opponent', 0, 360 - tableY, 400, 96);
            group.addComponent(UIOpacity);
            exercise.lead.forEach((c, i) => this.card(group, c, tableX(i, exercise.lead.length), 360, 66, 96));
            return group;
        });
        this.message = this.text(captions, '', center, 380, 22, cream);
        this.controls = this.layer(this.board, 'Actions', 0, 0, 1280, 720).addComponent(UIOpacity);
        this.resetAction = this.button(410, 444, 192, '重选', '#19564D', '#9EC1A8', cream, () => this.reset());
        this.hintAction = this.button(630, 444, 192, '提示', '#9DEBD1', '#DAFFEB', '#105041', () => this.hint());
        this.action = this.button(863, 444, 218, '出牌', '#FFCE5B', '#FFF3A7', '#733413', () => this.play());
        const back = this.layer(this.board, 'Glow', 0, 0, 1280, 720);
        this.handLayer = this.layer(this.board, 'Hand', 0, 0, 1280, 720);
        this.handLayer.addComponent(UIOpacity);
        this.oldTrick = this.layer(this.board, 'Previous', 0, 360 - tableY, 800, 96);
        this.oldTrick.addComponent(UIOpacity);
        this.flightLayer = this.layer(this.board, 'Flight', 0, 0, 1280, 720);
        const front = this.layer(this.board, 'Sparks', 0, 0, 1280, 720);
        this.flare = new PlayFlare(back, front, this.flareAtlas!, this.burstAtlas!);

        this.badge(86, 690, 104, 35, '#FFD375', '#FFF0AA', '我  地主', 18, '#743805');
        this.count = this.text(this.board, '', 244, 690, 20, cream);
        this.guide = this.text(this.board, '', 563, 690, 19, '#BCE0CD');
        this.muted = sys.localStorage.getItem(silentKey) === '1';
        this.voiceOn = sys.localStorage.getItem(voiceKey) !== '1';
        this.voiceAction = this.text(this.board, this.voiceOn ? '配音 · 开' : '配音 · 关', 867, 690, 21, cream);
        this.buttons.push({ x: 867, y: 690, width: 144, node: this.voiceAction.node, run: () => this.toggleVoice() });
        this.soundAction = this.text(this.board, this.muted ? '音效 · 关' : '音效 · 开', 1017, 690, 21, '#BCE0CD');
        this.buttons.push({ x: 1017, y: 690, width: 144, node: this.soundAction.node, run: () => this.toggleSound() });
        this.motionAction = this.text(this.board, '', 1175, 690, 21, '#BCE0CD');
        this.buttons.push({ x: 1175, y: 690, width: 158, node: this.motionAction.node, run: () => this.toggleMotion() });
        this.syncMotion();
        game.on(Game.EVENT_SHOW, this.syncMotion, this);
        game.on(Game.EVENT_HIDE, this.pauseTable, this);
        this.reset(true);
        input.on(Input.EventType.TOUCH_START, this.down, this);
        input.on(Input.EventType.TOUCH_MOVE, this.move, this);
        input.on(Input.EventType.TOUCH_END, this.up, this);
        input.on(Input.EventType.TOUCH_CANCEL, this.cancel, this);
        console.log('[Rongxia] ready 20');
    }

    update(dt: number) {
        this.fx.tick(dt);
        this.clock.tick(dt);
        if (this.replayIn > 0) {
            this.replayIn -= dt;
            if (this.replayIn <= 0) this.play(true);
        }
    }

    onDestroy() {
        this.clock.clear();
        this.flare?.destroy();
        this.fx.clear();
        game.off(Game.EVENT_SHOW, this.syncMotion, this);
        game.off(Game.EVENT_HIDE, this.pauseTable, this);
        this.node.off(Node.EventType.SIZE_CHANGED, this.resize, this);
        input.off(Input.EventType.TOUCH_START, this.down, this);
        input.off(Input.EventType.TOUCH_MOVE, this.move, this);
        input.off(Input.EventType.TOUCH_END, this.up, this);
        input.off(Input.EventType.TOUCH_CANCEL, this.cancel, this);
    }

    private sound(name: Sound) {
        const enabled = name.startsWith('vo_') ? this.voiceOn : !this.muted;
        if (isAndroid() && (enabled || name.startsWith('stop'))) {
            native.reflection.callStaticMethod(activity, 'sound', '(Ljava/lang/String;)V', name);
        }
    }

    private toggleVoice() {
        this.voiceOn = !this.voiceOn;
        sys.localStorage.setItem(voiceKey, this.voiceOn ? '0' : '1');
        this.voiceAction.string = this.voiceOn ? '配音 · 开' : '配音 · 关';
        if (!this.voiceOn) this.fx.mute(true);
        console.log('[Rongxia] voice ' + this.voiceOn);
    }

    private toggleSound() {
        this.muted = !this.muted;
        sys.localStorage.setItem(silentKey, this.muted ? '1' : '0');
        this.soundAction.string = this.muted ? '音效 · 关' : '音效 · 开';
        if (this.muted) this.fx.mute(false);
        else this.sound('pick');
        console.log('[Rongxia] sound ' + !this.muted);
    }

    private pauseTable() {
        this.fx.clear();
        this.replayIn = 0;
        this.pending = undefined;
        if (this.stroke) this.select(this.stroke.before, this.tip());
        this.stroke = undefined;
        this.clock.finish();
        this.buttons.forEach(button => button.node.setScale(1, 1, 1));
    }

    private syncMotion() {
        const allowed = !isAndroid() || native.reflection.callStaticMethod(activity, 'animationsEnabled', '()Z');
        this.clock.reduced = !allowed || sys.localStorage.getItem(motionKey) === '1';
        if (this.clock.reduced) this.clock.finish();
        this.motionAction.string = !allowed ? '系统已关动效' : this.clock.reduced ? '动效 · 关' : '动效 · 开';
    }

    private toggleMotion() {
        sys.localStorage.setItem(motionKey, this.clock.reduced ? '0' : '1');
        this.syncMotion();
        console.log('[Rongxia] animations ' + !this.clock.reduced);
    }

    private resize() {
        const view = this.node.getComponent(UITransform)!;
        const scale = Math.min(view.width / 1280, view.height / 720);
        if (scale > 0) this.board.setScale(scale, scale, 1);
    }

    // All game coordinates below use a 1280 x 720 board, with origin at the top left.
    private layer(parent: Node, name: string, x: number, y: number, w: number, h: number): Node {
        const item = new Node(name);
        item.layer = parent.layer;
        item.parent = parent;
        item.addComponent(UITransform).setContentSize(w, h);
        item.setPosition(x, y, 0);
        return item;
    }

    private text(parent: Node, str: string, x: number, y: number, size: number, color: string) {
        const node = this.layer(parent, 'Text', x - 640, 360 - y, 1, 1);
        const label = node.addComponent(Label);
        label.fontSize = size;
        label.lineHeight = Math.ceil(size * 1.25);
        label.isBold = size >= 22;
        label.color = tint(color);
        label.string = str;
        return label;
    }

    private box(parent: Node, x: number, y: number, w: number, h: number, radius: number, fill: string, edge: string) {
        const box = this.layer(parent, 'Panel', x - 640, 360 - y, w, h);
        this.paint(box.addComponent(Graphics), w, h, radius, fill, edge);
        return box;
    }

    private paint(g: Graphics, w: number, h: number, radius: number, fill: string, edge: string, width = 2) {
        g.clear();
        g.fillColor = new Color(0, 15, 19, 76);
        g.roundRect(-w/2, -h/2 - 5, w, h, radius);
        g.fill();
        g.fillColor = tint(fill);
        g.roundRect(-w/2, -h/2, w, h, radius);
        g.fill();
        g.lineWidth = width;
        g.strokeColor = tint(edge);
        g.roundRect(-w/2, -h/2, w, h, radius);
        g.stroke();
    }

    private badge(x: number, y: number, w: number, h: number, fill: string, edge: string, title: string, size: number, color: string) {
        this.box(this.board, x, y, w, h, 11, fill, edge);
        if (title) this.text(this.board, title, x, y, size, color);
    }

    private button(x: number, y: number, width: number, title: string, fill: string, edge: string, color: string, run: () => void) {
        const node = this.layer(this.controls?.node ?? this.board, 'Button', x - center, 360 - y, width, 62);
        this.buttons.push({ x, y, width, run, node });
        this.box(node, center, 360, width, 62, 30, fill, edge);
        return this.text(node, title, center, 360, 27, color);
    }

    private press(node: Node, down: boolean) {
        const from = node.scale.x;
        this.clock.play(node, down ? .095 : .135, t => {
            const k = mix(from, down && !this.clock.reduced ? .955 : 1, out(t));
            node.setScale(k, k, 1);
        });
    }

    private card(parent: Node, id: string, x: number, y: number, w: number, h: number) {
        const node = this.box(parent, x, y, w, h, Math.min(w / 8, 10), '#FFFDF6', '#E3DAC3');
        const suit = id.slice(-1);
        const color = (suit === 'D' || suit === 'H') ? '#BF352D' : ink;
        const size = h > 60 ? 29 : 21;
        this.text(node, id.slice(0, -1), center, 360 - h / 2 + size * .70, size, color);
        this.text(node, labels[suit], center, 360 + h * .22, size - 2, color);
    }

    // Keep the actual paper, corner rank and suit together for the entire play.
    // Each paper surface is drawn once. The glyphs move and scale uniformly.
    private playingCard(id: string, i: number): PlayingCard {
        const node = this.layer(this.handLayer, id, home(i) - center, 360 - handY, cardWidth, 154);
        const paper = this.box(node, center, 360, cardWidth, 154, 10, '#FFFDF6', '#E3DAC3');
        const highlight = this.layer(paper, 'Selected', 0, 0, cardWidth, 154);
        this.paint(highlight.addComponent(Graphics), cardWidth, 154, 10, '#FFEDBD', '#FFB93A', 5);
        highlight.active = false;
        const suitId = id.slice(-1);
        const color = (suitId === 'D' || suitId === 'H' || suitId === 'R') ? '#BF352D' : ink;
        const rank = this.text(node, id.slice(0, -1), center, 360, labels[suitId] === '王' ? 34 : 39, color).node;
        const suit = this.text(node, labels[suitId], center, 360, labels[suitId] === '王' ? 33 : 37, color).node;
        return { node, paper, highlight, rank, suit };
    }

    private face(card: PlayingCard, t: number) {
        const x = mix(25 - cardWidth / 2, 0, t);
        const k = mix(1, 29 / 39, t);
        card.paper.setScale(mix(1, 66 / cardWidth, t), mix(1, 96 / 154, t), 1);
        card.rank.setPosition(x, mix(49.7, 27.7, t), 0);
        card.suit.setPosition(x, mix(4, -21.12, t), 0);
        card.rank.setScale(k, k, 1);
        card.suit.setScale(k, k, 1);
    }

    private tip() {
        if (this.round === finish && this.deck.length < finishingHand.length) {
            return '两家不出，继续领出单张';
        }
        return lessons[this.round].tip;
    }

    private reset(deal = false, replay = false) {
        if (!deal && !this.won && (this.round < finish || this.selected.size > 0)) {
            this.select(new Set(), this.tip());
            return;
        }
        this.fx.clear();
        this.clock.clear();
        this.flare.clear();
        this.buttons.forEach(b => b.node.setScale(1, 1, 1));
        this.replayIn = 0;
        this.controls.opacity = this.captions.opacity = 255;
        this.won = this.busy = false;
        this.landed = true;
        this.selected.clear();
        this.lastChoice = [];
        this.deck = this.round === finish ? finishingHand : this.round === free ? freeHand : cards;
        this.low = new CountAlert(this.deck.length);
        const current = lessons[this.round];
        this.title.string = '第 ' + (this.round + 1) + ' / ' + lessons.length + ' 题    ' + current.name;
        this.shortcut.string = this.round === finish ? '自由练' : this.round === free ? '回练习' : '练残局';
        this.previous.string = this.round === free ? '我先出牌' : '阿橘出牌';
        this.previous.color = tint(cream);
        this.previous.node.setScale(1, 1, 1);
        this.opponentCount.string = this.round === free ? '观摩中' : this.round === finish ? '电脑  ·  4 张' :
            '电脑  ·  ' + (17 - current.lead.length) + ' 张';
        this.otherCount.string = this.round === free ? '观摩中' : this.round === finish ? '电脑  ·  5 张' : '电脑  ·  17 张';
        this.action.string = '出牌';
        this.hintAction.string = '提示';
        this.resetAction.string = '重选';
        this.guide.string = this.round === free ? '试试双王、连对或飞机，出完即可过关' : '点按或滑动选牌，滑回可撤销';
        this.count.string = '已选 0 / ' + this.deck.length + ' 张';
        this.count.color = tint(cream);
        this.count.node.setScale(1, 1, 1);
        this.message.string = current.tip;
        this.message.color = tint(cream);
        this.message.node.setPosition(0, -20, 0);
        this.oldTrick.active = false;
        this.leads.forEach((group, i) => group.active = i === this.round && current.lead.length > 0);
        const lead = this.leads[this.round];
        const alpha = lead.getComponent(UIOpacity)!;
        this.clock.play(lead, .31, t => {
            const k = out(t);
            lead.setPosition(mix(-376, 0, k), 360 - tableY + (1 - k) * 37 + Math.sin(t * Math.PI) * 10, 0);
            lead.angle = mix(-9, 0, k);
            lead.setScale(.63 + k * .37, .63 + k * .37, 1);
            alpha.opacity = Math.round(unit(t * 3) * 255);
        });
        this.fx.play(dealSounds(current.lead, replay), this.voiceOn, !this.muted);
        this.dealing = true;
        const fade = this.handLayer.getComponent(UIOpacity)!;
        for (const card of this.pool.values()) card.node.active = false;
        this.hand = this.deck.map((id, i) => {
            let card = this.pool.get(id);
            if (!card) {
                card = this.playingCard(id, i);
                this.pool.set(id, card);
            }
            if (card.node.parent !== this.handLayer) card.node.parent = this.handLayer;
            card.node.setSiblingIndex(i);
            card.node.active = true;
            card.highlight.active = false;
            this.face(card, 0);
            return card;
        });
        this.clock.play(this.handLayer, .40, (t, elapsed) => {
            fade.opacity = Math.round(255 * unit(elapsed / .13));
            for (let i = 0; i < this.hand.length; i++) {
                const f = unit((elapsed - i * .006) / .285);
                const rest = (1 - f) ** 3;
                const x = home(i, this.hand.length) - center;
                const node = this.hand[i].node;
                node.setPosition(x * (1 - rest * .61), 360 - handY - 107 * rest + 5 * Math.sin(Math.PI * f), 0);
                node.angle = -x * .017 * rest;
                const scale = 1 - .18 * rest;
                node.setScale(scale, scale, 1);
            }
            if (t === 1) this.dealing = false;
        });
        console.log('[Rongxia] exercise ' + (this.round + 1) + ' hand ' + this.deck.length);
    }

    private next() {
        this.round = (this.round + 1) % lessons.length;
        this.reset(true);
    }

    private hint() {
        if (this.won && this.round >= finish) { this.reset(true); return; }
        const replay = this.won;
        const ids = replay ? this.lastChoice : this.round < finish ? exercises[this.round].hint :
            practiceHint(this.deck, this.round === finish);
        if (replay) this.reset(true, true);
        this.select(new Set(ids), replay ? '重播这手牌' : '已选好一手牌，点「出牌」试试', true);
        if (replay) {
            if (this.clock.reduced) this.play(true);
            else this.replayIn = .42;
        }
        console.log('[Rongxia] hint ' + ids.length);
    }

    private reject(message: string) {
        this.sound('invalid');
        this.message.string = this.selected.size ? '暂时不能出这手牌，' + message : message;
        this.message.color = tint('#FFD39C');
        const node = this.message.node;
        this.clock.play(node, .22, t => {
            const offset = (1 - t) * 8 * Math.sin(4 * Math.PI * t);
            node.setPosition(offset, -20, 0);
        });
    }

    private removeTrick() {
        const old = this.oldTrick;
        let layer = this.leads[this.round];
        if (this.flightLayer.children.some(node => node.active)) {
            // Keep a stable origin when moving previously landed cards into the exit group.
            for (const node of old.children) node.active = false;
            for (const node of [...this.flightLayer.children]) {
                if (!node.active) continue;
                node.parent = old;
                node.setPosition(node.position.x, 0, 0);
                node.setScale(1, 1, 1);
                node.angle = 0;
            }
            layer = old;
            old.active = true;
        }
        if (!layer.active) return;
        const alpha = layer.getComponent(UIOpacity)!;
        this.clock.play(layer, .164, t => {
            layer.setPosition(-36 * t, 360 - tableY + out(t) * 24, 0);
            const scale = 1 - t * .23;
            layer.setScale(scale, scale, 1);
            alpha.opacity = Math.round((1 - t) * 255);
            if (t === 1) layer.active = false;
        });
    }

    private play(replay = false) {
        if (this.busy) return;
        if (this.won) { this.next(); return; }
        let type: Combo;
        let message: string;
        if (this.round < finish) {
            const result = check(this.selected, this.round);
            if (!result.ok) { this.reject(result.message); return; }
            type = result.pattern;
            message = result.message;
        } else {
            const result = practicePlay(this.deck, this.selected, this.round === finish);
            if (!result.type) { this.reject(result.error!); return; }
            type = result.type;
            message = result.remaining!.length === 0 ? '手牌已出完，练习完成' :
                this.round === finish ? '两家不出，继续领出单张' : '继续组牌，打出下一手';
        }
        const ids = Array.from(this.selected).sort((a, b) => a - b);
        const rest = this.hand.filter((_, i) => !this.selected.has(i));
        const remaining = rest.length;
        const pattern = animation(type);
        const hit = impact(pattern, ids.length);
        const heavy = pattern === 'bomb' || pattern === 'rocket';
        const alert = this.low.commit(remaining, replay);
        this.busy = true;
        this.landed = false;
        this.won = this.round < finish || remaining === 0;
        this.lastChoice = ids;
        this.message.node.setPosition(0, -20, 0);
        this.captions.opacity = 0;
        this.message.string = message;
        this.message.color = tint(cream);
        this.previous.string = '我的出牌  ·  ' + names[type];
        this.previous.color = tint(gold);
        this.removeTrick();

        const cues = playSounds(type, this.deck[ids[0]], hit, alert, this.clock.reduced,
                                this.round === finish && remaining > 0);
        this.fx.play(cues, this.voiceOn, !this.muted);
        this.count.string = '剩余 ' + remaining + ' 张';
        this.count.color = tint(alert ? '#FFCD5D' : cream);
        this.clock.play(this.count, .36, t => {
            const k = 1 + (alert ? .20 : .045) * Math.sin(t * Math.PI) * (1 - t * .45);
            this.count.node.setScale(k, k, 1);
        }, alert ? alertTime(type, hit) : hit);
        rest.forEach(({ node }, slot) => {
            const x = node.position.x, y = node.position.y;
            const dest = home(slot, remaining) - center;
            this.clock.play(node, .229, t => {
                node.setPosition(mix(x, dest, smooth(t)), mix(y, 360 - handY, out(t)), 0);
            }, .084);
        });

        const poses = ids.map(() => pose());
        let sourceX = 0;
        ids.forEach((id, index) => {
            const card = this.hand[id], node = card.node;
            const x = node.position.x + center, y = 360 - node.position.y;
            sourceX += x / ids.length;
            node.parent = this.flightLayer;
            const p = poses[index];
            this.clock.play(node, travel[pattern] + .105, (_, elapsed) => {
                flight(p, pattern, index, ids.length, x, y, elapsed);
                node.setPosition(p.x - center, 360 - p.y, 0);
                node.angle = p.angle;
                node.setScale(p.scale, p.scale, 1);
                card.highlight.active = p.face < .18;
                this.face(card, p.face);
            }, stagger(pattern, index, ids.length));
        });
        this.selected = new Set();
        this.deck = this.deck.filter((_, i) => !ids.includes(i));
        this.hand = rest;
        this.clock.play(this.controls, hit + .125, (_, elapsed) => {
            const dim = Math.min(unit(elapsed / .11), unit((hit + .125 - elapsed) / .198));
            this.controls.opacity = Math.round(255 - smooth(dim) * 215);
        });
        this.clock.play(this.captions, .174, t => {
            this.captions.opacity = Math.round(255 * smooth(t));
            const scale = .93 + .07 * out(t) + .039 * Math.sin(Math.PI * t);
            this.previous.node.setScale(scale, scale, 1);
        }, hit + captionDelay[pattern]);
        this.clock.play(this.flare, hit + .65, (t, elapsed) => {
            if (t < 1) this.flare.render(pattern, elapsed, poses, sourceX);
            else this.flare.clear();
            if (elapsed < hit) return;
            if (!this.landed) {
                this.landed = true;
                if (this.won) {
                    this.action.string = '下一题';
                    this.guide.string = this.round < finish ? '可重播这手牌，或继续下一题' : '本题已完成，可以再练一遍';
                    this.resetAction.string = '重练';
                    this.hintAction.string = this.round < finish ? '重播' : '再来一次';
                } else {
                    this.resetAction.string = '重练';
                    this.guide.string = '点按或滑选剩余手牌，继续出牌';
                }
                if (!replay && isAndroid()) native.reflection.callStaticMethod(activity, 'confirmPlay', '()V');
                console.log('[Rongxia] passed ' + (this.round + 1) + ' ' + type + ' remaining ' + remaining);
            }
            if (this.won || elapsed >= hit + (heavy ? .4 : alert ? .16 : .073)) this.busy = false;
        });
    }

    private select(next: Set<number>, message: string, wave = false) {
        if (this.dealing) this.clock.finish();
        if (next.size !== this.selected.size || wave) {
            this.sound(next.size < this.selected.size ? 'drop' : 'pick');
        }
        if (this.round >= finish) this.resetAction.string = !next.size && this.lastChoice.length ? '重练' : '重选';
        let order = 0;
        this.hand.forEach(({ node, highlight }, i) => {
            const up = next.has(i);
            if (this.selected.has(i) === up && !(wave && up)) return;
            highlight.active = up;
            const y = node.position.y;
            const dest = 360 - handY + (up ? 24 : 0);
            this.clock.play(node, wave && up ? .171 : .094, t => {
                const lift = wave && up ? 7 * Math.sin(t * Math.PI) : 0;
                node.setPosition(home(i, this.hand.length) - center, mix(y, dest, out(t)) + lift, 0);
            }, wave && up ? .03 * order++ : 0);
        });
        this.selected = next;
        this.count.string = '已选 ' + next.size + ' / ' + this.hand.length + ' 张';
        this.message.color = tint(cream);
        this.message.string = message;
    }

    private point(event: EventTouch) {
        const screen = event.getUILocation();
        const p = this.board.getComponent(UITransform)!.convertToNodeSpaceAR(new Vec3(screen.x, screen.y, 0));
        return { x: p.x + 640, y: 360 - p.y };
    }

    private hit(x: number, y: number) {
        return this.buttons.find(b => Math.abs(b.x - x) <= b.width / 2 && Math.abs(b.y - y) <= 36);
    }

    private down(e: EventTouch) {
        if (this.stroke || this.pending || this.replayIn > 0) return;
        const { x, y } = this.point(e);
        const button = this.hit(x, y);
        if (button) {
            if (this.busy && button.node.parent === this.controls.node) return;
            this.pending = { id: e.getID()!, button };
            this.press(button.node, true);
            return;
        }
        const first = cardAt(x, this.hand.length);
        if (this.won || this.busy || first < 0 || y < 487 || y > 669) return;
        this.stroke = { id: e.getID()!, first, before: new Set(this.selected) };
        this.move(e);
    }

    private move(e: EventTouch) {
        if (!this.stroke || e.getID() !== this.stroke.id) return;
        const x = this.point(e).x;
        const start = handStart(this.hand.length);
        const last = cardAt(Math.max(start, Math.min(x, 1280 - start - 1)), this.hand.length);
        const { before, first } = this.stroke;
        this.select(drag(before, first, last), this.tip());
    }

    private up(e: EventTouch) {
        const { x, y } = this.point(e);
        if (this.pending && this.pending.id === e.getID()) {
            const { button } = this.pending;
            this.pending = undefined;
            this.press(button.node, false);
            if (this.hit(x, y) === button) button.run();
        } else if (this.stroke && this.stroke.id === e.getID()) {
            this.move(e);
            this.stroke = undefined;
            console.log('[Rongxia] selected ' + this.selected.size);
        }
    }

    private cancel(e: EventTouch) {
        if (this.pending && this.pending.id === e.getID()) {
            this.press(this.pending.button.node, false);
            this.pending = undefined;
        }
        if (this.stroke && this.stroke.id === e.getID()) {
            this.select(this.stroke.before, this.tip());
            this.stroke = undefined;
        }
    }
}
