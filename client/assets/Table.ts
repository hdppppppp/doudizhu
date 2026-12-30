import {
    _decorator, Color, Component, director, DirectorEvent, EventTouch, Game, game, Graphics, input, Input, Label,
    native, Node, Sprite, SpriteFrame, sys, UITransform, UIOpacity, Vec3,
} from 'cc';
import { cardAt, cards, cardHeight, cardWidth, check, exercises, gap, handSpacing, handStart, HandStroke } from './Hand';
import { kitty, kittyFace, kittyX, remainingPositions, remainingTray, revealedPositions, revealedTray, trickFace, trickHeight, trickWidth } from './CardLayout';
import { smartSwipe } from './SmartSwipe';
import { finishingHand, freeHand, names, practiceHint, practicePlay } from './Practice';
import type { Combo } from './Practice';
import { animation, callout, CountAlert, CuePlayer, dealSounds, playSounds, RoundSounds } from './Effects';
import type { Animation, Sound } from './Effects';
import { PlayFlare } from './Flare';
import { TableArt } from './TableArt';
import type { Marks } from './TableArt';
import { Classic } from './Classic';
import { Replay } from './Replay';
import { LiveSession, bidName, decisionVoice, factorName, liveError, liveTip, myTurn, playedKitty, player, revealedHands, settlementHands, tableMusic } from './Live';
import type { Play, Reply, TableView, LiveEvent } from './Live';
import { LiveHud } from './LiveHud';
import { TableSettlement } from './TableSettlement';
import { actionY, amount, belowEntryMinimum, settlementRow } from './TablePresentation';
import type { Control } from './LiveHud';
import { captionDelay, center, dealCard, dealDuration, dealtCount, dealSeat, dealStart, dealTiming, flight, handX, handY, impact, mix, MotionClock, out, pickupCard, pickupDuration, pose,
    seatY, smooth, stagger, tableX, tableY, travel, unit } from './Motion';

const { ccclass, property } = _decorator;
const ink = '#14303D', cream = '#FFF1C6', gold = '#FFCE67';
const labels: Record<string, string> = { S: '♠', H: '♥', D: '♦', C: '♣', B: '王', R: '王' };
const finish = exercises.length;
const free = finish + 1;
const practiceKitty = ['2H', 'KC', '6S'];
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
const bridge = 'com/cocos/game/LiveBridge';
const motionKey = 'rongxia.reduceMotion';
type Hotspot = { x: number, y: number, width: number, node: Node, run: () => void, cue: 'uiClick' | 'uiBack' };
type PlayingCard = Marks & { node: Node, paper: Node, highlight: Node, back?: Node };

@ccclass('Table')
export class Table extends Component {
    @property(SpriteFrame) terrace: SpriteFrame | null = null;
    @property(SpriteFrame) flareAtlas: SpriteFrame | null = null;
    @property(SpriteFrame) burstAtlas: SpriteFrame | null = null;
    private stage!: Node;
    private board!: Node;
    private kittyPanel!: Node;
    private kittyKey = '';
    private practice!: Node;
    private hud!: LiveHud;
    private settlement!: TableSettlement;
    private live = new LiveSession(true);
    private classic?: Classic;
    private pendingClassic?: Classic;
    private returning?: 'lobby' | 'room';
    private progress?: { message: string, revealAt: number, shown: boolean };
    private playback?: Replay;
    private savedOffline = '';
    private paused = false;
    private backPending = false;
    private pollIn = 0;
    private leftName!: Label;
    private rightName!: Label;
    private leftRemaining!: Label;
    private rightRemaining!: Label;
    private seatArt: { turn?: Node, landlord?: Node, farmer?: Node }[] = [];
    private handLayer!: Node;
    private dealLayer!: Node;
    private dealBacks: Node[] = [];
    private dealSource?: Node;
    private flightLayer!: Node;
    private remainingLayer!: Node;
    private remainingKey = '';
    private revealedLayer!: Node;
    private revealedKey = '';
    private leads: Node[] = [];
    private title!: Label;
    private shortcut!: Label;
    private otherCount!: Label;
    private oldTrick!: Node;
    private pool = new Map<string, PlayingCard>();
    private deck = cards;
    private lastChoice: number[] = [];
    private low = new CountAlert(cards.length);
    private muted = false;
    private voiceOn = true;
    private systemAnimations = true;
    private motionCheck = 0;
    private busy = false;
    private fx = new CuePlayer(name => this.sound(name));
    private roundFx = new CuePlayer(name => this.sound(name));
    private roundSounds = new RoundSounds();
    private previous!: Label;
    private opponentCount!: Label;
    private message!: Label;
    private action!: Label;
    private hintAction!: Label;
    private resetAction!: Label;
    private count!: Label;
    private guide!: Label;
    private controls!: UIOpacity;
    private captions!: UIOpacity;
    private hand: PlayingCard[] = [];
    private spacing = gap;
    private selected = new Set<number>();
    private stroke?: HandStroke;
    private pending?: { id: number, button: Hotspot };
    private emptyTouch?: number;
    private buttons: Hotspot[] = [];
    private round = 0;
    private won = false;
    private landed = false;
    private dealing = false;
    private replayIn = 0;
    private clock = new MotionClock();
    private flare!: PlayFlare;
    private art?: TableArt;

    start() {
        if (isAndroid()) this.art = TableArt.load();
        this.stage = this.layer(this.node, 'Stage', 0, 0, 1280, 720);
        const bg = this.layer(this.stage, 'Terrace', 0, 0, 1760, 720);
        const sprite = bg.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.spriteFrame = this.terrace;
        this.resize();
        this.node.on(Node.EventType.SIZE_CHANGED, this.resize, this);

        this.board = this.layer(this.stage, 'Board', 0, 0, 1280, 720);
        this.board.active = false;
        [96, 1184].forEach((x, side) => {
            if (!this.picture(this.board, side ? 'avatarRight' : 'avatarLeft', x, 230, 108, 108)) {
                this.art?.draw(this.board, side ? 'right' : 'left', x - center, 130, 108, 108);
            }
            this.picture(this.board, 'avatarFrame', x, 230, 112, 112);
            this.seatArt.push({
                turn: this.picture(this.board, 'turnFrame', x, 230, 118, 118),
                landlord: this.picture(this.board, 'landlordTag', side ? 1136 : 144, 184, 30, 54),
                farmer: this.picture(this.board, 'farmerHat', side ? 1136 : 144, 184, 30, 34),
            });
        });
        this.kittyPanel = this.box(this.board, kitty.x, kitty.y, kitty.panelWidth, kitty.panelHeight, 10, '#23497E', '#83A8D8');
        this.practice = this.layer(this.board, 'Practice', 0, 0, 1280, 720);
        this.button(124, 51, 154, '‹ 大厅', '#123633', '#D5B47C', cream, () => this.returnToLobby());
        this.badge(270, 49, 70, 36, '#AA372A', '#EFA55F', '练习', 20, cream);
        this.shortcut = this.button(398, 51, 146, '练残局', '#123633', '#D5B47C', cream, () => {
            this.round = this.round === finish ? free : this.round === free ? 0 : finish;
            this.reset(true);
        });
        this.title = this.text(this.practice, '', 666, 46, 24, cream);
        this.button(956, 51, 140, '换一题', '#123633', '#D5B47C', cream, () => this.next());
        this.button(1133, 51, 166, '好友房  ›', '#9DEBD1', '#DAFFEB', '#105041', () => {
            if (isAndroid()) native.reflection.callStaticMethod(activity, 'openRoom', '()V');
        });
        this.text(this.practice, '底牌', 640, 162, 16, cream);
        this.leftName = this.text(this.board, '阿橘', 96, 310, 23, cream);
        this.opponentCount = this.text(this.board, '', 96, 344, 19, '#C6EAD1');
        this.rightName = this.text(this.board, '白团', 1184, 310, 23, cream);
        this.otherCount = this.text(this.board, '电脑', 1184, 344, 19, '#C6EAD1');
        [176, 1104].forEach(x => {
            if (!this.picture(this.board, 'back', x, 252, 48, 64))
                this.box(this.board, x, 252, 48, 64, 9, '#172F60', '#84ACD5');
        });
        this.leftRemaining = this.text(this.board, '', 176, 252, 34, cream);
        this.rightRemaining = this.text(this.board, '', 1104, 252, 34, cream);
        [this.leftRemaining, this.rightRemaining].forEach(label => {
            label.outlineWidth = 3;
            label.outlineColor = tint('#173464');
            label.enableOutline = true;
        });

        const captions = this.layer(this.board, 'Captions', 0, 0, 1280, 720);
        this.captions = captions.addComponent(UIOpacity);
        this.previous = this.text(captions, '', center, 198, 21, cream);
        this.leads = lessons.map(exercise => {
            const group = this.layer(this.board, 'Opponent', 0, 360 - tableY, 400, 96);
            group.addComponent(UIOpacity);
            exercise.lead.forEach((c, i) => this.card(group, c, tableX(i, exercise.lead.length), 360));
            return group;
        });
        this.message = this.text(captions, '', center, 360, 22, cream);
        this.controls = this.layer(this.board, 'Actions', 0, 0, 1280, 720).addComponent(UIOpacity);
        this.resetAction = this.button(410, actionY, 192, '重选', '#19564D', '#9EC1A8', cream, () => this.reset());
        this.hintAction = this.button(630, actionY, 192, '提示', '#9DEBD1', '#DAFFEB', '#105041', () => this.hint());
        this.action = this.button(863, actionY, 218, '出牌', '#FFCE5B', '#FFF3A7', '#733413', () => this.play());
        const live = this.layer(this.board, 'Online', 0, 0, 1280, 720);
        this.hud = new LiveHud(live, {
            image: (...args) => this.picture(live, ...args),
            text: (...args) => this.text(live, ...args),
            box: (...args) => this.box(live, ...args),
            button: (...args) => this.button(...args, live),
        }, (action, value) => this.choose(action, value));
        const back = this.layer(this.board, 'Glow', 0, 0, 1280, 720);
        this.dealLayer = this.layer(this.board, 'Deal', 0, 0, 1280, 720);
        this.dealLayer.active = false;
        this.handLayer = this.layer(this.board, 'Hand', 0, 0, 1280, 720);
        this.handLayer.addComponent(UIOpacity);
        this.oldTrick = this.layer(this.board, 'Previous', 0, 360 - tableY, 800, 96);
        this.oldTrick.addComponent(UIOpacity);
        this.flightLayer = this.layer(this.board, 'Flight', 0, 0, 1280, 720);
        const front = this.layer(this.board, 'Sparks', 0, 0, 1280, 720);
        this.flare = new PlayFlare(back, front, this.flareAtlas!, this.burstAtlas!);
        this.remainingLayer = this.layer(this.board, 'RemainingHands', 0, 0, 1280, 720);
        this.remainingLayer.active = false;
        this.revealedLayer = this.layer(this.board, 'RevealedHands', 0, 0, 1280, 720);
        this.revealedLayer.active = false;

        this.badge(86, 690, 104, 35, '#FFD375', '#FFF0AA', '我  地主', 18, '#743805');
        this.count = this.text(this.board, '', 244, 690, 20, cream);
        this.guide = this.text(this.board, '', 640, 690, 19, '#BCE0CD');
        // HUD popovers must cover the hand; the shared selection count stays above the footer.
        live.setSiblingIndex(this.board.children.length - 1);
        this.count.node.setSiblingIndex(this.board.children.length - 1);
        const result = this.layer(this.board, 'Settlement', 0, 0, 1280, 720);
        this.settlement = new TableSettlement(result, {
            image: (...args) => this.picture(result, ...args),
            text: (...args) => this.text(result, ...args),
            box: (...args) => this.box(result, ...args),
            button: (...args) => this.button(...args, result),
        }, action => this.choose(action));
        this.muted = sys.localStorage.getItem(silentKey) === '1';
        this.voiceOn = sys.localStorage.getItem(voiceKey) !== '1';
        this.syncMotion();
        game.on(Game.EVENT_SHOW, this.resumeTable, this);
        game.on(Game.EVENT_HIDE, this.pauseTable, this);
        input.on(Input.EventType.TOUCH_START, this.down, this);
        input.on(Input.EventType.TOUCH_MOVE, this.move, this);
        input.on(Input.EventType.TOUCH_END, this.up, this);
        input.on(Input.EventType.TOUCH_CANCEL, this.cancel, this);
        if (!isAndroid()) this.startPractice('practice');
        director.once(DirectorEvent.AFTER_DRAW, this.ready, this);
    }

    update(dt: number) {
        if (this.paused) return;
        if (this.returning) {
            this.syncRoom(dt);
            return;
        }
        if (this.playback) {
            if (isAndroid()) this.syncRoom(dt);
            const replay = this.playback;
            if (!replay?.playing) return;
            const elapsed = Math.min(dt, .25) * replay.speed;
            this.fx.tick(elapsed);
            this.roundFx.tick(elapsed);
            this.clock.tick(elapsed);
            if (replay.tick(elapsed)) {
                if (replay.playing) this.drawReplay(true);
                this.replayStatus();
            }
            return;
        }
        this.fx.tick(dt);
        this.roundFx.tick(dt);
        this.clock.tick(dt);
        if (isAndroid()) this.syncRoom(dt);
        if (this.returning) return;
        if (this.progress && !this.progress.shown && Date.now() >= this.progress.revealAt) {
            this.progress.shown = true;
            this.showProgress(this.progress.message + '…');
        }
        if (this.classic && !this.pendingClassic) {
            const table = this.classic.tick(Math.min(dt, .25));
            if (table) this.present(table, this.classic.now);
            this.tickHud(this.live.seconds(this.classic.now));
        }
        if (this.replayIn > 0) {
            this.replayIn -= dt;
            if (this.replayIn <= 0) this.play(true);
        }
    }

    onDestroy() {
        director.off(DirectorEvent.AFTER_DRAW, this.ready, this);
        director.off(DirectorEvent.AFTER_DRAW, this.hideLobby, this);
        this.clock.clear();
        this.flare?.destroy();
        this.art?.destroy();
        this.fx.clear();
        this.roundFx.clear();
        game.off(Game.EVENT_SHOW, this.resumeTable, this);
        game.off(Game.EVENT_HIDE, this.pauseTable, this);
        this.node.off(Node.EventType.SIZE_CHANGED, this.resize, this);
        input.off(Input.EventType.TOUCH_START, this.down, this);
        input.off(Input.EventType.TOUCH_MOVE, this.move, this);
        input.off(Input.EventType.TOUCH_END, this.up, this);
        input.off(Input.EventType.TOUCH_CANCEL, this.cancel, this);
    }

    private musicUrgent(urgent: boolean) {
        if (isAndroid()) native.reflection.callStaticMethod(activity, 'musicUrgent', '(Z)V', urgent);
    }

    private musicScene(scene: string) {
        if (isAndroid()) native.reflection.callStaticMethod(activity, 'musicScene', '(Ljava/lang/String;)V', scene);
    }

    private sound(name: Sound) {
        const enabled = name.startsWith('vo_') ? this.voiceOn : !this.muted;
        if (isAndroid() && (enabled || name.startsWith('stop'))) {
            native.reflection.callStaticMethod(activity, 'sound', '(Ljava/lang/String;)V', name);
        }
    }

    private cues(type: Combo, card: string, hit: number, alert: 'one' | 'two' | null, practicePass = false) {
        const ms = alert && isAndroid() ? Number(native.reflection.callStaticMethod(activity, 'speechMs',
            '(Ljava/lang/String;)I', callout(type, card))) || 0 : 0;
        return playSounds(type, card, hit, alert, this.clock.reduced, practicePass, ms / 1000);
    }

    private toggleVoice() {
        this.voiceOn = !this.voiceOn;
        sys.localStorage.setItem(voiceKey, this.voiceOn ? '0' : '1');
        if (!this.voiceOn) this.fx.mute(true);
        this.publishSettings();
        console.log('[Rongxia] voice ' + this.voiceOn);
    }

    private toggleSound() {
        this.muted = !this.muted;
        sys.localStorage.setItem(silentKey, this.muted ? '1' : '0');
        if (this.muted) { this.fx.mute(false); this.roundFx.mute(false); }
        else if (this.board.active) this.sound('pick');
        this.publishSettings();
        console.log('[Rongxia] sound ' + !this.muted);
    }

    private pauseTable() {
        this.paused = true;
        if (this.playback) {
            this.playback.playing = false;
            this.sound('stop');
            this.replayStatus();
            return;
        }
        this.fx.clear();
        this.roundFx.clear();
        this.roundSounds.pause();
        this.hud.cancelLeave();
        this.replayIn = 0;
        this.cancelInput();
        this.clock.finish();
        this.buttons.forEach(button => button.node.setScale(1, 1, 1));
    }

    private resumeTable() {
        this.paused = false;
        this.syncMotion();
        this.pollIn = 0;
        if (this.playback || this.classic || !this.live.resume()) return;
        this.tableLoading('恢复牌局');
    }

    private tableLoading(message: string) {
        // Only the lobby uses a native label. Never put a window over the hand.
        if (!this.board.active) {
            if (isAndroid()) native.reflection.callStaticMethod(activity, 'tableLoading', '(Ljava/lang/String;)V', message);
            return;
        }
        if (!message) {
            if (this.progress?.shown) this.showProgress('');
            this.progress = undefined;
        } else if (this.progress) {
            if (this.progress.message === message) return;
            this.progress.message = message;
            if (this.progress.shown) this.showProgress(message + '…');
        } else this.progress = { message, revealAt: Date.now() + 260, shown: false };
    }

    private showProgress(text: string) {
        this.hud.setProgress(text);
        this.settlement.setProgress(text);
    }

    private publishSettings() {
        if (isAndroid()) native.reflection.callStaticMethod(activity, 'lobbySettings', '(ZZZZ)V',
            this.voiceOn, !this.muted, !this.clock.reduced, this.systemAnimations);
    }

    private syncMotion(checkOnly = false) {
        this.motionCheck = Date.now() + 1500;
        const allowed = !isAndroid() || native.reflection.callStaticMethod(activity, 'animationsEnabled', '()Z');
        if (checkOnly && this.systemAnimations === allowed) return;
        this.systemAnimations = allowed;
        this.clock.reduced = !allowed || sys.localStorage.getItem(motionKey) === '1';
        if (this.clock.reduced) this.clock.finish();
        this.publishSettings();
    }

    private toggleMotion() {
        if (this.systemAnimations) sys.localStorage.setItem(motionKey, this.clock.reduced ? '0' : '1');
        this.syncMotion();
        console.log('[Rongxia] animations ' + !this.clock.reduced);
    }

    private resize() {
        this.cancelInput();
        const view = this.node.getComponent(UITransform)!;
        const scale = Math.min(view.width / 1280, view.height / 720);
        if (scale <= 0) return;
        this.stage.setScale(scale, scale, 1);
        const spacing = handSpacing(view.width / scale);
        if (spacing === this.spacing) return;
        this.spacing = spacing;
        if (!this.hand.length) return;
        this.clock.finish();
        this.hand.forEach(({ node }, i) => {
            node.setPosition(handX(i, this.hand.length, spacing) - center, node.position.y, 0);
        });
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

    private picture(parent: Node, key: string, x: number, y: number, w: number, h: number) {
        if (!this.art?.has(key)) return undefined;
        return this.art.draw(parent, key, x - center, 360 - y, w, h);
    }

    private box(parent: Node, x: number, y: number, w: number, h: number, radius: number, fill: string, edge: string) {
        const box = this.layer(parent, 'Panel', x - 640, 360 - y, w, h);
        this.paint(box.addComponent(Graphics), w, h, radius, fill, edge);
        return box;
    }

    private paint(g: Graphics, w: number, h: number, radius: number, fill: string, edge: string, width = 2) {
        g.clear();
        if (this.art && (fill === '#103E37' || fill === '#123633')) fill = '#172F60';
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
        this.box(this.practice, x, y, w, h, 11, fill, edge);
        if (title) this.text(this.practice, title, x, y, size, color);
    }

    private button(x: number, y: number, width: number, title: string, fill: string, edge: string, color: string,
        run: () => void, parent = this.controls?.node ?? this.practice) {
        const height = y >= 680 ? 40 : 62;
        const node = this.layer(parent, 'Button', x - center, 360 - y, width, height);
        const cue = title === '‹ 大厅' || title === '暂离' || title.startsWith('返回') || title.startsWith('离开')
            ? 'uiBack' : 'uiClick';
        this.buttons.push({ x, y, width, run, node, cue });
        if (fill === 'none') {
            // Artwork and the label share this button's existing hit target.
        } else if (this.art) {
            const style = fill === '#FFCE5B' ? 'gold' : fill === '#9DEBD1' ? 'hint' : 'cool';
            this.art.button(node, style, width, height);
            color = style === 'gold' ? '#6F3004' : style === 'hint' ? '#123E78' : '#FFFFFF';
        } else this.box(node, center, 360, width, height, height / 2, fill, edge);
        const label = this.text(node, title, center, 360, 27, color);
        if (fill !== 'none') {
            label.horizontalAlign = Label.HorizontalAlign.CENTER;
            label.verticalAlign = Label.VerticalAlign.CENTER;
            label.overflow = Label.Overflow.SHRINK;
            label.enableWrapText = false;
            label.lineHeight = height;
            label.node.getComponent(UITransform)!.setContentSize(width - 16, height);
            // A small optical lift balances the CJK glyphs inside the face.
            label.node.setPosition(0, 2, 0);
        }
        return label;
    }

    private press(node: Node, down: boolean) {
        const from = node.scale.x;
        this.clock.play(node, down ? .1 : .14, t => {
            const k = mix(from, down && !this.clock.reduced ? .965 : 1, out(t));
            node.setScale(k, k, 1);
        });
    }

    private showKitty(ids: readonly string[], played: readonly string[] = []) {
        const key = ids.join('/') + ':' + played.join('/');
        if (this.kittyKey === key) return;
        this.kittyKey = key;
        for (const child of [...this.kittyPanel.children]) child.destroy();
        for (let i = 0; i < 3; ++i) {
            const id = ids[i] ?? '';
            this.card(this.kittyPanel, id, kittyX(i), 360, played.includes(id) ? 'playedKitty' : 'kitty');
        }
    }

    private card(parent: Node, id: string, x: number, y: number, style: 'trick' | 'kitty' | 'playedKitty' = 'trick') {
        const mini = style !== 'trick', played = style === 'playedKitty';
        const w = mini ? kitty.width : trickWidth, h = mini ? kitty.height : trickHeight;
        if (this.art) {
            const holder = this.layer(parent, id || 'Back', x - center, 360 - y, w, h);
            this.art.paper(holder, w, h, mini, !id);
            if (!id) return;
            const marks = this.art.symbols(holder, id, mini ? kittyFace : trickFace);
            // Fade only the ink. The white paper and its shadow stay opaque
            // so overlapping cards never show through the played one.
            if (played) {
                for (const mark of [marks.rank, marks.suit]) {
                    const sprite = mark.getComponent(Sprite)!;
                    sprite.grayscale = true;
                    sprite.color = new Color(255, 255, 255, 51);
                }
            }
            return;
        }
        if (!id) {
            const back = this.box(parent, x, y, w, h, 5, '#AD4635', '#FFE4AC');
            this.text(back, '◆', center, 360, 22, gold);
            return;
        }
        const node = this.box(parent, x, y, w, h, Math.min(w / 8, 10), '#FFFDF6', '#E3DAC3');
        const suit = id.slice(-1);
        const color = played ? '#CECECE' : (suit === 'D' || suit === 'H' || suit === 'R') ? '#BF352D' : ink;
        const size = h > 60 ? 29 : 21;
        this.text(node, id.slice(0, -1), center, 360 - h / 2 + size * .70, size, color);
        this.text(node, labels[suit], center, 360 + h * .22, size - 2, color);
    }

    // Reuse one paper and its marks for selection, flight and the settled trick.
    private playingCard(id: string, i: number): PlayingCard {
        const node = this.layer(this.handLayer, id, handX(i, this.deck.length, this.spacing) - center,
            360 - handY, cardWidth, cardHeight);
        const paper = this.layer(node, 'Face', 0, 0, cardWidth, cardHeight);
        if (this.art) this.art.paper(paper, cardWidth, cardHeight);
        else this.box(paper, center, 360, cardWidth, cardHeight, 8, '#FFFDF6', '#E3DAC3');
        const highlight = this.layer(paper, 'Selected', 0, 0, cardWidth, cardHeight);
        this.paint(highlight.addComponent(Graphics), cardWidth - 3, cardHeight - 3, 7, '#FFEDBD', '#FFB93A', 4);
        highlight.active = false;
        if (this.art) return { node, paper, highlight, ...this.art.symbols(node, id) };
        const suitId = id.slice(-1);
        const color = (suitId === 'D' || suitId === 'H' || suitId === 'R') ? '#BF352D' : ink;
        const rank = this.text(node, id.slice(0, -1), center, 360, labels[suitId] === '王' ? 34 : 39, color).node;
        const suit = this.text(node, labels[suitId], center, 360, labels[suitId] === '王' ? 33 : 37, color).node;
        return { node, paper, highlight, rank, suit };
    }

    private face(card: PlayingCard, t: number) {
        card.paper.setScale(mix(1, trickWidth / cardWidth, t), mix(1, trickHeight / cardHeight, t), 1);
        if (this.art) return this.art.layout(card, t);
        const x = mix(25 - cardWidth / 2, 0, t);
        const k = mix(1, 29 / 39, t);
        card.rank.setPosition(x, mix(49.7, 27.7, t), 0);
        card.suit.setPosition(x, mix(4, -21.12, t), 0);
        card.rank.setScale(k, k, 1);
        card.suit.setScale(k, k, 1);
    }

    private tip() {
        if (this.live.table) return liveTip(this.live.table);
        if (this.round === finish && this.deck.length < finishingHand.length) {
            return '两家不出，继续领出单张';
        }
        return lessons[this.round].tip;
    }

    private get practiceHand() {
        return this.round === finish ? finishingHand : this.round === free ? freeHand : cards;
    }

    private reset(deal = false, replay = false) {
        if (!deal && !this.won && (this.round < finish || this.selected.size > 0)) {
            this.select(new Set(), this.tip());
            return;
        }
        this.musicUrgent(false);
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
        this.deck = this.practiceHand;
        this.showKitty(practiceKitty);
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
        this.guide.string = this.round === free ? '试试双王、连对或飞机，出完即可过关' :
            this.round === 0 ? '滑选顺子，松手时可补齐一张，滑回可撤销' : '点按或滑动选牌，滑回可撤销';
        this.count.string = '已选 0 / ' + this.deck.length + ' 张';
        this.count.color = tint(cream);
        this.count.node.setScale(1, 1, 1);
        this.message.string = current.tip;
        this.message.color = tint(cream);
        this.message.node.setPosition(0, 0, 0);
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
        this.fx.play(dealSounds(current.lead, replay, this.round === finish), this.voiceOn, !this.muted);
        this.dealHand();
        console.log('[Rongxia] exercise ' + (this.round + 1) + ' hand ' + this.deck.length);
    }

    private cardFront(card: PlayingCard, visible: boolean) {
        card.paper.active = card.rank.active = card.suit.active = visible;
        if (card.corner) card.corner.active = visible;
        if (card.back) card.back.active = !visible;
    }

    private cardBack(parent: Node) {
        const back = this.layer(parent, 'DealBack', 0, 0, cardWidth, cardHeight);
        if (this.art) this.art.paper(back, cardWidth, cardHeight, true, true);
        else {
            this.box(back, center, 360, cardWidth, cardHeight, 8, '#AD4635', '#FFE4AC');
            this.text(back, '◆', center, 360, 32, gold);
        }
        return back;
    }

    private dealHand(mode: 'deal' | 'pickup' | 'restore' = 'deal') {
        this.dealing = true;
        const fade = this.handLayer.getComponent(UIOpacity)!;
        fade.opacity = 255;
        const previous = new Map(this.hand.map(card => [card.node.name, { x: card.node.position.x, y: card.node.position.y }]));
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
            if (mode === 'deal' && !card.back) card.back = this.cardBack(card.node);
            this.cardFront(card, true);
            return card;
        });
        const hand = this.hand, p = pose();
        const table = this.playback?.current.table ?? this.live.table;
        const sides = mode === 'deal' && table?.game.phase === 'bid';
        const pickupSide = mode === 'pickup' && table && table.game.landlord !== null && table.game.landlord !== table.mySeat
            ? table.game.landlord === (table.mySeat + 2) % 3 ? 0 : 1 : -1;
        if (mode === 'deal' && !this.dealSource) {
            this.dealSource = this.layer(this.dealLayer, 'Deck', 0, 360 - tableY, cardWidth, cardHeight);
            for (let i = 0; i < 3; i++) {
                const back = this.cardBack(this.dealSource);
                back.setScale(.34, .34, 1);
                back.setPosition((i - 1) * 2, (i - 1) * 2, 0);
                back.angle = (i - 1) * 3;
            }
            this.dealSource.setSiblingIndex(0);
        }
        if ((sides || pickupSide >= 0) && !this.dealBacks.length) {
            // Seven carriers per seat cover the overlapping flights; reuse them every round.
            for (let i = 0; i < 14; i++) this.dealBacks.push(this.cardBack(this.dealLayer));
        }
        this.dealLayer.active = mode === 'deal' || pickupSide >= 0;
        const additions = hand.filter(card => !previous.has(card.node.name));
        const duration = mode === 'deal' ? dealDuration(hand.length) : mode === 'pickup' ? pickupDuration : 0;
        this.clock.play(this.handLayer, duration, (t, elapsed) => {
            if (this.dealSource) this.dealSource.active = mode === 'deal' && t < 1 && elapsed < dealStart(hand.length - 1, 1);
            hand.forEach((card, i) => {
                const node = card.node, targetX = handX(i, hand.length, this.spacing);
                node.active = t === 1 || mode !== 'deal' || elapsed >= dealStart(i);
                if (!node.active) return;
                if (mode === 'deal' && t < 1) {
                    dealCard(p, i, hand.length, this.spacing, elapsed);
                    this.cardFront(card, p.face >= .5);
                    node.setPosition(p.x - center, 360 - p.y, 0);
                    node.setScale(p.scale * Math.max(.04, Math.abs(1 - 2 * p.face)), p.scale, 1);
                    node.angle = p.angle;
                } else if (mode === 'pickup' && t < 1) {
                    const old = previous.get(node.name);
                    if (old) {
                        node.setPosition(mix(old.x, targetX - center, out(t)), mix(old.y, 360 - handY, out(t)), 0);
                        node.setScale(1, 1, 1);
                        node.angle = 0;
                    } else {
                        const index = additions.indexOf(card);
                        const kittyIndex = table?.game.kitty.indexOf(node.name) ?? index;
                        pickupCard(p, index, kittyX(Math.max(0, kittyIndex)), targetX, kitty.y, elapsed);
                        node.setPosition(p.x - center, 360 - p.y, 0);
                        node.setScale(p.scale, p.scale, 1);
                        node.angle = p.angle;
                    }
                } else {
                    this.cardFront(card, true);
                    node.setPosition(targetX - center, 360 - handY, 0);
                    node.setScale(1, 1, 1);
                    node.angle = 0;
                }
            });
            if (sides) {
                this.dealBacks.forEach((node, slot) => {
                    const side = Math.floor(slot / 7), carrier = slot % 7;
                    const cycle = Math.floor((elapsed - dealStart(carrier, side)) / (7 * dealTiming.interval));
                    const index = carrier + Math.max(0, cycle) * 7;
                    const time = elapsed - dealStart(index, side);
                    node.active = t < 1 && index < 17 && time >= 0 && time < dealTiming.flight;
                    if (!node.active) return;
                    dealSeat(p, side, index, elapsed);
                    node.setPosition(p.x - center, 360 - p.y, 0);
                    node.setScale(p.scale, p.scale, 1);
                    node.angle = p.angle;
                });
                [this.leftRemaining, this.rightRemaining].forEach((label, side) => {
                    label.string = String(t === 1 ? 17 : dealtCount(elapsed, 17, side));
                });
            }
            if (pickupSide >= 0) {
                this.dealBacks.forEach((node, i) => {
                    node.active = t < 1 && i < 3 && elapsed >= i * .06;
                    if (!node.active) return;
                    pickupCard(p, i, kittyX(i), pickupSide === 0 ? 176 : 1104, kitty.y, elapsed, 252, .30);
                    node.setPosition(p.x - center, 360 - p.y, 0);
                    node.setScale(p.scale, p.scale, 1);
                    node.angle = p.angle;
                });
                const label = pickupSide === 0 ? this.leftRemaining : this.rightRemaining;
                label.string = String(17 + Math.max(0, Math.min(3, Math.floor((elapsed - .31 + 1e-8) / .06) + 1)));
            }
            if (t === 1) { this.dealing = false; this.dealLayer.active = false; }
        });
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
            node.setPosition(offset, 0, 0);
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
        this.musicUrgent(remaining > 0 && remaining <= 2);
        const pattern = animation(type);
        const hit = impact(pattern, ids.length);
        const heavy = pattern === 'bomb' || pattern === 'rocket';
        const alert = this.low.commit(remaining, replay);
        this.busy = true;
        this.landed = false;
        this.won = this.round < finish || remaining === 0;
        this.lastChoice = ids;
        this.message.node.setPosition(0, 0, 0);
        this.captions.opacity = 0;
        this.message.string = message;
        this.message.color = tint(cream);
        this.previous.string = '我的出牌  ·  ' + names[type];
        this.previous.color = tint(gold);
        this.removeTrick();

        const cues = this.cues(type, this.deck[ids[0]], hit, alert,
                                this.round === finish && remaining > 0);
        this.fx.play(cues, this.voiceOn, !this.muted);
        this.count.string = '剩余 ' + remaining + ' 张';
        this.count.color = tint(alert ? '#FFCD5D' : cream);
        this.clock.play(this.count, .36, t => {
            const k = 1 + (alert ? .20 : .045) * Math.sin(t * Math.PI) * (1 - t * .45);
            this.count.node.setScale(k, k, 1);
        }, alert ? cues[cues.length - 1].at : hit);
        rest.forEach(({ node }, slot) => {
            const x = node.position.x, y = node.position.y;
            const dest = handX(slot, remaining, this.spacing) - center;
            this.clock.play(node, .229, t => {
                node.setPosition(mix(x, dest, smooth(t)), mix(y, 360 - handY, out(t)), 0);
            }, .084);
        });

        const { poses, sourceX } = this.fly(ids.map(id => this.hand[id]), pattern);
        this.selected = new Set();
        this.deck = this.deck.filter((_, i) => !ids.includes(i));
        this.showKitty(practiceKitty, practiceKitty.filter(id => this.practiceHand.includes(id) && !this.deck.includes(id)));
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

    private fly(cards: PlayingCard[], pattern: Animation, fromSeat = false) {
        const poses = cards.map(() => pose());
        let sourceX = 0;
        cards.forEach((card, index) => {
            const node = card.node;
            const x = node.position.x + center, y = 360 - node.position.y;
            sourceX += x / cards.length;
            node.parent = this.flightLayer;
            const p = poses[index];
            this.clock.play(node, travel[pattern] + .105, (_, elapsed) => {
                flight(p, pattern, index, cards.length, x, y, elapsed, fromSeat);
                node.setPosition(p.x - center, 360 - p.y, 0);
                node.angle = p.angle;
                node.setScale(p.scale, p.scale, 1);
                card.highlight.active = p.face < .18;
                this.face(card, p.face);
            }, stagger(pattern, index, cards.length));
        });
        return { poses, sourceX };
    }

    private ready() {
        if (isAndroid()) native.reflection.callStaticMethod(activity, 'tableReady', '()V');
        this.publishSettings();
        console.log('[Rongxia] ready 20');
    }

    private revealTable() {
        this.board.active = true;
        if (isAndroid()) director.once(DirectorEvent.AFTER_DRAW, this.hideLobby, this);
    }

    private hideLobby() {
        if (this.returning) return;
        if (this.playback) return this.replayStatus();
        if (this.board.active) native.reflection.callStaticMethod(activity, 'hideLobby', '()V');
    }

    private startPractice(mode: string) {
        this.roundFx.clear();
        this.roundSounds.clear();
        this.remainingLayer.active = false;
        this.remainingKey = '';
        this.revealedLayer.active = false;
        this.revealedKey = '';
        this.previous.node.setPosition(0, 360 - 198, 0);
        this.flightLayer.active = this.previous.node.active = true;
        this.round = mode === 'endgame' ? finish : mode === 'free' ? free : 0;
        this.hud.root.active = false;
        this.settlement.root.active = false;
        this.kittyPanel.setPosition(0, 360 - kitty.practiceY, 0);
        this.controls.node.active = this.practice.active = true;
        this.guide.node.active = true;
        this.count.node.setPosition(244 - center, 360 - 690, 0);
        this.count.fontSize = 20;
        this.leftRemaining.string = this.rightRemaining.string = '';
        this.seatArt.forEach(parts => Object.values(parts).forEach(node => { if (node) node.active = false; }));
        this.leftName.fontSize = this.rightName.fontSize = 23;
        this.opponentCount.fontSize = this.otherCount.fontSize = 19;
        this.leftName.string = '阿橘';
        this.rightName.string = '白团';
        this.leftName.color = this.rightName.color = tint(cream);
        this.opponentCount.color = this.otherCount.color = tint('#C6EAD1');
        this.reset(true);
        this.revealTable();
    }

    private startClassic() {
        if (this.pendingClassic) return;
        const candidate = new Classic();
        if (isAndroid()) {
            this.pendingClassic = candidate;
            this.tableLoading('准备单机牌局');
            native.reflection.callStaticMethod('com/cocos/game/RecorderBridge', 'start', '(Ljava/lang/String;)V', candidate.table().game.gameId);
        } else this.enterClassic(candidate, 'none');
    }

    private enterClassic(candidate: Classic, source: 'day' | 'round' | 'none') {
        this.pendingClassic = undefined;
        this.live = new LiveSession(true);
        this.hud.cancelLeave();
        this.classic = candidate;
        this.classic.enableRecorder(source);
        this.present(this.classic.table(), this.classic.now);
        this.tableLoading('');
        if (!this.board.active) this.revealTable();
    }

    private startReplay(payload: string) {
        try {
            this.playback = new Replay(JSON.parse(payload));
            this.cancelInput();
            this.roundSounds.clear();
            this.settlement.root.active = this.remainingLayer.active = false;
            this.previous.node.active = this.flightLayer.active = true;
            this.drawReplay(true);
            this.revealTable();
        } catch {
            // Invalid/unsupported archives return to the same history detail.
            this.returnToLobby();
        }
    }

    private replayStatus() {
        const replay = this.playback!;
        if (isAndroid()) native.reflection.callStaticMethod(activity, 'replayState', '(IIZI)V',
            replay.index, replay.last, replay.playing, replay.speed);
    }

    private controlReplay(command: string) {
        const replay = this.playback!;
        if (command === 'exit') return this.returnToLobby();
        if (command === 'pause') {
            replay.playing = false;
            this.sound('stop');
        } else if (command === 'play') {
            if (replay.index === replay.last) {
                replay.seek(0);
                this.roundSounds.clear();
                this.drawReplay(true);
            }
            replay.playing = true;
        } else if (command === 'speed') {
            replay.speed = replay.speed === 4 ? 1 : replay.speed * 2;
        } else {
            const index = command === 'prev' ? replay.index - 1 : command === 'next' ? replay.index + 1 : Number(command);
            if (!Number.isInteger(index)) return;
            replay.seek(index);
            this.fx.clear();
            this.roundFx.clear();
            this.roundSounds.clear();
            this.drawReplay(false);
        }
        this.replayStatus();
    }

    private drawReplay(animate: boolean) {
        const replay = this.playback!;
        const { table, event, redealt } = replay.current;
        const pickup = event?.action === 'bid' && table.game.landlord !== null;
        const motion = !animate ? 'restore' : redealt ? 'deal' : pickup ? 'pickup' : 'restore';
        const sounds = this.roundSounds.accept(table, !animate, this.clock.reduced);
        if (animate && sounds.length) this.roundFx.play(sounds, this.voiceOn, !this.muted);
        this.musicScene(tableMusic(table));
        this.renderGame(table, !animate || redealt || pickup,
            animate && event && event.action !== 'takeover' && !redealt ? event : null, motion);
    }

    private sendLive(action: string, payload: string) {
        if (this.playback) return;
        const labels: Record<string, string> = { next: '准备下一局', leave: '离开牌局', bid: '确认叫抢',
            double: '确认倍数', play: '出牌', pass: '不出', reveal: '明牌', 'use-prop': '使用记牌器' };
        if (action !== 'refresh') this.tableLoading(labels[action] ?? '更新牌局');
        else if (this.live.offline) this.tableLoading('恢复牌局');
        native.reflection.callStaticMethod(bridge, 'send', '(Ljava/lang/String;Ljava/lang/String;)V', action, payload);
    }

    private syncRoom(dt: number) {
        this.pollIn -= dt;
        if (this.pollIn > 0) return;
        const now = Date.now();
        if (this.pendingClassic) {
            this.pollIn = .06;
            const raw = native.reflection.callStaticMethod('com/cocos/game/RecorderBridge', 'poll', '()Ljava/lang/String;');
            if (raw) {
                const reply = JSON.parse(raw);
                if (reply.gameId === this.pendingClassic.table().game.gameId) {
                    this.enterClassic(this.pendingClassic, reply.source);
                    if (reply.unavailable) this.message.string = '记牌器暂时无法同步，本局未启用';
                }
            }
            return;
        }
        if (now >= this.motionCheck) this.syncMotion(true);
        if (this.playback) {
            // A replay does not drain the live socket, refresh a seat or issue commands.
            this.pollIn = .025;
            const command = native.reflection.callStaticMethod(activity, 'pollLobby', '()Ljava/lang/String;');
            if (command && command.startsWith('watch:')) this.controlReplay(command.slice(6));
            return;
        }
        this.pollIn = this.returning ? .016 : this.live.table && !this.classic ? .06 : .08;
        if (!this.classic && !this.returning) {
            const reply = native.reflection.callStaticMethod(bridge, 'poll', '()Ljava/lang/String;');
            if (reply) this.receive(JSON.parse(reply), now);
        }
        // The native settings sheet is shared by the lobby and every game.
        const mode = native.reflection.callStaticMethod(activity, 'pollLobby', '()Ljava/lang/String;');
        if (mode === 'voice') this.toggleVoice();
        else if (mode === 'sound') this.toggleSound();
        else if (mode === 'motion') this.toggleMotion();
        if (this.returning) {
            if (mode === 'lobbyShown') this.finishReturn();
            return;
        }
        if (!this.board.active) {
            if (mode && mode.startsWith('replay:')) this.startReplay(mode.slice(7));
            else if (mode === 'classic') this.startClassic();
            else if (mode === 'practice' || mode === 'endgame' || mode === 'free') this.startPractice(mode);
            return;
        }
        if (native.reflection.callStaticMethod(activity, 'pollBack', '()Z')) this.backPending = true;
        // Let a queued bid/play/leave finish before detaching the live bridge.
        if (this.backPending && this.live.canInteract(true)) {
            this.backPending = false;
            return this.live.table ? this.choose('temp') : this.returnToLobby();
        }
        if (!this.live.table || this.classic) return;
        this.tickHud(this.live.seconds(now));
        if (this.live.shouldRefresh(now)) {
            this.live.refreshing = true;
            this.sendLive('refresh', '');
        }
    }

    private receive(reply: Reply, now: number) {
        if (reply.action === 'enter') this.live = new LiveSession(true);
        else if (!this.live.table) return;
        const outcome = this.live.finishRequest(reply, now);
        if (outcome === 'ignore') return;
        if (outcome === 'done') {
            this.tableLoading('');
            this.returnToLobby(!this.live.table?.quick && reply.action !== 'leave');
            return;
        }
        if (reply.error) {
            this.tableLoading(this.live.offline ? '恢复牌局' : '');
            if (this.live.offline) this.cancelInput();
            this.message.color = tint('#FFD39C');
            this.message.string = liveError(reply.error);
            if (reply.action !== 'refresh') this.sound('invalid');
            return;
        }
        if (!reply.table) return;
        this.present(reply.table, now);
        if (!this.live.sending && !this.live.offline) this.tableLoading('');
        if (reply.action === 'enter') this.revealTable();
    }

    private present(table: TableView, now: number) {
        const change = this.live.accept(table, now);
        if (!change) {
            if (this.live.table === table) {
                this.hud.show(table, !!this.classic);
                this.settlement.show(table, !!this.classic);
            }
            return;
        }
        if (change.recovered) {
            this.message.string = liveTip(table);
            this.message.color = tint(cream);
        }
        if (change.deal === undefined) return;
        const g = table.game;
        if (this.classic && g.phase === 'settled' && this.savedOffline !== g.gameId && isAndroid()) {
            const record = {
                gameId: g.gameId, mode: 'offline', completedAt: Date.now(), mySeat: table.mySeat,
                players: table.seats.map((seat, i) => ({ computer: i !== table.mySeat, username: seat.username })),
                landlord: g.landlord, winner: g.winner, scores: g.scores,
                multiplier: g.multiplier, baseScore: g.highBid, bombs: g.bombs ?? 0, spring: g.spring,
                replay: this.classic.completedReplay(),
            };
            native.reflection.callStaticMethod(activity, 'recordOffline', '(Ljava/lang/String;)V', JSON.stringify(record));
            this.savedOffline = g.gameId;
        }
        if (change.event?.action === 'use-prop' || change.event?.action === 'reveal') {
            this.hud.show(table, !!this.classic);
            this.showRevealed(table);
            this.tickHud(this.live.seconds(now));
            return;
        }
        const sounds = this.roundSounds.accept(table, change.recovered, this.clock.reduced);
        if (change.deal) this.roundFx.clear();
        this.musicScene(tableMusic(table));
        const first = change.deal || (change.previous?.phase === 'bid' && g.phase !== 'bid');
        const handMotion = change.recovered ? 'restore' : change.deal && g.phase === 'bid' &&
            !g.events.some(event => event.deal === g.deal && event.action === 'bid') ? 'deal' :
            change.previous?.phase === 'bid' && g.phase !== 'bid' ? 'pickup' : 'restore';
        this.renderGame(table, first, change.event ?? null, handMotion);
        if (sounds.length) this.roundFx.play(sounds, this.voiceOn, !this.muted);
        if (sounds.some(cue => cue.name === 'score')) {
            this.clock.play(this.message, .54, t => {
                const amount = table.economy?.settlement?.delta ?? g.scores[table.mySeat];
                this.message.string = liveTip(table, Math.round(amount * out(t)));
            }, .12);
        }
        this.tickHud(this.live.seconds(now));
        console.log('[Rongxia] ' + (this.classic ? 'classic ' : 'live ') + g.phase + ' v' + g.version +
            (myTurn(table) ? ' mine' : ' wait') + ' hint ' + g.hint.length +
            ' hand ' + g.hand.length + ' x' + g.multiplier + (g.finalRob ? ' finalRob' : '') +
            (table.quick ? ' quick' : ''));
    }

    private returnToLobby(openRoom = false) {
        if (!isAndroid()) return this.startPractice('practice');
        if (this.returning) return;
        this.returning = openRoom ? 'room' : 'lobby';
        if (!this.playback && this.live.table && !this.classic) native.reflection.callStaticMethod(bridge, 'detach', '()V');
        this.playback = undefined;
        this.pendingClassic = undefined;
        this.classic = undefined;
        this.live = new LiveSession(true);
        this.pending = this.stroke = this.emptyTouch = undefined;
        this.clock.clear();
        this.fx.clear();
        this.roundFx.clear();
        this.roundSounds.clear();
        this.pollIn = 0;
        native.reflection.callStaticMethod(activity, 'showLobby', '()V');
        this.publishSettings();
    }

    // The native cover fades over the real last frame, even on a slow device.
    private finishReturn() {
        const openRoom = this.returning === 'room';
        this.returning = undefined;
        this.tableLoading('');
        this.dealing = false;
        this.dealLayer.active = false;
        this.board.active = false;
        this.remainingLayer.active = false;
        this.remainingKey = '';
        this.revealedLayer.active = false;
        this.revealedKey = '';
        this.backPending = false;
        this.replayIn = 0;
        this.flare.clear();
        this.hud.cancelLeave();
        // Leaving mid-animation must not carry a pulsing practice caption
        // into the next game. Finish no pending plays behind the lobby.
        this.previous.node.setScale(1, 1, 1);
        this.count.node.setScale(1, 1, 1);
        this.buttons.forEach(button => button.node.setScale(1, 1, 1));
        console.log('[Rongxia] lobby resumed');
        if (openRoom) native.reflection.callStaticMethod(activity, 'openRoom', '()V');
    }

    private choose(action: Control, value?: number) {
        if (this.playback) return;
        const table = this.live.table;
        if (!table || !this.live.canInteract(action === 'temp')) return;
        if (action === 'result') return this.settlement.show(table, !!this.classic, true);
        if (action === 'temp') {
            if (table.quick && table.game.phase === 'settled' && !this.live.offline) return this.choose('leave');
            return this.returnToLobby();
        }
        if (this.classic && (action === 'leave' || action === 'next')) return this.startClassic();
        if (action === 'next' && belowEntryMinimum(table)) return this.choose('temp');
        if (action === 'next' && table.quick && !table.economy) return this.choose('leave');
        if (action === 'reset') return this.select(new Set(), this.tip());
        if (action === 'hint') {
            const ids = table.game.hint.map(card => this.deck.indexOf(card));
            if (!ids.length) return this.select(new Set(), '要不起');
            return this.select(new Set(ids), '已选好，点「出牌」确认', true);
        }
        const cards = this.deck.filter((_, i) => this.selected.has(i));
        if (action === 'play' && !cards.length) return this.reject('请先选牌，也可以点提示');
        const data = action === 'play' ? { cards } : action === 'bid' ? { bid: value } :
            action === 'double' ? { factor: value } : action === 'use-prop' ? { prop: 'recorder' as const } : {};
        if (this.classic && action !== 'leave' && action !== 'next') {
            const result = this.classic.move(action, data);
            if (typeof result === 'string') return this.reject(liveError(result));
            return this.present(result, this.classic.now);
        }
        const payload = this.live.command(action, data);
        if (!payload) return;
        this.sendLive(action, payload);
    }

    private tickHud(seconds: number) {
        this.hud.tick(seconds);
        if (this.live.table && this.roundSounds.countdown(this.live.table, seconds)) this.sound('alert');
    }

    private renderGame(table: TableView, first: boolean, event: LiveEvent | null, handMotion: 'deal' | 'pickup' | 'restore' = 'restore') {
        const g = table.game, mine = table.mySeat;
        // Another seat choosing a factor does not cancel our finger-down on
        // a still available button. A phase or deal change always cancels it.
        if (first || g.phase !== 'double' || !myTurn(table)) this.cancelInput();
        const keepDeal = this.dealing && !first && g.phase !== 'settled' && this.deck.join('/') === g.hand.join('/');
        if (!keepDeal) this.clock.finish();
        this.practice.active = this.controls.node.active = false;
        this.kittyPanel.setPosition(kitty.x - center, 360 - kitty.y, 0);
        this.guide.node.active = false;
        this.count.node.setPosition(752 - center, 360 - 692, 0);
        this.count.fontSize = 18;
        this.leads.forEach(lead => lead.active = false);
        this.hud.show(table, this.playback?.local ?? !!this.classic, !!this.playback);
        this.showKitty(g.phase === 'bid' ? [] : g.kitty, playedKitty(g));
        this.replayIn = 0;
        this.busy = false;
        this.won = g.phase === 'settled';
        this.captions.opacity = 255;
        this.message.node.setPosition(0, 0, 0);
        this.message.string = this.playback?.caption ?? liveTip(table);
        this.message.color = tint(this.won ? gold : cream);
        this.guide.string = table.quick ?
            this.won ? '本局已结算，可以再来一局' : '暂离后可从大厅继续对局' :
            this.classic ?
            this.won ? '本局已结算，可以再来一局' : '单机对局，超时由系统代出' :
            this.won ? '本局已结算，回房后可再开一局' : '暂离会保留座位，超时由系统代出';
        if (table.economy && this.won) {
            const row = settlementRow(table, mine);
            this.guide.string = '底注 ' + row.base + ' · ' + amount(g.multiplier) + ' 倍 · ' + (row.landlord ? '地主两份' : '农民一份') +
                (row.bankrupt ? ' · 破产' : row.capped ? ' · 封顶' : '');
        }
        const other = (seat: number, name: Label, status: Label) => {
            const landlord = g.landlord === seat;
            const bid = g.events.find(e => e.deal === g.deal && e.seat === seat && e.action === 'bid');
            const row = settlementRow(table, seat);
            name.string = player(table, seat) + (row.opening !== undefined ? ' · ' + amount(row.opening) + ' 豆' : '');
            name.fontSize = row.opening !== undefined ? 18 : 23;
            name.color = tint(g.turn === seat ? gold : cream);
            const score = row.delta;
            const choice = g.doubles?.[seat];
            status.string = g.phase === 'bid' ? bid ? bidName(bid.bid!, bid.rob) : '' :
                g.phase === 'double' ? choice ? factorName[choice] : '…' :
                this.won ? amount(score, true) + (table.economy ? ' 豆' : ' 分') +
                    (row.bankrupt ? ' · 破产' : row.capped ? ' · 封顶' : '') :
                !this.art ? landlord ? '地主' : '农民' : '';
            status.fontSize = status.string.length > 12 ? 16 : 19;
            status.color = tint(this.won ? score > 0 ? gold : '#C6EAD1' :
                g.counts[seat] <= 2 || landlord ? gold : '#C6EAD1');
        };
        other((mine + 2) % 3, this.leftName, this.opponentCount);
        other((mine + 1) % 3, this.rightName, this.otherCount);
        [this.leftRemaining, this.rightRemaining].forEach((label, side) => {
            const seat = (mine + (side === 0 ? 2 : 1)) % 3;
            const count = g.counts[seat];
            label.string = String(count);
            label.color = tint(count <= 2 ? gold : cream);
            const art = this.seatArt[side];
            if (art.turn) art.turn.active = !this.won && (g.phase === 'double' ? g.doubles?.[seat] === null : g.turn === seat);
            if (art.landlord) art.landlord.active = g.phase !== 'bid' && g.landlord === seat;
            if (art.farmer) art.farmer.active = g.phase !== 'bid' && g.landlord !== seat;
        });
        const last = [...g.events].reverse().find(event => event.action !== 'use-prop' && event.action !== 'reveal');
        this.previous.color = tint(g.target?.seat === mine ? gold : cream);
        this.previous.string = !this.playback && g.phase === 'play' && last?.action === 'pass' ? player(table, last.seat) + '不出' : '';

        if ((first || !event) && !keepDeal) {
            // Reconstruct a single server snapshot on a new deal or missed moves.
            this.fx.clear();
            this.flare.clear();
            this.oldTrick.active = false;
            this.selected.clear();
            this.stroke = this.pending = undefined;
            this.deck = g.hand;
            this.dealHand(handMotion);
            if (g.target) this.tablePlay(g.target, table, null);
        } else if (event) {
            if (event.action === 'play' || !g.target) this.removeTrick();
            if (event.action === 'play' && g.target) this.tablePlay(g.target, table, event);
            if (event.action === 'pass') {
                this.sound('pass');
                this.sound('vo_pass');
            }
            if (event.seat === mine) {
                this.selected.clear();
                this.stroke = undefined;
                this.deck = g.hand;
                this.hand = this.deck.map(id => this.pool.get(id)!);
                if (!keepDeal) this.hand.forEach(({ node, highlight }, slot) => {
                    highlight.active = false;
                    const x = node.position.x, y = node.position.y;
                    const end = handX(slot, this.hand.length, this.spacing) - center;
                    this.clock.play(node, .229, t => {
                        node.setPosition(mix(x, end, smooth(t)), mix(y, 360 - handY, out(t)), 0);
                    }, .055);
                });
            }
        }
        const voice = event && decisionVoice(event);
        if (voice) this.sound(voice);
        this.count.string = this.selected.size ? '已选 ' + this.selected.size + ' / ' + this.deck.length + ' 张' :
            '剩余 ' + g.hand.length + ' 张';
        this.count.color = tint(g.hand.length <= 2 ? gold : cream);
        if (!this.playback) this.showRemaining(table);
        this.showRevealed(table);
        if (!this.playback) this.settlement.show(table, !!this.classic);
    }

    private showRevealed(table: TableView) {
        const hands = revealedHands(table, !!this.playback);
        this.revealedLayer.active = hands.length > 0;
        this.previous.node.setPosition(0, 360 - (hands.length ? 338 : 198), 0);
        if (!hands.length) { this.revealedKey = ''; return; }
        // The replay has no recorder. Use the free headroom to leave a gap
        // between both trays and even a full-width trick on the table.
        this.revealedLayer.setPosition(0, this.playback ? 16 : 0, 0);
        const key = table.game.gameId + ':' + table.game.deal + ':' + table.mySeat + ':' +
            hands.map(hand => hand.seat + '=' + hand.cards.join('/')).join('|');
        if (key === this.revealedKey) return;
        this.revealedKey = key;
        for (const child of [...this.revealedLayer.children]) child.destroy();
        hands.forEach(({ seat, side, cards }) => {
            const x = revealedTray.centers[side];
            this.box(this.revealedLayer, x, revealedTray.y, revealedTray.width, revealedTray.height,
                10, '#172F60', '#FFCE67');
            this.text(this.revealedLayer, '明牌',
                x, revealedTray.titleY, 18, gold);
            if (!cards.length) this.text(this.revealedLayer, '已出完', x, 191, 22, cream);
            const positions = revealedPositions(cards.length, side);
            const offset = cards.length <= 10 ? 20 : 0;
            cards.forEach((id, i) => {
                const holder = this.layer(this.revealedLayer, 'RevealedCard', positions[i].x - center,
                    360 - positions[i].y - offset, kitty.width, kitty.height);
                holder.setScale(revealedTray.scale, revealedTray.scale, 1);
                this.card(holder, id, center, 360, 'kitty');
            });
        });
    }

    private showRemaining(table: TableView) {
        const hands = settlementHands(table);
        const visible = hands.length === 2;
        this.remainingLayer.active = visible;
        this.flightLayer.active = this.previous.node.active = !visible;
        if (!visible) { this.remainingKey = ''; return; }
        // Settlement replaces the final trick, leaving scores, controls and our hand visible.
        this.clock.finish();
        this.flare.clear();
        this.oldTrick.active = false;
        const key = table.game.gameId + ':' + table.game.deal + ':' + table.mySeat + ':' +
            hands.map(hand => hand.cards.join('/')).join('|');
        if (key === this.remainingKey) return;
        this.remainingKey = key;
        for (const child of [...this.remainingLayer.children]) child.destroy();
        hands.forEach(({ seat, cards }, side) => {
            const x = remainingTray.centers[side];
            this.box(this.remainingLayer, x, remainingTray.y, remainingTray.width, remainingTray.height,
                14, '#123633', '#88B79D');
            this.text(this.remainingLayer, player(table, seat) + '  ·  剩余 ' + cards.length + ' 张', x, 182, 20, cream);
            if (!cards.length) this.text(this.remainingLayer, '已出完', x, 258, 26, '#C6EAD1');
            const positions = remainingPositions(cards.length, side);
            cards.forEach((id, i) => this.card(this.remainingLayer, id, positions[i].x, positions[i].y, 'kitty'));
        });
        console.log('[Rongxia] remaining hands ' + hands.map(hand => hand.seat + '=' + hand.cards.join(',')).join(' ') +
            ' score ' + table.game.scores[table.mySeat]);
    }

    private tablePlay(target: Play, table: TableView, event: LiveEvent | null) {
        const own = target.seat === table.mySeat;
        const group = target.cards.map((id, i) => {
            let card = this.pool.get(id);
            if (!card) {
                card = this.playingCard(id, i);
                this.pool.set(id, card);
            }
            const node = card.node;
            node.active = true;
            node.angle = 0;
            node.setScale(1, 1, 1);
            if (!event) {
                node.parent = this.flightLayer;
                node.setPosition(tableX(i, target.cards.length) - center, 360 - tableY, 0);
                card.highlight.active = false;
                this.face(card, 1);
            } else if (!own) {
                const side = target.seat === (table.mySeat + 1) % 3 ? 1 : -1;
                node.setPosition(side * 422 + (i - (target.cards.length - 1) / 2) * 4, 360 - seatY, 0);
            }
            return card;
        });
        if (!event) return;
        const type = target.type, pattern = animation(type), hit = impact(pattern, group.length);
        const alert = event.remaining === 2 ? 'two' : event.remaining === 1 ? 'one' : null;
        this.fx.play(this.cues(type, target.cards[0], hit, alert), this.voiceOn, !this.muted);
        const { poses, sourceX } = this.fly(group, pattern, !own);
        this.clock.play(this.flare, hit + .65, (t, seconds) => {
            if (t < 1) this.flare.render(pattern, seconds, poses, sourceX, !own);
            else this.flare.clear();
        });
        if (!this.playback && own && !event.auto) native.reflection.callStaticMethod(activity, 'confirmPlay', '()V');
    }

    private select(next: Set<number>, message: string, wave = false) {
        if (this.dealing) this.clock.finish();
        if (next.size !== this.selected.size || wave) {
            this.sound(next.size < this.selected.size ? 'drop' : 'pick');
        }
        if (!this.live.table && this.round >= finish) this.resetAction.string = !next.size && this.lastChoice.length ? '重练' : '重选';
        let order = 0;
        this.hand.forEach(({ node, highlight }, i) => {
            const up = next.has(i);
            if (this.selected.has(i) === up && !(wave && up)) return;
            highlight.active = up;
            const y = node.position.y;
            const dest = 360 - handY + (up ? 16 : 0);
            this.clock.play(node, wave && up ? .171 : .094, t => {
                const lift = wave && up ? 3 * Math.sin(t * Math.PI) : 0;
                node.setPosition(handX(i, this.hand.length, this.spacing) - center, mix(y, dest, out(t)) + lift, 0);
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
        // Only the visible settlement can receive input while it covers the table.
        for (let i = this.buttons.length - 1; i >= 0; i--) {
            const b = this.buttons[i];
            if (this.settlement.root.active && b.node.parent !== this.settlement.root) continue;
            if (b.node.activeInHierarchy && Math.abs(b.x - x) <= b.width / 2 && Math.abs(b.y - y) <= 36) return b;
        }
    }

    private down(e: EventTouch) {
        this.emptyTouch = undefined;
        if (this.playback || this.returning || !this.board.active || this.stroke || this.pending || this.replayIn > 0) return;
        const { x, y } = this.point(e);
        const button = this.hit(x, y);
        if (button) {
            if (this.busy && button.node.parent === this.controls.node) return;
            this.pending = { id: e.getID()!, button };
            this.press(button.node, true);
            return;
        }
        if (this.settlement.root.active) return;
        const first = cardAt(x, this.hand.length, this.spacing);
        if (first < 0 || y < handY - cardHeight / 2 - 16 || y > handY + cardHeight / 2) {
            this.emptyTouch = e.getID()!;
            return;
        }
        if (this.won || this.busy || (this.live.table && this.live.table.game.phase !== 'play') ||
            !this.live.canInteract()) return;
        this.stroke = new HandStroke(e.getID()!, first, this.selected);
        this.move(e);
    }

    private move(e: EventTouch) {
        if (!this.stroke || e.getID() !== this.stroke.id) return;
        const x = this.point(e).x;
        const start = handStart(this.hand.length, this.spacing);
        const last = cardAt(Math.max(start, Math.min(x, 1280 - start - 1)), this.hand.length, this.spacing);
        this.select(this.stroke.to(last), this.tip());
    }

    private up(e: EventTouch) {
        const { x, y } = this.point(e);
        if (this.pending && this.pending.id === e.getID()) {
            const { button } = this.pending;
            this.pending = undefined;
            this.press(button.node, false);
            if (this.hit(x, y) === button) {
                this.sound(button.cue);
                button.run();
            }
        } else if (this.stroke && this.stroke.id === e.getID()) {
            this.move(e);
            const direction = this.stroke.correctionDirection;
            this.stroke = undefined;
            // Snap only on release. The player still confirms the play.
            const target = this.live.table ? this.live.swipeTarget() :
                this.round === 0 ? exercises[0].lead : null;
            if (direction && target) {
                const count = this.selected.size;
                const next = smartSwipe(this.deck, this.selected, target, direction);
                if (next.size !== count) {
                    const action = next.size > count ? '已补齐一张' : '已去掉一张重复牌';
                    this.select(next, action + '，点「出牌」确认');
                    console.log('[Rongxia] smart swipe ' + count + ' -> ' + next.size);
                }
            }
            console.log('[Rongxia] selected ' + this.selected.size);
        } else if (this.emptyTouch === e.getID()) {
            this.emptyTouch = undefined;
            if (isAndroid()) native.reflection.callStaticMethod(activity, 'emptyTap', '()V');
        }
    }

    private cancel(e: EventTouch) {
        if (this.pending?.id === e.getID() || this.stroke?.id === e.getID() ||
            this.emptyTouch === e.getID()) this.cancelInput();
    }

    private cancelInput() {
        this.emptyTouch = undefined;
        if (this.pending) {
            this.press(this.pending.button.node, false);
            this.pending = undefined;
        }
        if (this.stroke) {
            this.select(this.stroke.before, this.tip());
            this.stroke = undefined;
        }
    }
}
